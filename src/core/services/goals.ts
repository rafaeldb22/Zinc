import type { Db } from "../db/types";
import { bus } from "../bus";
import { ref } from "../refs";
import { nowIso, uid } from "../util";
import { audit, type Actor } from "./audit";
import { vaultRemove, vaultWrite } from "../vaultHook";
import { indexItem, unindexItem } from "./search";

export type Horizon = "short" | "medium" | "long";
export interface Goal {
  id: string; title: string; description: string; horizon: Horizon; kind: "quantitative" | "qualitative";
  target_date: string | null; metric_unit: string | null; target_value: number | null; current_value: number | null;
  status: "active" | "achieved" | "abandoned"; created_at: string; updated_at: string;
}
export interface Milestone { id: string; goal_id: string; title: string; done: number; due_date: string | null; position: number }
export const HORIZON_LABEL: Record<Horizon, string> = { short: "Corto plazo", medium: "Medio plazo", long: "Largo plazo" };

export async function listGoals(db: Db, status?: Goal["status"]) {
  return db.query<Goal>(`SELECT * FROM goals ${status ? "WHERE status = ?" : ""} ORDER BY horizon = 'short' DESC, horizon = 'medium' DESC, target_date`, status ? [status] : []);
}
export async function getGoal(db: Db, id: string) {
  const [g] = await db.query<Goal>("SELECT * FROM goals WHERE id = ?", [id]);
  return g;
}

export async function saveGoal(db: Db, g: Partial<Goal> & { title: string }, actor: Actor = "user"): Promise<Goal> {
  if (!g.title.trim()) throw new Error("El objetivo necesita un título");
  if (g.kind === "quantitative" && (g.target_value === null || g.target_value === undefined)) throw new Error("Un objetivo cuantitativo necesita un valor objetivo");
  const now = nowIso();
  const id = g.id ?? uid();
  await db.execute(
    `INSERT INTO goals(id, title, description, horizon, kind, target_date, metric_unit, target_value, current_value, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, horizon=excluded.horizon, kind=excluded.kind,
       target_date=excluded.target_date, metric_unit=excluded.metric_unit, target_value=excluded.target_value,
       current_value=excluded.current_value, status=excluded.status, updated_at=excluded.updated_at`,
    [id, g.title.trim(), g.description ?? "", g.horizon ?? "medium", g.kind ?? "qualitative", g.target_date ?? null,
      g.metric_unit ?? null, g.target_value ?? null, g.current_value ?? null, g.status ?? "active", now, now],
  );
  await indexItem(db, ref("goal", id), "goal", g.title, g.description ?? "");
  await audit(db, g.id ? "goal.update" : "goal.create", ref("goal", id), undefined, actor);
  await vaultWrite(db, ref("goal", id), actor);
  bus.emit("goals");
  return (await getGoal(db, id))!;
}

export async function deleteGoal(db: Db, id: string, actor: Actor = "user") {
  const r = ref("goal", id);
  await db.batch([
    { sql: "DELETE FROM relations WHERE src = ? OR dst = ?", params: [r, r] },
    { sql: "DELETE FROM goals WHERE id = ?", params: [id] },
  ]);
  await unindexItem(db, r);
  await audit(db, "goal.delete", r, undefined, actor);
  await vaultRemove(db, r, actor);
  bus.emit("goals");
}

/**
 * Progress in [0,1] from verifiable data only: quantitative → current/target; qualitative → share
 * of milestones done. Returns null when there is nothing to measure (no invented percentages).
 */
export function goalProgress(g: Goal, milestones: Milestone[]): number | null {
  if (g.kind === "quantitative" && g.target_value) return Math.max(0, Math.min(1, (g.current_value ?? 0) / g.target_value));
  if (milestones.length) return milestones.filter((m) => m.done).length / milestones.length;
  return null;
}

export async function milestones(db: Db, goalId: string) {
  return db.query<Milestone>("SELECT * FROM goal_milestones WHERE goal_id = ? ORDER BY position, rowid", [goalId]);
}
export async function addMilestone(db: Db, goalId: string, title: string, due: string | null = null) {
  if (!title.trim()) return;
  await db.execute("INSERT INTO goal_milestones(id, goal_id, title, due_date, position) VALUES (?, ?, ?, ?, (SELECT coalesce(max(position),0)+1 FROM goal_milestones WHERE goal_id = ?))",
    [uid(), goalId, title.trim(), due, goalId]);
  bus.emit("goals");
}
export async function toggleMilestone(db: Db, id: string, done: boolean) {
  await db.execute("UPDATE goal_milestones SET done = ? WHERE id = ?", [Number(done), id]);
  bus.emit("goals");
}
export async function deleteMilestone(db: Db, id: string) {
  await db.execute("DELETE FROM goal_milestones WHERE id = ?", [id]);
  bus.emit("goals");
}

export async function reviews(db: Db, goalId: string) {
  return db.query<{ id: string; note: string; value: number | null; created_at: string }>("SELECT * FROM goal_reviews WHERE goal_id = ? ORDER BY created_at DESC", [goalId]);
}
/** A review is the history of a goal; for quantitative goals it also records the new current value. */
export async function addReview(db: Db, goalId: string, note: string, value: number | null) {
  const now = nowIso();
  await db.batch([
    { sql: "INSERT INTO goal_reviews(id, goal_id, note, value, created_at) VALUES (?, ?, ?, ?, ?)", params: [uid(), goalId, note, value, now] },
    ...(value === null ? [] : [{ sql: "UPDATE goals SET current_value = ?, updated_at = ? WHERE id = ?", params: [value, now, goalId] }]),
  ]);
  bus.emit("goals");
}
