// What was done each day, from the audit log (the calendar is a history, not an agenda).
import type { Db } from "../db/types";
import { localDate, parseJson } from "../util";
import type { Actor } from "./audit";

export type ActivityVerb = "created" | "edited" | "completed" | "deleted";
export interface Activity { day: string; at: string; ref: string; kind: "doc" | "task" | "project" | "goal"; verb: ActivityVerb; actor: Actor; count: number; title: string | null }

const VERB: Record<string, ActivityVerb> = { create: "created", update: "edited", delete: "deleted" };
const KIND: Record<string, Activity["kind"]> = { document: "doc", task: "task", project: "project", goal: "goal" };

/**
 * Activity between two instants, newest first, grouped by local day. Repeated edits of the same item on the
 * same day collapse into one entry with a count; completing a task is its own verb.
 */
export async function activityBetween(db: Db, from: Date, to: Date): Promise<Activity[]> {
  const rows = await db.query<{ action: string; ref: string; detail: string | null; actor: Actor; created_at: string }>(
    `SELECT action, ref, detail, actor, created_at FROM audit_log
     WHERE created_at >= ? AND created_at < ? AND ref IS NOT NULL
       AND (action LIKE 'document.%' OR action LIKE 'task.%' OR action LIKE 'project.%' OR action LIKE 'goal.%')
     ORDER BY created_at DESC, id DESC`, [from.toISOString(), to.toISOString()]);
  const out: Activity[] = [];
  const seen = new Map<string, Activity>();
  for (const r of rows) {
    const [entity, op] = r.action.split(".") as [string, string];
    const kind = KIND[entity], base = VERB[op];
    if (!kind || !base) continue;
    const changes = parseJson<string[] | null>(r.detail, null);
    const verb: ActivityVerb = kind === "task" && op === "update" && Array.isArray(changes) && changes.some((c) => /^status: .* → done$/.test(c)) ? "completed" : base;
    const day = localDate(new Date(r.created_at));
    const key = `${day}|${r.ref}|${verb}`;
    const prev = seen.get(key);
    if (prev) { prev.count++; continue; }
    const deletedTitle = op === "delete" ? parseJson<{ title?: string } | null>(r.detail, null)?.title ?? null : null;
    const a: Activity = { day, at: r.created_at, ref: r.ref, kind, verb, actor: r.actor, count: 1, title: deletedTitle };
    seen.set(key, a);
    out.push(a);
  }
  // An item created and edited on the same day reads better as just "created".
  return out.filter((a) => !(a.verb === "edited" && seen.has(`${a.day}|${a.ref}|created`)));
}

export function countByDay(items: Activity[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of items) m.set(a.day, (m.get(a.day) ?? 0) + 1);
  return m;
}
