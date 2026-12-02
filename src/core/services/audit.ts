import type { Db } from "../db/types";
import { nowIso } from "../util";

export type Actor = "user" | "ai" | "automation" | "system" | "integration";

export async function audit(db: Db, action: string, ref: string | null, detail?: unknown, actor: Actor = "user") {
  await db.execute("INSERT INTO audit_log(action, ref, detail, actor, created_at) VALUES (?, ?, ?, ?, ?)", [
    action, ref, detail === undefined ? null : JSON.stringify(detail), actor, nowIso(),
  ]);
}
