// Built-in automations. Each produces a deterministic Markdown report from local data; AI only adds
// an optional recommendation paragraph when the automation allows it and budget remains.
import type { Db } from "../core/db/types";
import type { Platform } from "../core/platform";
import { addDays, localDate, nowIso, sha256Text } from "../core/util";
import { listTasks, PRIORITY_LABEL, type Task } from "../core/services/tasks";
import { findConflicts, occurrencesBetween, type Occurrence } from "../core/services/events";
import { listProjects, projectsNeedingAttention, projectStats } from "../core/services/projects";
import { goalProgress, listGoals, milestones } from "../core/services/goals";
import { activeMemories, addInbox, journalRange, memoryConflicts } from "../core/services/personal";
import { detectMentions } from "../core/services/documents";
import { getSetting } from "../core/services/settings";
import { generate } from "../ai/assistant";
import { loadAiConfig } from "../ai/client";
import { needsLocal } from "../ai/rag";
import type { Privacy } from "../core/services/documents";
import { graphOrganize } from "./organize";

export interface AutomationContext {
  db: Db; platform: Platform; automationId: string; allowAi: boolean; aiBudgetLeft: number; config: Record<string, unknown>;
  now?: Date;
}
export interface AutomationOutput { markdown: string; notify?: { title: string; body?: string } }
export type Handler = (ctx: AutomationContext) => Promise<AutomationOutput>;

const fmtTime = (d: Date) => d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
const fmtDay = (d: Date) => d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
const taskLine = (t: Task) => `- ${t.title}${t.due_date ? ` · vence ${t.due_date}` : ""} · ${PRIORITY_LABEL[t.priority]}`;
const occLine = (o: Occurrence) => `- ${o.event.all_day ? "Todo el día" : `${fmtTime(o.start)}–${fmtTime(o.end)}`} · ${o.event.title}`;

/**
 * The report shown to the user may mention restricted material; the copy sent to an AI provider
 * must not. Drops the journal section unless its privacy level allows external use, and any line
 * naming a document whose privacy forbids external processing.
 */
export async function aiSafeData(db: Db, md: string): Promise<{ data: string }> {
  const config = await loadAiConfig(db);
  const journalPrivacy = await getSetting<Privacy>(db, "privacy.journal", "private");
  const restricted = await db.query<{ title: string; privacy: Privacy }>("SELECT title, privacy FROM documents WHERE privacy IN ('excluded','local_only','confidential')");
  const blockedTitles = restricted.filter((r) => r.privacy === "excluded" || needsLocal(r.privacy, config)).map((r) => r.title.toLowerCase()).filter((t) => t.length >= 2);
  const sections = md.split(/\n(?=### )/);
  const kept = sections.filter((s) => !s.startsWith("### Diario") || (journalPrivacy !== "excluded" && !needsLocal(journalPrivacy, config)));
  const data = kept.join("\n").split("\n").filter((line) => !blockedTitles.some((t) => line.toLowerCase().includes(t))).join("\n");
  return { data };
}

async function aiParagraph(ctx: AutomationContext, instruction: string, md: string): Promise<string> {
  if (!ctx.allowAi) return "";
  try {
    const { data } = await aiSafeData(ctx.db, md);
    const r = await generate(ctx.db, ctx.platform, "planning", instruction, data, { automationId: ctx.automationId, maxCostUsd: ctx.aiBudgetLeft, maxTokens: 600 });
    return `\n\n### Recomendación (generada por IA · ${r.provider}/${r.model})\n${r.text.trim()}`;
  } catch (e) {
    return `\n\n_Recomendación IA no disponible: ${e instanceof Error ? e.message : String(e)}_`;
  }
}

const dayBounds = (d: Date) => { const s = new Date(d); s.setHours(0, 0, 0, 0); const e = new Date(s); e.setDate(e.getDate() + 1); return [s, e] as const; };

export async function morningSummary(ctx: AutomationContext): Promise<AutomationOutput> {
  const { db } = ctx;
  const now = ctx.now ?? new Date();
  const today = localDate(now);
  const [s, e] = dayBounds(now);
  const [occ, todayTasks, overdue, upcoming, attention] = await Promise.all([
    occurrencesBetween(db, s, e), listTasks(db, { view: "today", today }), listTasks(db, { view: "overdue", today }),
    listTasks(db, { view: "upcoming", today }), projectsNeedingAttention(db),
  ]);
  const deadlines = upcoming.filter((t) => t.due_date && t.due_date <= addDays(today, 7));
  const conflicts = findConflicts(occ);
  const priorities = [...todayTasks].sort((a, b) => a.priority - b.priority).slice(0, 5);
  const docs = await db.query<{ title: string }>("SELECT title FROM documents WHERE archived = 0 ORDER BY coalesce(last_viewed_at, updated_at) DESC LIMIT 5");
  const md = [
    `## Resumen matutino · ${fmtDay(now)}`,
    `### Eventos de hoy (${occ.length})`, occ.length ? occ.map(occLine).join("\n") : "_Sin eventos._",
    conflicts.length ? `### Conflictos de horario\n${conflicts.map(([a, b]) => `- «${a.event.title}» se solapa con «${b.event.title}»`).join("\n")}` : "",
    `### Prioridades`, priorities.length ? priorities.map(taskLine).join("\n") : "_Nada urgente para hoy._",
    overdue.length ? `### Atrasadas (${overdue.length})\n${overdue.slice(0, 10).map(taskLine).join("\n")}` : "",
    deadlines.length ? `### Próximas fechas límite (7 días)\n${deadlines.slice(0, 10).map(taskLine).join("\n")}` : "",
    attention.length ? `### Proyectos que requieren atención\n${attention.map((a) => `- ${a.project.name}: ${a.reason}`).join("\n")}` : "",
    docs.length ? `### Documentos recientes\n${docs.map((d) => `- [[${d.title}]]`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  const rec = await aiParagraph(ctx, "Con estos datos del día, propón en 3-5 viñetas cómo organizar la jornada. No inventes datos.", md);
  return { markdown: md + rec, notify: { title: "Resumen matutino listo", body: `${occ.length} evento(s), ${todayTasks.length} tarea(s) para hoy, ${overdue.length} atrasada(s)` } };
}

export async function eveningSummary(ctx: AutomationContext): Promise<AutomationOutput> {
  const { db } = ctx;
  const now = ctx.now ?? new Date();
  const today = localDate(now);
  const [s] = dayBounds(now);
  const done = await db.query<Task>("SELECT * FROM tasks WHERE status = 'done' AND completed_at >= ? ORDER BY completed_at", [s.toISOString()]);
  const pending = await listTasks(db, { view: "today", today });
  const newDocs = await db.query<{ title: string }>("SELECT title FROM documents WHERE created_at >= ? ORDER BY created_at", [s.toISOString()]);
  const projects = await listProjects(db);
  const stats = await Promise.all(projects.filter((p) => p.status === "active").map(async (p) => ({ p, s: await projectStats(db, p.id, today) })));
  const tomorrow = (await listTasks(db, { view: "open", today })).filter((t) => !t.due_date || t.due_date <= addDays(today, 1)).sort((a, b) => a.priority - b.priority).slice(0, 5);
  const md = [
    `## Resumen nocturno · ${fmtDay(now)}`,
    `### Completadas hoy (${done.length})`, done.length ? done.map((t) => `- ${t.title}`).join("\n") : "_Ninguna tarea completada._",
    `### Pendientes para hoy (${pending.length})`, pending.length ? pending.map(taskLine).join("\n") : "_Nada pendiente._",
    newDocs.length ? `### Conocimiento añadido\n${newDocs.map((d) => `- [[${d.title}]]`).join("\n")}` : "",
    stats.length ? `### Proyectos activos\n${stats.map(({ p, s }) => `- ${p.name}: ${s.open} abiertas, ${s.done} hechas${s.overdue ? `, ${s.overdue} atrasadas` : ""}`).join("\n")}` : "",
    `### Propuesta para mañana`, tomorrow.length ? tomorrow.map(taskLine).join("\n") : "_Sin propuestas: no hay tareas abiertas._",
  ].filter(Boolean).join("\n\n");
  return { markdown: md + (await aiParagraph(ctx, "Resume el día en 2 frases y sugiere el foco de mañana. No inventes datos.", md)), notify: { title: "Resumen nocturno listo", body: `${done.length} tarea(s) completada(s) hoy` } };
}

export async function weeklyReview(ctx: AutomationContext): Promise<AutomationOutput> {
  const { db } = ctx;
  const now = ctx.now ?? new Date();
  const today = localDate(now);
  const weekAgo = addDays(today, -7);
  const done = await db.query<Task>("SELECT * FROM tasks WHERE status = 'done' AND completed_at >= ?", [new Date(Date.now() - 7 * 86400000).toISOString()]);
  const overdue = await listTasks(db, { view: "overdue", today });
  const goals = await listGoals(db, "active");
  const goalLines = await Promise.all(goals.map(async (g) => {
    const p = goalProgress(g, await milestones(db, g.id));
    return `- ${g.title}: ${p === null ? "sin métrica registrada" : `${Math.round(p * 100)} %`}`;
  }));
  const inactive = (await projectsNeedingAttention(db, 14)).map((a) => `- ${a.project.name}: ${a.reason}`);
  const journal = (await journalRange(db, weekAgo, today)).map((j) => ({ ...j, content: `${j.content} ${j.content_pm}`.trim() })).filter((j) => j.content); // mood-only days have no text
  const md = [
    `## Revisión semanal · ${weekAgo} → ${today}`,
    `### Progreso`, `- ${done.length} tarea(s) completada(s) esta semana`,
    goals.length ? `### Objetivos\n${goalLines.join("\n")}` : "",
    inactive.length ? `### Proyectos inactivos o con retrasos\n${inactive.join("\n")}` : "",
    overdue.length ? `### Tareas atrasadas (${overdue.length})\n${overdue.slice(0, 15).map(taskLine).join("\n")}` : "",
    `### Diario`, journal.length ? journal.map((j) => `- ${j.date}: ${j.content.split("\n")[0]?.slice(0, 120) ?? ""}`).join("\n") : "_Sin entradas esta semana._",
  ].filter(Boolean).join("\n\n");
  return { markdown: md + (await aiParagraph(ctx, "Analiza la semana: qué funcionó, qué se retrasó y 3 ajustes concretos. Explica en qué datos te basas.", md)), notify: { title: "Revisión semanal lista" } };
}

export async function docOrganize(ctx: AutomationContext): Promise<AutomationOutput> {
  const { db } = ctx;
  const since = new Date(Date.now() - 2 * 86400000).toISOString();
  const recent = await db.query<{ id: string }>("SELECT id FROM documents WHERE updated_at >= ? AND archived = 0 LIMIT 200", [since]);
  let mentions = 0;
  for (const d of recent) mentions += await detectMentions(db, d.id);
  const untagged = await db.query<{ title: string }>("SELECT title FROM documents d WHERE archived = 0 AND NOT EXISTS (SELECT 1 FROM taggings g WHERE g.ref = 'doc:' || d.id) LIMIT 20");
  const dupes = await db.query<{ sha256: string; n: number; titles: string }>(
    "SELECT sha256, count(*) AS n, group_concat(title, ' | ') AS titles FROM documents WHERE sha256 IS NOT NULL AND content <> '' GROUP BY sha256 HAVING n > 1 LIMIT 20");
  const errors = await db.query<{ title: string; status_detail: string | null }>("SELECT title, status_detail FROM documents WHERE status = 'error' LIMIT 20");
  let enriched = 0;
  if (ctx.allowAi) {
    const { enrichDocument } = await import("../ai/enrich");
    const pending = await db.query<{ id: string }>("SELECT id FROM documents WHERE archived = 0 AND privacy <> 'excluded' AND content <> '' AND json_extract(properties, '$.ai') IS NULL ORDER BY updated_at DESC LIMIT 10");
    const { getDoc } = await import("../core/services/documents");
    for (const p of pending) {
      try { const d = await getDoc(db, p.id); if (d && (await enrichDocument(db, ctx.platform, d))) enriched++; } catch { break; /* budget/provider exhausted */ }
    }
  }
  const md = [
    "## Organización documental",
    `- ${recent.length} documento(s) revisado(s), ${mentions} conexión(es) nueva(s) sugerida(s) por menciones`,
    ctx.allowAi ? `- ${enriched} documento(s) clasificado(s) por IA (sugerencias pendientes de revisión)` : "- IA desactivada para esta automatización",
    untagged.length ? `### Sin etiquetas\n${untagged.map((d) => `- [[${d.title}]]`).join("\n")}` : "",
    dupes.length ? `### Posibles duplicados\n${dupes.map((d) => `- ${d.titles}`).join("\n")}` : "",
    errors.length ? `### Errores de procesamiento\n${errors.map((d) => `- ${d.title}: ${d.status_detail ?? ""}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  return { markdown: md, notify: mentions || dupes.length ? { title: "Organización documental", body: `${mentions} conexión(es) sugerida(s), ${dupes.length} posible(s) duplicado(s)` } : undefined };
}

/** Finds unchecked checklist items and TODO lines in recently edited notes → Inbox proposals. */
export function findTaskCandidates(md: string): string[] {
  const out: string[] = [];
  for (const line of md.split("\n")) {
    const m = line.match(/^\s*[-*]\s+\[ \]\s+(.{3,200})$/) ?? line.match(/^\s*(?:TODO|PENDIENTE|HACER)\s*[:\-]\s*(.{3,200})$/i);
    if (m) out.push(m[1]!.trim());
  }
  return [...new Set(out)];
}

export async function taskDetection(ctx: AutomationContext): Promise<AutomationOutput> {
  const { db } = ctx;
  const since = new Date(Date.now() - 2 * 86400000).toISOString();
  const docs = await db.query<{ id: string; title: string; content: string }>(
    "SELECT id, title, content FROM documents WHERE kind IN ('note','idea','file','transcript') AND privacy <> 'excluded' AND updated_at >= ? LIMIT 300", [since]);
  const lines: string[] = [];
  for (const d of docs) {
    for (const c of findTaskCandidates(d.content)) {
      const key = await sha256Text(`taskcand:${d.id}:${c}`);
      const [seen] = await db.query("SELECT 1 FROM settings WHERE key = ?", [`seen.${key}`]);
      if (seen) continue;
      await addInbox(db, "task", c, `Tarea detectada en «${d.title}»`, d.id);
      await db.execute("INSERT INTO settings(key, value, updated_at) VALUES (?, '1', ?)", [`seen.${key}`, nowIso()]);
      lines.push(`- ${c} _(de [[${d.title}]])_`);
    }
  }
  return { markdown: `## Detección de tareas\n\n${lines.length ? `Propuestas enviadas a la Bandeja de entrada:\n${lines.join("\n")}` : "_No se detectaron tareas nuevas._"}`, notify: lines.length ? { title: "Tareas detectadas", body: `${lines.length} propuesta(s) en la Bandeja de entrada` } : undefined };
}

export async function memoryMaintenance(ctx: AutomationContext): Promise<AutomationOutput> {
  const { db } = ctx;
  const now = nowIso();
  const expired = await db.query<{ id: string; content: string }>("SELECT id, content FROM memories WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?", [now]);
  const conflicts = await memoryConflicts(db);
  const lowConf = (await activeMemories(db)).filter((m) => m.confidence < 0.6);
  const md = [
    "## Mantenimiento de memoria",
    expired.length ? `### Caducados (revisar)\n${expired.map((m) => `- ${m.content}`).join("\n")}` : "_Ningún recuerdo caducado._",
    conflicts.length ? `### Posibles contradicciones\n${conflicts.map(([a, b]) => `- «${a.content}» ↔ «${b.content}»`).join("\n")}` : "",
    lowConf.length ? `### Baja confianza\n${lowConf.map((m) => `- ${m.content}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  return { markdown: md, notify: expired.length || conflicts.length ? { title: "Revisa tu memoria", body: `${expired.length} caducado(s), ${conflicts.length} posible(s) contradicción(es)` } : undefined };
}

export async function backupJob(ctx: AutomationContext): Promise<AutomationOutput> {
  const { createBackup, applyRetention } = await import("../core/backup");
  const b = await createBackup(ctx.db, ctx.platform, null, "auto");
  const removed = await applyRetention(ctx.db, ctx.platform, await getSetting(ctx.db, "backups.retention", 14));
  return { markdown: `## Copia de seguridad\n\n- Archivo: \`${b.path}\`\n- Tamaño: ${(b.size / 1024).toFixed(0)} KB\n- SHA-256: \`${b.sha256}\`\n- Archivos nuevos copiados: ${b.filesCopied}\n- Copias antiguas eliminadas por retención: ${removed}` };
}

export async function integrationsSync(ctx: AutomationContext): Promise<AutomationOutput> {
  const { listIntegrations, syncIntegration } = await import("../integrations/connectors");
  const lines: string[] = [];
  for (const i of await listIntegrations(ctx.db)) {
    if (!i.enabled) continue;
    try {
      if (["local_folder", "obsidian"].includes(i.kind)) {
        const r = await syncIntegration(ctx.db, ctx.platform, i);
        lines.push(`- ${i.name}: ${r.added} nuevos, ${r.updated} actualizados, ${r.errors} errores${r.pendingReview ? `, ${r.pendingReview} pendientes de revisión` : ""}`);
      }
    } catch (e) { lines.push(`- ${i.name}: error — ${e instanceof Error ? e.message : String(e)}`); }
  }
  return { markdown: `## Sincronización\n\n${lines.join("\n") || "_No hay integraciones activas._"}` };
}

export const HANDLERS: Record<string, Handler> = {
  morning_summary: morningSummary, evening_summary: eveningSummary, weekly_review: weeklyReview, doc_organize: docOrganize,
  task_detection: taskDetection, memory_maintenance: memoryMaintenance, backup: backupJob, integrations_sync: integrationsSync, graph_organize: graphOrganize,
};

