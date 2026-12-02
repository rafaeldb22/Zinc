import type { Db } from "../db/types";
import { bus } from "../bus";
import { ref } from "../refs";
import { localDate, nowIso, uid } from "../util";
import { audit, type Actor } from "./audit";
import { vaultRemove, vaultWrite } from "../vaultHook";
import { indexItem, unindexItem } from "./search";

export type ProjectKind = "academic" | "personal" | "software";
export type ProjectStatus = "active" | "paused" | "done" | "archived";
export interface Project {
  id: string; name: string; description: string; kind: ProjectKind; status: ProjectStatus; color: string | null;
  repo_url: string | null; start_date: string | null; due_date: string | null; created_at: string; updated_at: string;
}
export const PROJECT_KIND_LABEL: Record<ProjectKind, string> = { academic: "Académico", personal: "Personal", software: "Software" };
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = { active: "Activo", paused: "En pausa", done: "Terminado", archived: "Archivado" };

export async function listProjects(db: Db, includeArchived = false) {
  return db.query<Project>(`SELECT * FROM projects ${includeArchived ? "" : "WHERE status <> 'archived'"} ORDER BY status = 'active' DESC, updated_at DESC`);
}
export async function getProject(db: Db, id: string) {
  const [p] = await db.query<Project>("SELECT * FROM projects WHERE id = ?", [id]);
  return p;
}

export async function saveProject(db: Db, p: Partial<Project> & { name: string }, actor: Actor = "user"): Promise<Project> {
  if (!p.name.trim()) throw new Error("El proyecto necesita un nombre");
  if (p.repo_url && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(p.repo_url)) throw new Error("URL de repositorio no válida (https://github.com/usuario/repo)");
  const now = nowIso();
  const id = p.id ?? uid();
  await db.execute(
    `INSERT INTO projects(id, name, description, kind, status, color, repo_url, start_date, due_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, kind=excluded.kind, status=excluded.status,
       color=excluded.color, repo_url=excluded.repo_url, start_date=excluded.start_date, due_date=excluded.due_date, updated_at=excluded.updated_at`,
    [id, p.name.trim(), p.description ?? "", p.kind ?? "personal", p.status ?? "active", p.color ?? null, p.repo_url ?? null,
      p.start_date ?? null, p.due_date ?? null, now, now],
  );
  await indexItem(db, ref("project", id), "project", p.name, p.description ?? "");
  await audit(db, p.id ? "project.update" : "project.create", ref("project", id), undefined, actor);
  await vaultWrite(db, ref("project", id), actor);
  bus.emit("projects");
  return (await getProject(db, id))!;
}

export async function deleteProject(db: Db, id: string, actor: Actor = "user") {
  const r = ref("project", id);
  await db.batch([
    { sql: "DELETE FROM relations WHERE src = ? OR dst = ?", params: [r, r] },
    { sql: "DELETE FROM projects WHERE id = ?", params: [id] },
  ]);
  await unindexItem(db, r);
  await audit(db, "project.delete", r, undefined, actor);
  await vaultRemove(db, r, actor);
  bus.emit("projects");
}

export interface ProjectStats { open: number; done: number; overdue: number; docs: number; events: number; lastActivity: string | null }

export async function projectStats(db: Db, id: string, today = localDate()): Promise<ProjectStats> {
  const [s] = await db.query<ProjectStats>(
    `SELECT
      (SELECT count(*) FROM tasks WHERE project_id = ?1 AND status NOT IN ('done','cancelled')) AS open,
      (SELECT count(*) FROM tasks WHERE project_id = ?1 AND status = 'done') AS done,
      (SELECT count(*) FROM tasks WHERE project_id = ?1 AND status NOT IN ('done','cancelled') AND substr(due_date,1,10) < ?2) AS overdue,
      (SELECT count(*) FROM documents WHERE project_id = ?1) AS docs,
      (SELECT count(*) FROM events WHERE project_id = ?1) AS events,
      (SELECT max(t) FROM (SELECT max(updated_at) AS t FROM tasks WHERE project_id = ?1
                           UNION ALL SELECT max(updated_at) FROM documents WHERE project_id = ?1
                           UNION ALL SELECT updated_at FROM projects WHERE id = ?1)) AS lastActivity`,
    [id, today]);
  return s!;
}

/** Active projects with no activity in `days` days, or with overdue tasks. Deterministic, no AI. */
export async function projectsNeedingAttention(db: Db, days = 14) {
  const out: { project: Project; reason: string }[] = [];
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  for (const p of await listProjects(db)) {
    if (p.status !== "active") continue;
    const s = await projectStats(db, p.id);
    if (s.overdue) out.push({ project: p, reason: `${s.overdue} tarea(s) atrasada(s)` });
    else if (s.lastActivity && s.lastActivity < cutoff) out.push({ project: p, reason: `Sin actividad desde ${s.lastActivity.slice(0, 10)}` });
  }
  return out;
}

export async function decisions(db: Db, projectId: string) {
  return db.query<{ id: string; title: string; body: string; decided_at: string }>(
    "SELECT id, title, body, decided_at FROM project_decisions WHERE project_id = ? ORDER BY decided_at DESC", [projectId]);
}
export async function addDecision(db: Db, projectId: string, title: string, body: string) {
  if (!title.trim()) throw new Error("La decisión necesita un título");
  await db.execute("INSERT INTO project_decisions(id, project_id, title, body, decided_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [uid(), projectId, title.trim(), body, localDate(), nowIso()]);
  bus.emit("projects");
}
export async function deleteDecision(db: Db, id: string) {
  await db.execute("DELETE FROM project_decisions WHERE id = ?", [id]);
  bus.emit("projects");
}

/** Chronological activity for a project (tasks, docs, decisions, events). */
export async function projectTimeline(db: Db, id: string, limit = 100) {
  return db.query<{ at: string; type: string; title: string; ref: string }>(
    `SELECT * FROM (
       SELECT updated_at AS at, 'tarea' AS type, title, 'task:'||id AS ref FROM tasks WHERE project_id = ?1
       UNION ALL SELECT updated_at, 'documento', title, 'doc:'||id FROM documents WHERE project_id = ?1
       UNION ALL SELECT decided_at, 'decisión', title, 'project:'||project_id FROM project_decisions WHERE project_id = ?1
       UNION ALL SELECT start_at, 'evento', title, 'event:'||id FROM events WHERE project_id = ?1
     ) ORDER BY at DESC LIMIT ?2`, [id, limit]);
}
