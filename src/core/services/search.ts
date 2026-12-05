import type { Db, SqlValue } from "../db/types";

export type SearchKind = "doc" | "task" | "project" | "goal" | "event" | "journal" | "entity";

/** Turns free text into a safe FTS5 prefix query: every token quoted, so user input can't inject syntax. */
export function ftsQuery(input: string): string {
  const tokens = input.normalize("NFC").match(/[\p{L}\p{N}_]+/gu) ?? [];
  return tokens.slice(0, 12).map((t) => `"${t}"*`).join(" ");
}

export async function indexItem(db: Db, ref: string, kind: SearchKind, title: string, body: string, tags = "") {
  await db.batch([
    { sql: "DELETE FROM search_index WHERE ref = ?", params: [ref] },
    { sql: "INSERT INTO search_index(ref, kind, title, body, tags) VALUES (?, ?, ?, ?, ?)", params: [ref, kind, title, body, tags] },
  ]);
}

export async function unindexItem(db: Db, ref: string) {
  await db.execute("DELETE FROM search_index WHERE ref = ?", [ref]);
}

export interface SearchHit { ref: string; kind: SearchKind; title: string; snippet: string; score: number }
export interface SearchFilters { kinds?: SearchKind[]; titleOnly?: boolean; tag?: string; limit?: number }

export async function search(db: Db, text: string, f: SearchFilters = {}): Promise<SearchHit[]> {
  const q = ftsQuery(text);
  if (!q && !f.tag) return [];
  const where: string[] = [];
  const params: SqlValue[] = [];
  if (q) { where.push("search_index MATCH ?"); params.push(f.titleOnly ? `title : (${q})` : q); }
  if (f.tag) { where.push("tags LIKE ?"); params.push(`%${f.tag}%`); }
  if (f.kinds?.length) { where.push(`kind IN (${f.kinds.map(() => "?").join(",")})`); params.push(...f.kinds); }
  params.push(f.limit ?? 50);
  return db.query<SearchHit>(
    `SELECT ref, kind, title, snippet(search_index, 3, '[[', ']]', ' … ', 12) AS snippet,
            bm25(search_index, 0, 0, 8, 1, 3) AS score
     FROM search_index WHERE ${where.join(" AND ")} ORDER BY score LIMIT ?`,
    params,
  );
}

/** Rebuilds the derived index from source tables (recovery path; originals are untouched). */
export async function rebuildSearchIndex(db: Db): Promise<number> {
  const tagsOf = `(SELECT group_concat(t.name, ' ') FROM taggings g JOIN tags t ON t.id = g.tag_id WHERE g.ref = `;
  await db.batch([
    { sql: "DELETE FROM search_index" },
    { sql: `INSERT INTO search_index(ref, kind, title, body, tags) SELECT 'doc:'||id, 'doc', title, content, coalesce(${tagsOf}'doc:'||id), '') FROM documents` },
    { sql: `INSERT INTO search_index(ref, kind, title, body, tags) SELECT 'task:'||id, 'task', title, description, coalesce(${tagsOf}'task:'||id), '') FROM tasks` },
    { sql: "INSERT INTO search_index(ref, kind, title, body, tags) SELECT 'project:'||id, 'project', name, description, '' FROM projects" },
    { sql: "INSERT INTO search_index(ref, kind, title, body, tags) SELECT 'goal:'||id, 'goal', title, description, '' FROM goals" },
    { sql: "INSERT INTO search_index(ref, kind, title, body, tags) SELECT 'event:'||id, 'event', title, description, '' FROM events" },
    { sql: "INSERT INTO search_index(ref, kind, title, body, tags) SELECT 'journal:'||date, 'journal', 'Diario '||date, trim(content || ' ' || content_pm), '' FROM journal_entries" },
    { sql: "INSERT INTO search_index(ref, kind, title, body, tags) SELECT 'entity:'||id, 'entity', name, description, type FROM entities" },
    { sql: "INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild')" },
  ]);
  const [r] = await db.query<{ n: number }>("SELECT count(*) AS n FROM search_index");
  return r?.n ?? 0;
}
