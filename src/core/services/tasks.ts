import type { Db, SqlValue } from "../db/types";
import { bus } from "../bus";
import { ref } from "../refs";
import { localDate, nowIso, uid } from "../util";
import { audit, type Actor } from "./audit";
import { indexItem, unindexItem } from "./search";
import { nextOccurrence } from "./recurrence";
import { vaultRemove, vaultWrite } from "../vaultHook";

export type TaskStatus = "todo" | "doing" | "waiting" | "done" | "cancelled";
export interface Task {
  id: string; title: string; description: string; status: TaskStatus; priority: 0 | 1 | 2 | 3;
  start_date: string | null; due_date: string | null; estimate_min: number | null; actual_min: number | null;
  project_id: string | null; parent_id: string | null; recurrence: string | null; source_ref: string | null;
  completed_at: string | null; position: number; created_at: string; updated_at: string;
}
export const PRIORITY_LABEL = ["Urgente", "Alta", "Normal", "Baja"] as const;
export const STATUS_LABEL: Record<TaskStatus, string> = { todo: "Pendiente", doing: "En curso", waiting: "En espera", done: "Hecha", cancelled: "Cancelada" };

export type TaskInput = Partial<Omit<Task, "id" | "created_at" | "updated_at" | "completed_at">> & { title?: string };

const FIELDS = ["title", "description", "status", "priority", "start_date", "due_date", "estimate_min", "actual_min", "project_id", "parent_id", "recurrence", "source_ref", "position"] as const;

function validate(t: TaskInput) {
  if (t.title !== undefined && !t.title.trim()) throw new Error("La tarea necesita un título");
  if (t.priority !== undefined && ![0, 1, 2, 3].includes(t.priority)) throw new Error("Prioridad inválida");
  if (t.start_date && t.due_date && t.start_date.slice(0, 10) > t.due_date.slice(0, 10)) throw new Error("La fecha de inicio es posterior a la fecha límite");
}

export async function getTask(db: Db, id: string) {
  const [t] = await db.query<Task>("SELECT * FROM tasks WHERE id = ?", [id]);
  return t;
}

async function reindex(db: Db, t: Task) {
  await indexItem(db, ref("task", t.id), "task", t.title, t.description);
}

export async function createTask(db: Db, input: TaskInput & { title: string }, actor: Actor = "user"): Promise<Task> {
  validate(input);
  const now = nowIso();
  const id = uid();
  const [{ pos } = { pos: 0 }] = await db.query<{ pos: number }>("SELECT coalesce(max(position), 0) + 1 AS pos FROM tasks");
  await db.execute(
    `INSERT INTO tasks(id, title, description, status, priority, start_date, due_date, estimate_min, actual_min, project_id, parent_id, recurrence, source_ref, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, input.title.trim(), input.description ?? "", input.status ?? "todo", input.priority ?? 2, input.start_date ?? null,
      input.due_date ?? null, input.estimate_min ?? null, input.actual_min ?? null, input.project_id ?? null,
      input.parent_id ?? null, input.recurrence ?? null, input.source_ref ?? null, input.position ?? pos, now, now],
  );
  await db.execute("INSERT INTO task_history(task_id, change, created_at) VALUES (?, ?, ?)", [id, "creada", now]);
  const t = (await getTask(db, id))!;
  await reindex(db, t);
  await audit(db, "task.create", ref("task", id), undefined, actor);
  await vaultWrite(db, ref("task", id), actor);
  bus.emit("tasks");
  return t;
}

export async function updateTask(db: Db, id: string, patch: TaskInput, actor: Actor = "user"): Promise<Task> {
  const cur = await getTask(db, id);
  if (!cur) throw new Error("Tarea no encontrada");
  validate({ ...cur, ...patch });
  const sets: string[] = [];
  const params: SqlValue[] = [];
  const changes: string[] = [];
  for (const f of FIELDS) {
    if (patch[f] === undefined || patch[f] === cur[f]) continue;
    sets.push(`${f} = ?`);
    params.push(patch[f] as SqlValue);
    changes.push(`${f}: ${String(cur[f] ?? "—")} → ${String(patch[f] ?? "—")}`);
  }
  if (!sets.length) return cur;
  const now = nowIso();
  if (patch.status && patch.status !== cur.status) {
    sets.push("completed_at = ?");
    params.push(patch.status === "done" ? now : null);
  }
  sets.push("updated_at = ?");
  params.push(now, id);
  await db.batch([
    { sql: `UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`, params },
    { sql: "INSERT INTO task_history(task_id, change, created_at) VALUES (?, ?, ?)", params: [id, changes.join("; "), now] },
  ]);
  const t = (await getTask(db, id))!;
  await reindex(db, t);
  // Completing a recurring task spawns the next occurrence.
  if (patch.status === "done" && cur.status !== "done" && cur.recurrence && cur.due_date) {
    const next = nextOccurrence(cur.recurrence, cur.due_date);
    if (next) await createTask(db, { ...cur, status: "todo", due_date: next, start_date: null, actual_min: null }, "system");
  }
  await audit(db, "task.update", ref("task", id), changes, actor);
  await vaultWrite(db, ref("task", id), actor);
  bus.emit("tasks");
  return t;
}

export async function deleteTask(db: Db, id: string, actor: Actor = "user") {
  const r = ref("task", id);
  await db.batch([
    { sql: "DELETE FROM relations WHERE src = ? OR dst = ?", params: [r, r] },
    { sql: "DELETE FROM taggings WHERE ref = ?", params: [r] },
    { sql: "DELETE FROM tasks WHERE id = ?", params: [id] },
  ]);
  await unindexItem(db, r);
  await audit(db, "task.delete", r, undefined, actor);
  await vaultRemove(db, r, actor);
  bus.emit("tasks");
}

export type TaskView = "all" | "today" | "upcoming" | "overdue" | "completed" | "open" | "waiting";
export interface TaskFilter { view?: TaskView; projectId?: string | null; parentId?: string | null; priority?: number; today?: string; limit?: number }

export async function listTasks(db: Db, f: TaskFilter = {}): Promise<Task[]> {
  const today = f.today ?? localDate();
  const where: string[] = [];
  const params: SqlValue[] = [];
  const open = "status NOT IN ('done','cancelled')";
  switch (f.view ?? "open") {
    case "open": where.push(open); break;
    case "today": where.push(open, "(substr(due_date,1,10) <= ? OR substr(start_date,1,10) <= ?)"); params.push(today, today); break;
    case "upcoming": where.push(open, "substr(due_date,1,10) > ?"); params.push(today); break;
    case "overdue": where.push(open, "substr(due_date,1,10) < ?"); params.push(today); break;
    case "completed": where.push("status = 'done'"); break;
    case "waiting": where.push("status = 'waiting'"); break;
    case "all": break;
  }
  if (f.projectId !== undefined) { where.push(f.projectId === null ? "project_id IS NULL" : "project_id = ?"); if (f.projectId) params.push(f.projectId); }
  if (f.parentId !== undefined) { where.push(f.parentId === null ? "parent_id IS NULL" : "parent_id = ?"); if (f.parentId) params.push(f.parentId); }
  if (f.priority !== undefined) { where.push("priority = ?"); params.push(f.priority); }
  params.push(f.limit ?? 1000);
  const order = f.view === "completed" ? "completed_at DESC" : "CASE WHEN due_date IS NULL THEN 1 ELSE 0 END, due_date, priority, position";
  return db.query<Task>(`SELECT * FROM tasks ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${order} LIMIT ?`, params);
}

export async function taskHistory(db: Db, id: string) {
  return db.query<{ change: string; created_at: string }>("SELECT change, created_at FROM task_history WHERE task_id = ? ORDER BY id DESC", [id]);
}

export async function setDependency(db: Db, taskId: string, dependsOn: string, on: boolean) {
  if (on) {
    // Reject cycles: dependsOn must not (transitively) depend on taskId.
    const rows = await db.query<{ id: string }>(
      `WITH RECURSIVE dep(id) AS (SELECT ? UNION SELECT d.depends_on FROM task_dependencies d JOIN dep ON d.task_id = dep.id)
       SELECT id FROM dep WHERE id = ?`, [dependsOn, taskId]);
    if (rows.length) throw new Error("Esa dependencia crearía un ciclo");
    await db.execute("INSERT OR IGNORE INTO task_dependencies(task_id, depends_on) VALUES (?, ?)", [taskId, dependsOn]);
  } else {
    await db.execute("DELETE FROM task_dependencies WHERE task_id = ? AND depends_on = ?", [taskId, dependsOn]);
  }
  bus.emit("tasks");
}

export async function dependenciesOf(db: Db, id: string) {
  return db.query<Task>("SELECT t.* FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on WHERE d.task_id = ?", [id]);
}
