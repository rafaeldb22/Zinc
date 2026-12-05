// Folder-based connectors (local folders, Obsidian vaults).
// Read-only towards the source: files are copied into Zinc's store; originals are never touched.
import type { Db } from "../core/db/types";
import type { Platform } from "../core/platform";
import { bus } from "../core/bus";
import { nowIso, uid } from "../core/util";
import { importFile, processDoc, SUPPORTED_EXT, type ImportOptions } from "../core/processing";
import { getDoc } from "../core/services/documents";
import { audit } from "../core/services/audit";

export type ConnectorKind = "local_folder" | "obsidian" | "github";
export interface Integration {
  id: string; kind: ConnectorKind; name: string; config: string; enabled: number;
  last_sync_at: string | null; last_error: string | null; created_at: string; updated_at: string;
}
export interface FolderConfig { root: string; recursive: boolean; autoImport: boolean; folder: string; extensions?: string[] }

// ---------- integration records ----------
export async function listIntegrations(db: Db) {
  return db.query<Integration>("SELECT * FROM integrations ORDER BY created_at");
}
export async function getIntegration(db: Db, id: string) {
  const [i] = await db.query<Integration>("SELECT * FROM integrations WHERE id = ?", [id]);
  return i;
}
export async function saveIntegration(db: Db, kind: ConnectorKind, name: string, config: unknown, id?: string): Promise<string> {
  const now = nowIso();
  const iid = id ?? uid();
  await db.execute(
    `INSERT INTO integrations(id, kind, name, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, config = excluded.config, updated_at = excluded.updated_at`,
    [iid, kind, name, JSON.stringify(config), now, now]);
  await audit(db, id ? "integration.update" : "integration.connect", `integration:${iid}`, { kind }, "user");
  bus.emit("integrations");
  return iid;
}

/** Disconnects a source. With `purge`, also deletes the documents it imported (originals stay untouched). */
export async function removeIntegration(db: Db, platform: Platform, id: string, purge: boolean) {
  if (purge) {
    const { deleteDoc } = await import("../core/services/documents");
    const items = await db.query<{ document_id: string | null }>("SELECT document_id FROM external_items WHERE integration_id = ?", [id]);
    for (const it of items) if (it.document_id) { const blob = await deleteDoc(db, it.document_id, "integration"); if (blob) await platform.deleteStored(blob).catch(() => {}); }
  }
  await db.execute("DELETE FROM integrations WHERE id = ?", [id]);
  await audit(db, "integration.disconnect", `integration:${id}`, { purge }, "user");
  bus.emit("integrations"); bus.emit("documents");
}

export async function syncHistory(db: Db, id: string) {
  return db.query<{ id: number; started_at: string; finished_at: string | null; status: string; added: number; updated: number; skipped: number; errors: number; detail: string | null }>(
    "SELECT * FROM sync_log WHERE integration_id = ? ORDER BY id DESC LIMIT 50", [id]);
}

// ---------- scanning & importing ----------
export type ItemState = "new" | "changed" | "unchanged" | "unlinked";
export interface ScanItem { externalId: string; rel: string; abs: string; title: string; mtime: number; state: ItemState; documentId: string | null }

export async function scan(db: Db, platform: Platform, integ: Integration): Promise<{ items: ScanItem[]; errors: string[] }> {
  const cfg = JSON.parse(integ.config) as FolderConfig;
  const known = new Map((await db.query<{ external_id: string; document_id: string | null; mtime: number | null; unlinked: number }>(
    "SELECT external_id, document_id, mtime, unlinked FROM external_items WHERE integration_id = ?", [integ.id])).map((k) => [k.external_id, k]));
  const exts = new Set(cfg.extensions?.length ? cfg.extensions : integ.kind === "obsidian" ? ["md"] : [...SUPPORTED_EXT]);
  // The config travels to the user's other computer, where the folder may not exist or not be authorized yet.
  const entries = await platform.scanDir(cfg.root, cfg.recursive).catch((e: unknown) => {
    throw new Error(`Carpeta no encontrada en este PC (o sin permiso): ${cfg.root}. Si la configuraste en otro equipo, vuelve a elegirla aquí. ${String(e)}`);
  });
  const byRel = new Map(entries.map((e) => [e.rel, e]));
  const errors: string[] = [];
  const candidates = entries.filter((e) => exts.has(e.rel.split(".").pop()?.toLowerCase() ?? ""))
    .map((e) => ({ externalId: e.rel, rel: e.rel, title: e.rel.split("/").pop()!.replace(/\.[^.]+$/, "") }));
  const items: ScanItem[] = [];
  for (const c of candidates) {
    const e = byRel.get(c.rel);
    if (!e) { errors.push(`No se encuentra el archivo ${c.rel}`); continue; }
    const k = known.get(c.externalId);
    const state: ItemState = k?.unlinked ? "unlinked" : !k ? "new" : (k.mtime ?? 0) !== e.mtime ? "changed" : "unchanged";
    items.push({ externalId: c.externalId, rel: c.rel, abs: e.abs, title: c.title, mtime: e.mtime, state, documentId: k?.document_id ?? null });
  }
  return { items, errors };
}

/** Imports/refreshes the given items. Duplicates (same hash) are linked, not copied twice. */
export async function importItems(db: Db, platform: Platform, integ: Integration, items: ScanItem[], enrich?: ImportOptions["enrich"]) {
  const cfg = JSON.parse(integ.config) as FolderConfig;
  const started = nowIso();
  const [{ id: logId } = { id: 0 }] = await db.query<{ id: number }>(
    "INSERT INTO sync_log(integration_id, started_at, status) VALUES (?, ?, 'running') RETURNING id", [integ.id, started]);
  let added = 0, updated = 0, skipped = 0, errors = 0;
  const detail: string[] = [];
  for (const it of items) {
    if (it.state === "unlinked" || it.state === "unchanged") { skipped++; continue; }
    try {
      const abs = await platform.resolveExternal(cfg.root, it.rel); // containment check
      let docId = it.documentId;
      const existing = docId ? await getDoc(db, docId) : undefined;
      if (existing) {
        const f = await platform.importFile(abs);
        if (f.sha256 === existing.sha256) { skipped++; }
        else {
          await db.execute("UPDATE documents SET stored_path = ?, sha256 = ?, size = ?, updated_at = ? WHERE id = ?", [f.stored, f.sha256, f.size, nowIso(), existing.id]);
          await processDoc(db, platform, existing.id, { enrich, actor: "integration" });
          updated++;
        }
      } else {
        const r = await importFile(db, platform, abs, {
          source: integ.kind, sourceRef: abs, folder: cfg.folder ?? "", actor: "integration", enrich,
        });
        docId = r.doc.id;
        if (r.duplicate) { detail.push(`${it.rel}: ya existía (vinculado por hash)`); skipped++; } else added++;
      }
      await db.execute(
        `INSERT INTO external_items(integration_id, external_id, document_id, sha256, mtime, origin_path, synced_at) VALUES (?, ?, ?, (SELECT sha256 FROM documents WHERE id = ?), ?, ?, ?)
         ON CONFLICT(integration_id, external_id) DO UPDATE SET document_id = excluded.document_id, sha256 = excluded.sha256, mtime = excluded.mtime, origin_path = excluded.origin_path, synced_at = excluded.synced_at`,
        [integ.id, it.externalId, docId, docId, it.mtime, abs, nowIso()]);
    } catch (e) {
      errors++;
      detail.push(`${it.rel}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const status = errors ? (added + updated ? "partial" : "error") : "ok";
  await db.batch([
    { sql: "UPDATE sync_log SET finished_at = ?, status = ?, added = ?, updated = ?, skipped = ?, errors = ?, detail = ? WHERE id = ?", params: [nowIso(), status, added, updated, skipped, errors, detail.join("\n").slice(0, 20000), logId] },
    { sql: "UPDATE integrations SET last_sync_at = ?, last_error = ? WHERE id = ?", params: [nowIso(), errors ? detail.find((d) => !d.includes("ya existía")) ?? null : null, integ.id] },
  ]);
  bus.emit("integrations");
  return { added, updated, skipped, errors, detail };
}

/** Scan + import. In review mode (autoImport=false) only already-linked items are refreshed. */
export async function syncIntegration(db: Db, platform: Platform, integ: Integration, enrich?: ImportOptions["enrich"]) {
  const cfg = JSON.parse(integ.config) as FolderConfig;
  const { items, errors } = await scan(db, platform, integ);
  const todo = items.filter((i) => i.state === "changed" || (cfg.autoImport && i.state === "new"));
  const r = await importItems(db, platform, integ, todo, enrich);
  return { ...r, pendingReview: items.filter((i) => i.state === "new" && !cfg.autoImport).length, scanErrors: errors };
}

/** Unlinks a document from its source: the Zinc copy and the original both stay; future syncs skip it. */
export async function unlinkItem(db: Db, integrationId: string, externalId: string) {
  await db.execute("UPDATE external_items SET unlinked = 1 WHERE integration_id = ? AND external_id = ?", [integrationId, externalId]);
  bus.emit("integrations");
}
export async function relinkItem(db: Db, integrationId: string, externalId: string) {
  await db.execute("UPDATE external_items SET unlinked = 0, mtime = NULL WHERE integration_id = ? AND external_id = ?", [integrationId, externalId]);
  bus.emit("integrations");
}

/** Where a document came from (for "open original"). */
export async function originOf(db: Db, docId: string) {
  const [r] = await db.query<{ integration_id: string; external_id: string; origin_path: string; unlinked: number; kind: string; name: string }>(
    "SELECT e.integration_id, e.external_id, e.origin_path, e.unlinked, i.kind, i.name FROM external_items e JOIN integrations i ON i.id = e.integration_id WHERE e.document_id = ?", [docId]);
  return r;
}

// ---------- GitHub (public REST API, read-only, no token) ----------
export interface RepoActivity { repo: Record<string, unknown> | null; issues: Record<string, unknown>[]; pulls: Record<string, unknown>[]; commits: Record<string, unknown>[]; error?: string }

export async function githubActivity(platform: Platform, repoUrl: string): Promise<RepoActivity> {
  const m = repoUrl.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  if (!m) return { repo: null, issues: [], pulls: [], commits: [], error: "URL de GitHub no válida" };
  const base = `https://api.github.com/repos/${m[1]}/${m[2]}`;
  const get = async (path: string) => {
    const r = await platform.fetchUrl(base + path);
    if (r.status >= 400) throw new Error(r.status === 404 ? "Repositorio no encontrado o privado (los repos privados necesitan token; ver DEVELOPMENT_STATUS.md)" : r.status === 403 ? "Límite de la API pública de GitHub alcanzado" : `HTTP ${r.status}`);
    return JSON.parse(r.body);
  };
  try {
    const [repo, issues, pulls, commits] = await Promise.all([get(""), get("/issues?state=open&per_page=10"), get("/pulls?state=open&per_page=10"), get("/commits?per_page=10")]);
    return { repo, issues: (issues as Record<string, unknown>[]).filter((i) => !("pull_request" in i)), pulls, commits };
  } catch (e) {
    return { repo: null, issues: [], pulls: [], commits: [], error: e instanceof Error ? e.message : String(e) };
  }
}
