// Backups (SQLite snapshots via VACUUM INTO) and open-format exports (JSON, Markdown, CSV, ICS).
import type { Db } from "./db/types";
import type { Platform, BackupInfo } from "./platform";
import { SCHEMA_VERSION } from "./db/migrations";
import { nowIso, uid } from "./util";
import { exportIcs, type CalEvent } from "./services/events";
import { audit } from "./services/audit";

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);

export async function createBackup(db: Db, p: Platform, destDir: string | null, kind: "manual" | "auto" = "manual"): Promise<BackupInfo> {
  const b = await p.backupCreate(destDir, `${stamp()}-${kind}`);
  await db.execute("INSERT INTO backups(id, path, sha256, size, schema_version, created_at, note) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [uid(), b.path, b.sha256, b.size, SCHEMA_VERSION, nowIso(), kind]);
  await audit(db, "backup.create", null, { path: b.path, kind }, kind === "auto" ? "automation" : "user");
  return b;
}

export async function verifyBackup(db: Db, p: Platform, path: string) {
  const r = await p.backupVerify(path);
  await db.execute("UPDATE backups SET verified_at = ? WHERE path = ?", [nowIso(), path]);
  return r;
}

/** Restores a snapshot; the backend saves the current DB as pre-restore-*.db first. Caller reloads the app. */
export async function restoreBackup(p: Platform, path: string) {
  await p.backupRestore(path, stamp());
}

/** Keeps the newest `keep` automatic snapshots in the default folder; manual ones are never deleted. */
export async function applyRetention(db: Db, p: Platform, keep: number): Promise<number> {
  const autos = (await p.backupList(null)).filter((e) => e.rel.endsWith("-auto.db"));
  let removed = 0;
  for (const old of autos.slice(Math.max(1, keep))) {
    await p.backupDelete(old.abs);
    await db.execute("DELETE FROM backups WHERE path = ?", [old.abs]);
    removed++;
  }
  return removed;
}

const EXPORT_TABLES = ["projects", "project_decisions", "documents", "document_versions", "tags", "taggings", "collections", "collection_items",
  "entities", "relations", "tasks", "task_dependencies", "task_history", "events", "goals", "goal_milestones", "goal_reviews", "journal_entries",
  "memories", "conversations", "messages", "ai_usage", "automations", "automation_runs", "integrations", "sync_log", "external_items",
  "inbox_items", "notifications", "dashboards", "audit_log"];

/** Full export in JSON. Contains no credentials: secrets live only in Windows Credential Manager. */
export async function exportJson(db: Db): Promise<string> {
  const data: Record<string, unknown[]> = {};
  for (const t of EXPORT_TABLES) data[t] = await db.query(`SELECT * FROM ${t}`);
  const settings = await db.query<{ key: string }>("SELECT * FROM settings WHERE key NOT LIKE 'seen.%'");
  return JSON.stringify({ format: "zinc-export", version: 1, schemaVersion: SCHEMA_VERSION, exportedAt: nowIso(), settings, data }, null, 2);
}

const safeName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/\.+$/, "").trim().slice(0, 120) || "sin-titulo";

/** Writes every note/idea/link as a Markdown file with front matter into `dir` (a folder picked by the user). */
export async function exportMarkdown(db: Db, p: Platform, dir: string): Promise<number> {
  const docs = await db.query<{ id: string; title: string; content: string; kind: string; folder: string; source_ref: string | null; created_at: string; updated_at: string; ai_summary: string | null }>(
    "SELECT id, title, content, kind, folder, source_ref, created_at, updated_at, ai_summary FROM documents WHERE kind <> 'file' OR content <> ''");
  const tagRows = await db.query<{ ref: string; name: string }>("SELECT g.ref, t.name FROM taggings g JOIN tags t ON t.id = g.tag_id WHERE g.ref LIKE 'doc:%'");
  const tags = new Map<string, string[]>();
  for (const r of tagRows) (tags.get(r.ref) ?? tags.set(r.ref, []).get(r.ref)!).push(r.name);
  const used = new Set<string>();
  const sep = dir.includes("\\") ? "\\" : "/";
  for (const d of docs) {
    const folder = d.folder.split("/").map(safeName).filter(Boolean).join(sep);
    let name = safeName(d.title);
    for (let i = 2; used.has(`${folder}/${name}`.toLowerCase()); i++) name = `${safeName(d.title)} (${i})`;
    used.add(`${folder}/${name}`.toLowerCase());
    const fm = [
      "---", `id: ${d.id}`, `tipo: ${d.kind}`, `creado: ${d.created_at}`, `actualizado: ${d.updated_at}`,
      ...(d.source_ref ? [`origen: ${JSON.stringify(d.source_ref)}`] : []),
      ...(tags.get(`doc:${d.id}`)?.length ? [`etiquetas: [${tags.get(`doc:${d.id}`)!.map((t) => JSON.stringify(t)).join(", ")}]`] : []),
      ...(d.ai_summary ? [`resumen_ia: ${JSON.stringify(d.ai_summary)}`] : []),
      "---", "",
    ].join("\n");
    await p.writeText([dir, folder, `${name}.md`].filter(Boolean).join(sep), fm + d.content);
  }
  await audit(db, "export.markdown", null, { dir, count: docs.length });
  return docs.length;
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // neutralize spreadsheet formula injection
  return /[",\n;]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
};

export async function exportTasksCsv(db: Db): Promise<string> {
  const rows = await db.query<Record<string, unknown>>(
    `SELECT t.title AS titulo, t.description AS descripcion, t.status AS estado, t.priority AS prioridad, t.start_date AS inicio, t.due_date AS vence,
            t.estimate_min AS estimado_min, t.actual_min AS real_min, p.name AS proyecto, t.recurrence AS recurrencia, t.completed_at AS completada, t.created_at AS creada
     FROM tasks t LEFT JOIN projects p ON p.id = t.project_id ORDER BY t.created_at`);
  const cols = ["titulo", "descripcion", "estado", "prioridad", "inicio", "vence", "estimado_min", "real_min", "proyecto", "recurrencia", "completada", "creada"];
  return "﻿" + [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\r\n");
}

export async function exportCalendarIcs(db: Db): Promise<string> {
  return exportIcs(await db.query<CalEvent>("SELECT * FROM events ORDER BY start_at"));
}
