import type { Db, SqlValue } from "../db/types";
import { bus } from "../bus";
import { ref } from "../refs";
import { nowIso, sha256Text, uid } from "../util";
import { audit, type Actor } from "./audit";
import { indexItem, unindexItem } from "./search";
import { extractInlineTags, syncTags, tagsOf } from "./tags";
import { suggestRelation, syncWikiLinks } from "./relations";
import { getSetting } from "./settings";
import { vaultRemove, vaultWrite } from "../vaultHook";

export type DocKind = "note" | "file" | "link" | "idea" | "conversation" | "transcript" | "email";
export type Privacy = "public" | "private" | "confidential" | "local_only" | "excluded";

export interface Doc {
  id: string; kind: DocKind; title: string; content: string; ai_summary: string | null; folder: string;
  source: string; source_ref: string | null; mime: string | null; ext: string | null; size: number | null;
  sha256: string | null; stored_path: string | null; privacy: Privacy; favorite: number; archived: number;
  project_id: string | null; properties: string; status: string; status_detail: string | null;
  views: number; last_viewed_at: string | null; created_at: string; updated_at: string;
}

export type DocSummary = Omit<Doc, "content" | "ai_summary">;
const SUMMARY_COLS = "id, kind, title, folder, source, source_ref, mime, ext, size, sha256, stored_path, privacy, favorite, archived, project_id, properties, status, status_detail, views, last_viewed_at, created_at, updated_at";

/** `[[Title]]`, `[[Title|alias]]`, `[[Title#heading]]` → unique titles. */
export function extractWikiLinks(md: string): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(/\[\[([^\]\n|#]+)(?:#[^\]\n|]*)?(?:\|[^\]\n]*)?\]\]/g)) out.add(m[1]!.trim());
  return [...out].filter(Boolean);
}

/** `![[foto.png]]` embeds point at images in the vault's `Adjuntos/`, not at notes. */
export const isImageName = (t: string) => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(t);

/** Paragraph-aware chunking with overlap, for FTS-over-chunks and embeddings. */
export function chunkText(text: string, size = 1200, overlap = 150): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const paras = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let cur = "";
  const push = () => { if (cur.trim()) chunks.push(cur.trim()); };
  for (const p of paras) {
    if (p.length > size) {
      push(); cur = "";
      for (let i = 0; i < p.length; i += size - overlap) chunks.push(p.slice(i, i + size));
      continue;
    }
    if (cur.length + p.length + 2 > size) { push(); cur = cur.slice(-overlap) + "\n\n" + p; }
    else cur = cur ? `${cur}\n\n${p}` : p;
  }
  push();
  return chunks;
}

export async function getDoc(db: Db, id: string): Promise<Doc | undefined> {
  const [d] = await db.query<Doc>("SELECT * FROM documents WHERE id = ?", [id]);
  return d;
}

export async function findDocByTitle(db: Db, title: string): Promise<Doc | undefined> {
  const [d] = await db.query<Doc>(
    "SELECT * FROM documents WHERE title = ? COLLATE NOCASE ORDER BY (kind = 'note') DESC, updated_at DESC LIMIT 1", [title]);
  return d;
}

export interface DocFilter {
  kind?: DocKind; folder?: string; tag?: string; favorite?: boolean; archived?: boolean; projectId?: string;
  source?: string; limit?: number; offset?: number; order?: "updated" | "title" | "created";
}

/** SQL for «this folder or inside it»: exact and case-sensitive (LIKE would treat % and _ in a name as wildcards and ignore case). */
export function folderFilter(folder: string): { sql: string; params: string[] } {
  return { sql: "(folder = ? OR substr(folder, 1, length(?) + 1) = ? || '/')", params: [folder, folder, folder] };
}

export async function listDocs(db: Db, f: DocFilter = {}): Promise<DocSummary[]> {
  const where: string[] = ["archived = ?"];
  const params: SqlValue[] = [f.archived ? 1 : 0];
  if (f.kind) { where.push("kind = ?"); params.push(f.kind); }
  if (f.folder !== undefined) { const q = folderFilter(f.folder); where.push(q.sql); params.push(...q.params); }
  if (f.favorite) where.push("favorite = 1");
  if (f.projectId) { where.push("project_id = ?"); params.push(f.projectId); }
  if (f.source) { where.push("source = ?"); params.push(f.source); }
  if (f.tag) { where.push("id IN (SELECT substr(g.ref, 5) FROM taggings g JOIN tags t ON t.id = g.tag_id WHERE t.name = ? COLLATE NOCASE AND g.ref LIKE 'doc:%')"); params.push(f.tag); }
  const order = { updated: "updated_at DESC", title: "title COLLATE NOCASE", created: "created_at DESC" }[f.order ?? "updated"];
  params.push(f.limit ?? 500, f.offset ?? 0);
  return db.query<DocSummary>(`SELECT ${SUMMARY_COLS} FROM documents WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`, params);
}

export async function listFolders(db: Db): Promise<string[]> {
  const rows = await db.query<{ folder: string }>("SELECT DISTINCT folder FROM documents WHERE folder <> '' ORDER BY folder");
  return rows.map((r) => r.folder);
}

export interface NewDoc {
  kind?: DocKind; title: string; content?: string; folder?: string; source?: string; sourceRef?: string | null;
  mime?: string | null; ext?: string | null; size?: number | null; sha256?: string | null; storedPath?: string | null;
  privacy?: Privacy; projectId?: string | null; properties?: Record<string, unknown>; status?: string;
}

/** Unique note titles are enforced by an index; this finds a free variant ("Nota (2)"). */
async function freeTitle(db: Db, title: string, kind: DocKind, exceptId?: string): Promise<string> {
  if (kind !== "note") return title;
  let candidate = title;
  for (let i = 2; i < 500; i++) {
    const [row] = await db.query<{ id: string }>("SELECT id FROM documents WHERE kind = 'note' AND title = ? COLLATE NOCASE", [candidate]);
    if (!row || row.id === exceptId) return candidate;
    candidate = `${title} (${i})`;
  }
  return `${title} ${uid().slice(0, 6)}`;
}

export async function createDoc(db: Db, n: NewDoc, actor: Actor = "user"): Promise<Doc> {
  const now = nowIso();
  const id = uid();
  const kind = n.kind ?? "note";
  const title = await freeTitle(db, n.title.trim() || "Sin título", kind);
  const content = n.content ?? "";
  await db.execute(
    `INSERT INTO documents(id, kind, title, content, folder, source, source_ref, mime, ext, size, sha256, stored_path, privacy, project_id, properties, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, kind, title, content, n.folder ?? "", n.source ?? "manual", n.sourceRef ?? null, n.mime ?? null, n.ext ?? null,
      n.size ?? null, n.sha256 ?? (await sha256Text(content)), n.storedPath ?? null, n.privacy ?? (await getSetting<Privacy>(db, "privacy.defaultDocument", "private")),
      n.projectId ?? null, JSON.stringify(n.properties ?? {}), n.status ?? "ready", now, now],
  );
  await afterContentChange(db, id);
  await audit(db, "document.create", ref("doc", id), { kind, source: n.source ?? "manual" }, actor);
  if (kind === "note") await vaultWrite(db, ref("doc", id), actor);
  bus.emit("documents");
  return (await getDoc(db, id))!;
}

export interface DocPatch {
  title?: string; content?: string; folder?: string; privacy?: Privacy; favorite?: boolean; archived?: boolean;
  projectId?: string | null; properties?: Record<string, unknown>; aiSummary?: string | null; status?: string; statusDetail?: string | null;
}

/** Updates a document; content/title edits snapshot the previous version first. */
export async function updateDoc(db: Db, id: string, p: DocPatch, actor: Actor = "user"): Promise<Doc> {
  const cur = await getDoc(db, id);
  if (!cur) throw new Error("Documento no encontrado");
  const title = p.title !== undefined ? await freeTitle(db, p.title.trim() || "Sin título", cur.kind, id) : cur.title;
  const content = p.content ?? cur.content;
  const textChanged = title !== cur.title || content !== cur.content;
  const stmts = [];
  if (textChanged && cur.content.trim()) {
    stmts.push({ sql: "INSERT INTO document_versions(document_id, title, content, created_at) VALUES (?, ?, ?, ?)", params: [id, cur.title, cur.content, cur.updated_at] });
  }
  stmts.push({
    sql: `UPDATE documents SET title = ?, content = ?, folder = ?, privacy = ?, favorite = ?, archived = ?, project_id = ?, properties = ?,
          ai_summary = ?, status = ?, status_detail = ?, sha256 = CASE WHEN kind = 'file' THEN sha256 ELSE ? END, updated_at = ? WHERE id = ?`,
    params: [title, content, p.folder ?? cur.folder, p.privacy ?? cur.privacy,
      p.favorite === undefined ? cur.favorite : Number(p.favorite), p.archived === undefined ? cur.archived : Number(p.archived),
      p.projectId === undefined ? cur.project_id : p.projectId, p.properties ? JSON.stringify(p.properties) : cur.properties,
      p.aiSummary === undefined ? cur.ai_summary : p.aiSummary, p.status ?? cur.status,
      p.statusDetail === undefined ? cur.status_detail : p.statusDetail, await sha256Text(content), nowIso(), id],
  });
  await db.batch(stmts);
  if (textChanged) await afterContentChange(db, id);
  if (textChanged) await audit(db, "document.update", ref("doc", id), undefined, actor);
  if (cur.kind === "note" && (textChanged || p.folder !== undefined || p.properties || p.privacy !== undefined)) await vaultWrite(db, ref("doc", id), actor);
  bus.emit("documents");
  return (await getDoc(db, id))!;
}

/** Derived data: wiki links, inline tags, search index and chunks. Safe to re-run any time. */
export async function afterContentChange(db: Db, id: string) {
  const d = await getDoc(db, id);
  if (!d) return;
  const r = ref("doc", id);
  if (d.kind === "note" || d.kind === "idea") {
    const targets: string[] = [];
    for (const t of extractWikiLinks(d.content)) {
      if (isImageName(t)) { targets.push(ref("image", t)); continue; }
      const hit = await findDocByTitle(db, t);
      targets.push(hit ? ref("doc", hit.id) : ref("missing", t));
    }
    await syncWikiLinks(db, r, targets);
    await syncTags(db, r, extractInlineTags(d.content), "inline");
    // Notes that linked to this title before it existed now resolve to it.
    await db.execute("UPDATE OR IGNORE relations SET dst = ? WHERE dst = ? COLLATE NOCASE", [r, ref("missing", d.title)]);
  }
  const tags = (await tagsOf(db, r)).map((t) => t.name).join(" ");
  await indexItem(db, r, "doc", d.title, d.content, tags);
  await rechunk(db, id, d.content);
}

async function rechunk(db: Db, id: string, content: string) {
  const chunks = chunkText(content);
  const existing = await db.query<{ text: string }>("SELECT text FROM chunks WHERE document_id = ? ORDER BY idx", [id]);
  if (existing.length === chunks.length && existing.every((c, i) => c.text === chunks[i])) return; // keep embeddings
  await db.batch([
    { sql: "DELETE FROM chunks WHERE document_id = ?", params: [id] },
    ...chunks.map((text, idx) => ({ sql: "INSERT INTO chunks(document_id, idx, text) VALUES (?, ?, ?)", params: [id, idx, text] })),
  ]);
}

export async function markViewed(db: Db, id: string) {
  await db.execute("UPDATE documents SET views = views + 1, last_viewed_at = ? WHERE id = ?", [nowIso(), id]);
}

/** Deletes a Zinc document. Returns the stored file path (if no other document uses it) so the caller can remove the blob. */
export async function deleteDoc(db: Db, id: string, actor: Actor = "user"): Promise<string | null> {
  const d = await getDoc(db, id);
  if (!d) return null;
  const r = ref("doc", id);
  await db.batch([
    { sql: "DELETE FROM relations WHERE src = ? OR dst = ?", params: [r, r] },
    { sql: "DELETE FROM taggings WHERE ref = ?", params: [r] },
    { sql: "DELETE FROM collection_items WHERE ref = ?", params: [r] },
    { sql: "DELETE FROM graph_positions WHERE ref = ?", params: [r] },
    { sql: "DELETE FROM documents WHERE id = ?", params: [id] },
  ]);
  await unindexItem(db, r);
  await audit(db, "document.delete", r, { title: d.title }, actor);
  await vaultRemove(db, r, actor);
  bus.emit("documents");
  if (!d.stored_path) return null;
  const [other] = await db.query("SELECT 1 FROM documents WHERE stored_path = ? LIMIT 1", [d.stored_path]);
  return other ? null : d.stored_path;
}

export async function versions(db: Db, id: string) {
  return db.query<{ id: number; title: string; content: string; created_at: string }>(
    "SELECT id, title, content, created_at FROM document_versions WHERE document_id = ? ORDER BY id DESC LIMIT 100", [id]);
}

export async function backlinks(db: Db, id: string) {
  return db.query<{ id: string; title: string; kind: DocKind }>(
    `SELECT d.id, d.title, d.kind FROM relations r JOIN documents d ON 'doc:' || d.id = r.src
     WHERE r.dst = ? AND r.status = 'accepted' ORDER BY d.title`, [ref("doc", id)]);
}

/** Local, deterministic connection detection: other documents whose title appears in this text. */
export async function detectMentions(db: Db, id: string): Promise<number> {
  const d = await getDoc(db, id);
  if (!d) return 0;
  const text = d.content.toLowerCase();
  const others = await db.query<{ id: string; title: string }>(
    "SELECT id, title FROM documents WHERE id <> ? AND archived = 0 AND length(title) >= 5 LIMIT 5000", [id]);
  let n = 0;
  for (const o of others) {
    const t = o.title.toLowerCase();
    const idx = text.indexOf(t);
    if (idx < 0) continue;
    const before = text[idx - 1] ?? " ", after = text[idx + t.length] ?? " ";
    if (/[\p{L}\p{N}]/u.test(before) || /[\p{L}\p{N}]/u.test(after)) continue; // whole words only
    const res = await suggestRelation(db, {
      src: ref("doc", id), dst: ref("doc", o.id), kind: "reference", confidence: 0.6, origin: "system",
      justification: `El texto menciona «${o.title}»`, evidenceHash: await sha256Text(`mention:${o.title}`),
    });
    if (res === "created") n++;
  }
  return n;
}
