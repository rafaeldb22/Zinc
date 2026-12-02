import { invoke } from "@tauri-apps/api/core";
import type { Db, ExecResult, SqlValue, Stmt } from "./types";

export const tauriDb: Db = {
  query: <T,>(sql: string, params: SqlValue[] = []) => invoke<T[]>("db_query", { sql, params }),
  execute: (sql: string, params: SqlValue[] = []) => invoke<ExecResult>("db_execute", { sql, params }),
  batch: async (stmts: Stmt[]) => {
    await invoke("db_batch", { stmts: stmts.map((s) => ({ sql: s.sql, params: s.params ?? [] })) });
  },
};
