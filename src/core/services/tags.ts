import type { Db } from "../db/types";
import { bus } from "../bus";
import { nowIso, uid } from "../util";

export interface Tag { id: string; name: string; color: string | null; count?: number }

export const normalizeTag = (s: string) => s.trim().replace(/^#/, "").replace(/\s+/g, "-").slice(0, 60);

/** Inline `#etiqueta` tags (ignores headings, URLs fragments and code spans roughly). */
export function extractInlineTags(md: string): string[] {
  const clean = md.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  const out = new Set<string>();
  for (const m of clean.matchAll(/(?:^|[\s(])#([\p{L}\p{N}_/-]{2,60})/gu)) out.add(m[1]!);
  return [...out];
}

export async function ensureTag(db: Db, name: string): Promise<string> {
  const n = normalizeTag(name);
  if (!n) throw new Error("Etiqueta vacía");
  const [row] = await db.query<{ id: string }>("SELECT id FROM tags WHERE name = ? COLLATE NOCASE", [n]);
  if (row) return row.id;
  const id = uid();
  await db.execute("INSERT INTO tags(id, name, created_at) VALUES (?, ?, ?)", [id, n, nowIso()]);
  return id;
}

export async function tagsOf(db: Db, ref: string): Promise<Tag[]> {
  return db.query<Tag>("SELECT t.id, t.name, t.color FROM taggings g JOIN tags t ON t.id = g.tag_id WHERE g.ref = ? ORDER BY t.name", [ref]);
}

export async function addTag(db: Db, ref: string, name: string, origin = "manual") {
  const id = await ensureTag(db, name);
  await db.execute("INSERT OR IGNORE INTO taggings(tag_id, ref, origin) VALUES (?, ?, ?)", [id, ref, origin]);
  bus.emit("tags");
}

export async function removeTag(db: Db, ref: string, tagId: string) {
  await db.execute("DELETE FROM taggings WHERE ref = ? AND tag_id = ?", [ref, tagId]);
  bus.emit("tags");
}

/** Replaces tags of a given origin (e.g. 'inline') leaving manual and AI tags alone. */
export async function syncTags(db: Db, ref: string, names: string[], origin: string) {
  const ids = await Promise.all(names.map((n) => ensureTag(db, n)));
  await db.batch([
    { sql: "DELETE FROM taggings WHERE ref = ? AND origin = ?", params: [ref, origin] },
    ...ids.map((id) => ({ sql: "INSERT OR IGNORE INTO taggings(tag_id, ref, origin) VALUES (?, ?, ?)", params: [id, ref, origin] })),
  ]);
}

export async function listTags(db: Db): Promise<Tag[]> {
  return db.query<Tag>("SELECT t.id, t.name, t.color, count(g.ref) AS count FROM tags t LEFT JOIN taggings g ON g.tag_id = t.id GROUP BY t.id ORDER BY count DESC, t.name");
}

export async function deleteTag(db: Db, id: string) {
  await db.execute("DELETE FROM tags WHERE id = ?", [id]);
  bus.emit("tags");
}

// ---------- collections (manual groupings across any entity type) ----------
export interface Collection { id: string; name: string; description: string; created_at: string; count: number }
export async function listCollections(db: Db): Promise<Collection[]> {
  return db.query<Collection>("SELECT c.*, (SELECT count(*) FROM collection_items i WHERE i.collection_id = c.id) AS count FROM collections c ORDER BY c.name COLLATE NOCASE");
}
export async function createCollection(db: Db, name: string, description = ""): Promise<string> {
  if (!name.trim()) throw new Error("La colección necesita un nombre");
  const id = uid();
  await db.execute("INSERT INTO collections(id, name, description, created_at) VALUES (?, ?, ?, ?)", [id, name.trim(), description, nowIso()]);
  bus.emit("tags");
  return id;
}
export async function deleteCollection(db: Db, id: string) {
  await db.batch([{ sql: "DELETE FROM collection_items WHERE collection_id = ?", params: [id] }, { sql: "DELETE FROM collections WHERE id = ?", params: [id] }]);
  bus.emit("tags");
}
export async function addToCollection(db: Db, collectionId: string, ref: string) {
  await db.execute("INSERT OR IGNORE INTO collection_items(collection_id, ref) VALUES (?, ?)", [collectionId, ref]);
  bus.emit("tags");
}
export async function removeFromCollection(db: Db, collectionId: string, ref: string) {
  await db.execute("DELETE FROM collection_items WHERE collection_id = ? AND ref = ?", [collectionId, ref]);
  bus.emit("tags");
}
