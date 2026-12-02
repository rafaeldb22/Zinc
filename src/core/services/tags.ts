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
