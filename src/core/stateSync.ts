// Same Zinc on two computers: besides the vault (Syncthing, file by file), each computer publishes a full
// snapshot of zinc.db (`VACUUM INTO`) in the shared `sync/` folder, and the other one restores it.
// Whole-database "fast-forward": ids stay identical on both computers (vault rows get per-computer ids
// on import, so a row-by-row merge would have to translate every reference). If both computers changed
// database-only data since they last synced, the user picks which one to keep; the loser stays in
// backups/pre-restore-*.db. Notes are never at stake: they travel as .md files.
import { invoke } from "@tauri-apps/api/core";
import type { Db } from "./db/types";
import { SCHEMA_VERSION } from "./db/migrations";
import { getSetting, setSetting } from "./services/settings";
import { nowIso, sha256Text } from "./util";

/**
 * Every table, by how it takes part in the fingerprint (all of them travel in the snapshot):
 * - data: user data with no source in the vault; changing it means "this computer has news".
 * - vault: rebuilt from the .md files or derived from them (each computer imports the vault itself).
 * - log: histories and caches that change by themselves (audit, AI usage, runs…).
 * tests/stateSync.test.ts fails when a migration adds a table that is not listed here.
 */
export const TABLE_CLASS: Record<string, "data" | "vault" | "log"> = {
  settings: "data", documents: "data", taggings: "data", collections: "data", collection_items: "data", relations: "data",
  graph_positions: "data", project_decisions: "data", task_dependencies: "data", events: "data", goal_milestones: "data",
  goal_reviews: "data", journal_entries: "data", memories: "data", conversations: "data", messages: "data", automations: "data",
  integrations: "data", inbox_items: "data", dashboards: "data",
  projects: "vault", tasks: "vault", goals: "vault", tags: "vault", chunks: "vault", chunks_fts: "vault", search_index: "vault", vault_files: "vault",
  document_versions: "log", entities: "log", task_history: "log", ai_usage: "log", automation_runs: "log", sync_log: "log",
  external_items: "log", notifications: "log", audit_log: "log", backups: "log",
};

const RESTRICTED = "('confidential','local_only','excluded')";
/** Fingerprint queries for `data` tables that are partly written by the vault import or by background work. */
const FP_SQL: Record<string, string> = {
  // Library files and restricted notes live only in the DB; for vault notes only the DB-only flags count.
  documents: `SELECT id, kind, favorite, archived, privacy, project_id, stored_path,
      CASE WHEN kind <> 'note' OR privacy IN ${RESTRICTED} THEN title || char(0) || content || char(0) || folder || char(0) || properties END AS body
    FROM documents WHERE kind <> 'note' OR favorite = 1 OR archived = 1 OR privacy IN ${RESTRICTED}`,
  taggings: "SELECT * FROM taggings WHERE ref NOT LIKE 'doc:%'", // inline #tags come from the vault
  relations: "SELECT id, src, dst, kind, status FROM relations WHERE origin = 'manual' OR status = 'rejected'", // decisions, not wiki links/AI
  graph_positions: "SELECT * FROM graph_positions WHERE pinned = 1", // free nodes are re-saved every time the layout runs
  automations: "SELECT id, name, kind, enabled, schedule, config, allow_ai, budget_usd FROM automations", // not last/next run
  integrations: "SELECT id, kind, name, config, enabled FROM integrations", // not last sync/error
  events: "SELECT * FROM events WHERE source = 'local'", // calendar/ICS imports get fresh ids on each computer
};

/** Settings that belong to this computer: kept across an import and never counted as news. */
export const isLocalKey = (k: string) =>
  ["terminal.keepAwake", "automations.resident", "onboarding.done"].includes(k) || /^(sync|ai\.embedModels|reminded)\./.test(k); // reminded.*: each computer shows its own reminders once
/** Settings that travel but are bookkeeping written by automations/reminders/migrations. */
const isNoiseKey = (k: string) => isLocalKey(k) || /^(seen|migrated)\./.test(k);

async function dataRows(db: Db): Promise<[string, Record<string, unknown>[]][]> {
  const out: [string, Record<string, unknown>[]][] = [];
  for (const [table, cls] of Object.entries(TABLE_CLASS)) {
    if (cls !== "data") continue;
    let rows = await db.query<Record<string, unknown>>(FP_SQL[table] ?? `SELECT * FROM ${table}`);
    // Columns added by migration v4 are left out while empty, so a v3 and a v4 database with the same diary hash alike (no false conflict after updating or importing).
    if (table === "journal_entries") rows = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => !(["mood", "mood_pm"].includes(k) && v === null) && !(k === "content_pm" && v === "") && !(k === "emotions" && v === "[]"))));
    if (table === "settings") rows = rows.filter((r) => !isNoiseKey(String(r.key))).map((r) => ({ key: r.key, value: r.value }));
    out.push([table, rows]);
  }
  return out;
}

/** Hash of the database-only user data; order-independent (VACUUM may renumber rowids). */
export async function fingerprint(db: Db): Promise<string> {
  return sha256Text((await dataRows(db)).flatMap(([t, rows]) => [t, ...rows.map((r) => JSON.stringify(r)).sort()]).join("\n"));
}

/** No user data of its own (a fresh install whose notes came from the vault); the built-in automations, all off, don't count. */
export async function isPristine(db: Db): Promise<boolean> {
  return (await dataRows(db)).every(([t, rows]) => (t === "automations" ? rows.every((r) => !r.enabled) : rows.length === 0));
}

// ---------- storage: the shared folder (Rust commands in files.rs; a fake in tests) ----------

export interface Manifest { format: "zinc-state"; device: string; name: string; gen: number; exportedAt: string; schemaVersion: number; sha256: string; size: number; since?: string }
export interface StateStore {
  /** Writes `<name>.db` (atomically) from the open database. */
  exportDb(name: string): Promise<{ sha256: string; size: number }>;
  /** Replaces the open database with `<name>.db` after checking it; the current one goes to pre-restore-<label>.db. */
  importDb(name: string, sha256: string, label: string): Promise<void>;
  read(name: string): Promise<string | null>;
  write(name: string, content: string): Promise<void>;
}
export const tauriStateStore: StateStore = {
  exportDb: (name) => invoke("state_export", { name }),
  importDb: (name, sha256, label) => invoke("state_import", { name, sha256, label }),
  read: (name) => invoke("state_read", { name }),
  write: (name, content) => invoke("state_write", { name, content }),
};

/** This computer's bookkeeping (a local setting, so an import never overwrites it). */
interface LocalState { gen: number; lastFp: string | null; imported: Record<string, number>; lastSyncAt?: string; since?: string }
const STATE_KEY = "sync.state";
const loadState = (db: Db) => getSetting<LocalState>(db, STATE_KEY, { gen: 0, lastFp: null, imported: {} });
const saveState = (db: Db, s: LocalState) => setSetting(db, STATE_KEY, s);

export async function readManifest(store: StateStore, device: string): Promise<Manifest | null> {
  const text = await store.read(device);
  if (!text) return null;
  try { const m = JSON.parse(text) as Manifest; return m.format === "zinc-state" ? m : null; } catch { return null; }
}

// Export, import and «keep mine» read and rewrite sync.state and swap the database: one at a time
// (the 15-min timer, the close handler and the button can overlap).
let chain: Promise<unknown> = Promise.resolve();
let importing = false;
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}
/** Resolves when no export/import is running (or queued). */
export const whenIdle = () => chain.then(() => {});
export const isImporting = () => importing;

/** Publishes this computer's snapshot when its data changed since the last one (or when forced). */
export function exportIfChanged(db: Db, store: StateStore, me: { id: string; name: string }, force = false): Promise<boolean> {
  return exclusive(() => doExport(db, store, me, force));
}
async function doExport(db: Db, store: StateStore, me: { id: string; name: string }, force: boolean): Promise<boolean> {
  const st = await loadState(db);
  const fp = await fingerprint(db);
  if (!force && st.gen > 0 && st.lastFp === fp) return false;
  const snap = await store.exportDb(me.id);
  const gen = st.gen + 1, since = st.since ?? nowIso();
  const m: Manifest = { format: "zinc-state", device: me.id, name: me.name, gen, exportedAt: nowIso(), schemaVersion: SCHEMA_VERSION, since, ...snap };
  await store.write(me.id, JSON.stringify(m, null, 2));
  await saveState(db, { ...st, gen, lastFp: fp, since });
  return true;
}

export type Decision = "up-to-date" | "export" | "import" | "conflict";
/** Pure: what «Sincronizar ahora» does, from "did I change?" and "did the other publish something I haven't taken?". */
export function decide(localChanged: boolean, remoteNew: boolean): Decision {
  return remoteNew ? (localChanged ? "conflict" : "import") : localChanged ? "export" : "up-to-date";
}

export async function plan(db: Db, store: StateStore, peerId: string): Promise<{ decision: Decision; peer: Manifest | null }> {
  const st = await loadState(db);
  const peer = await readManifest(store, peerId);
  // Never synced and nothing of its own (Zinc just installed on the second computer): take the other's data without asking.
  const localChanged = st.lastFp === null && (await isPristine(db)) ? false : st.lastFp !== (await fingerprint(db));
  const remoteNew = !!peer && peer.gen > (st.imported[peerId] ?? 0);
  return { decision: decide(localChanged, remoteNew), peer };
}

const stamp = () => nowIso().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);

/**
 * Takes the other computer's snapshot. This computer's own settings (isLocalKey) are put back afterwards.
 * If the user never chose, the computer that published first stays principal (automations run only there).
 * The caller must reload the app afterwards (migrations and the vault scan run at boot).
 */
export function importPeer(db: Db, store: StateStore, peer: Manifest): Promise<void> {
  return exclusive(async () => {
    importing = true;
    try { await doImport(db, store, peer); } finally { importing = false; }
  });
}
async function doImport(db: Db, store: StateStore, peer: Manifest): Promise<void> {
  if (peer.schemaVersion > SCHEMA_VERSION) throw new Error(`«${peer.name}» usa una versión más reciente de Zinc. Actualiza Zinc en este equipo antes de sincronizar.`);
  const local = (await db.query<{ key: string; value: string; updated_at: string }>("SELECT * FROM settings")).filter((r) => isLocalKey(r.key));
  const since = (await loadState(db)).since;
  await store.importDb(peer.device, peer.sha256, `${stamp()}-${crypto.randomUUID().slice(0, 4)}-sync`); // unique even twice in a second
  const imported = (await db.query<{ key: string }>("SELECT key FROM settings")).filter((r) => isLocalKey(r.key));
  await db.batch([
    ...imported.map((r) => ({ sql: "DELETE FROM settings WHERE key = ?", params: [r.key] })),
    ...local.map((r) => ({ sql: "INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)", params: [r.key, r.value, r.updated_at] })),
  ]);
  if (!local.some((r) => r.key === PRINCIPAL_KEY)) await setSetting(db, PRINCIPAL_KEY, !!since && !!peer.since && since < peer.since);
  const st = await loadState(db); // re-read after the swap: this computer's, just put back
  await saveState(db, { ...st, imported: { ...st.imported, [peer.device]: peer.gen }, lastFp: await fingerprint(db), lastSyncAt: nowIso() });
}

/** Conflict resolved as «este equipo»: publish ours and treat the other's snapshot as seen. */
export function keepMine(db: Db, store: StateStore, me: { id: string; name: string }, peer: Manifest): Promise<void> {
  return exclusive(async () => {
    const st = await loadState(db);
    await saveState(db, { ...st, imported: { ...st.imported, [peer.device]: peer.gen } });
    await doExport(db, store, me, true);
    await saveState(db, { ...(await loadState(db)), lastSyncAt: nowIso() });
  });
}

export function markSynced(db: Db) { return exclusive(async () => saveState(db, { ...(await loadState(db)), lastSyncAt: nowIso() })); }
export async function lastSyncAt(db: Db) { return (await loadState(db)).lastSyncAt ?? null; }

// ---------- principal computer: the only one that runs automations ----------

export const PRINCIPAL_KEY = "sync.principal";
export const isPrincipal = (db: Db) => getSetting(db, PRINCIPAL_KEY, true);
