export type SqlValue = string | number | null;
export interface Stmt { sql: string; params?: SqlValue[] }
export interface ExecResult { changes: number; lastInsertRowid: number }

/** Minimal SQLite port. Implemented by Tauri (production) and node:sqlite (tests). */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  execute(sql: string, params?: SqlValue[]): Promise<ExecResult>;
  /** Runs all statements atomically. */
  batch(stmts: Stmt[]): Promise<void>;
}
