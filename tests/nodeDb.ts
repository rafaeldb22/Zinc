// Test-only Db adapter over node:sqlite (same SQLite engine features as the app, incl. FTS5).
import { DatabaseSync } from "node:sqlite";
import type { Db, SqlValue, Stmt } from "../src/core/db/types";
import { migrate } from "../src/core/db/migrations";

export function nodeDb(path = ":memory:"): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys = ON");
  const run = (s: Stmt) => {
    if (!s.params?.length && s.sql.includes(";")) { raw.exec(s.sql); return { changes: 0, lastInsertRowid: 0 }; }
    const r = raw.prepare(s.sql).run(...((s.params ?? []) as SqlValue[]));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  };
  return {
    raw,
    query: async <T,>(sql: string, params: SqlValue[] = []) => raw.prepare(sql).all(...params) as T[],
    execute: async (sql: string, params: SqlValue[] = []) => run({ sql, params }),
    batch: async (stmts: Stmt[]) => {
      raw.exec("BEGIN");
      try { for (const s of stmts) run(s); raw.exec("COMMIT"); } catch (e) { raw.exec("ROLLBACK"); throw e; }
    },
  };
}

export async function freshDb() {
  const db = nodeDb();
  await migrate(db);
  return db;
}
