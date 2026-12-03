// Local automation engine. Runs only while Zinc (or its tray-resident process) is running; missed
// runs are recovered once at startup when still relevant. Times follow the system time zone.
import type { Db } from "../core/db/types";
import type { Platform } from "../core/platform";
import { bus } from "../core/bus";
import { nowIso, uid } from "../core/util";
import { notify } from "../core/services/personal";
import { occurrencesBetween } from "../core/services/events";
import { audit } from "../core/services/audit";
import { HANDLERS, type AutomationContext } from "./handlers";

export type Schedule =
  | { type: "daily"; time: string }                // "HH:MM"
  | { type: "weekly"; day: number; time: string }  // day: 0 = domingo … 6 = sábado
  | { type: "interval"; minutes: number }
  | { type: "manual" };

export interface Automation {
  id: string; name: string; kind: string; enabled: number; schedule: string; config: string;
  allow_ai: number; budget_usd: number; last_run_at: string | null; next_run_at: string | null; created_at: string; updated_at: string;
}

/** Next run strictly after `from`, computed with local wall-clock time (DST-safe). */
export function nextRun(s: Schedule, from: Date): Date | null {
  if (s.type === "manual") return null;
  if (s.type === "interval") return new Date(from.getTime() + Math.max(5, s.minutes) * 60_000);
  const [h, m] = s.time.split(":").map(Number);
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), h!, m!, 0, 0);
  if (s.type === "daily") {
    if (d <= from) d.setDate(d.getDate() + 1);
    return d;
  }
  let add = (s.day - d.getDay() + 7) % 7;
  if (add === 0 && d <= from) add = 7;
  d.setDate(d.getDate() + add);
  return d;
}

/** How long after its scheduled time a missed run is still worth doing at startup. */
function catchUpWindowMs(s: Schedule): number {
  if (s.type === "daily") return 12 * 3600_000;
  if (s.type === "weekly") return 2 * 86400_000;
  if (s.type === "interval") return s.minutes * 60_000;
  return 0;
}

export const DEFAULT_AUTOMATIONS: { kind: string; name: string; schedule: Schedule }[] = [
  { kind: "morning_summary", name: "Resumen matutino", schedule: { type: "daily", time: "08:00" } },
  { kind: "evening_summary", name: "Resumen nocturno", schedule: { type: "daily", time: "21:30" } },
  { kind: "weekly_review", name: "Revisión semanal", schedule: { type: "weekly", day: 0, time: "18:00" } },
  { kind: "doc_organize", name: "Organización documental", schedule: { type: "interval", minutes: 60 } },
  { kind: "task_detection", name: "Detección de tareas", schedule: { type: "daily", time: "13:00" } },
  { kind: "memory_maintenance", name: "Mantenimiento de memoria", schedule: { type: "weekly", day: 1, time: "09:00" } },
  { kind: "backup", name: "Copia de seguridad", schedule: { type: "daily", time: "23:00" } },
  { kind: "integrations_sync", name: "Sincronizar integraciones", schedule: { type: "interval", minutes: 30 } },
  { kind: "graph_organize", name: "Organizador de fondo", schedule: { type: "interval", minutes: 30 } },
];

/** Creates the built-in automations (disabled; the user turns them on). Idempotent. */
export async function ensureDefaultAutomations(db: Db) {
  const existing = new Set((await db.query<{ kind: string }>("SELECT kind FROM automations")).map((r) => r.kind));
  const now = nowIso();
  for (const a of DEFAULT_AUTOMATIONS) {
    if (existing.has(a.kind)) continue;
    await db.execute("INSERT INTO automations(id, name, kind, enabled, schedule, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)",
      [uid(), a.name, a.kind, JSON.stringify(a.schedule), now, now]);
  }
}

export async function listAutomations(db: Db) {
  return db.query<Automation>("SELECT * FROM automations ORDER BY name");
}

export async function updateAutomation(db: Db, id: string, p: { enabled?: boolean; schedule?: Schedule; allowAi?: boolean; budgetUsd?: number }) {
  const [a] = await db.query<Automation>("SELECT * FROM automations WHERE id = ?", [id]);
  if (!a) throw new Error("Automatización no encontrada");
  const schedule = p.schedule ?? (JSON.parse(a.schedule) as Schedule);
  if (schedule.type !== "manual" && schedule.type !== "interval" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) throw new Error("Hora inválida (HH:MM)");
  const enabled = p.enabled ?? !!a.enabled;
  const next = enabled ? nextRun(schedule, new Date())?.toISOString() ?? null : null;
  await db.execute("UPDATE automations SET enabled = ?, schedule = ?, allow_ai = ?, budget_usd = ?, next_run_at = ?, updated_at = ? WHERE id = ?",
    [Number(enabled), JSON.stringify(schedule), Number(p.allowAi ?? !!a.allow_ai), Math.max(0, p.budgetUsd ?? a.budget_usd), next, nowIso(), id]);
  bus.emit("automations");
}

export async function runHistory(db: Db, automationId: string, limit = 30) {
  return db.query<{ id: string; scheduled_for: string | null; started_at: string; finished_at: string | null; status: string; output: string | null; error: string | null }>(
    "SELECT * FROM automation_runs WHERE automation_id = ? ORDER BY started_at DESC LIMIT ?", [automationId, limit]);
}

const running = new Set<string>();

export async function runAutomation(db: Db, platform: Platform, a: Automation, scheduledFor: string | null, extra: Partial<AutomationContext> = {}) {
  if (running.has(a.id)) return null; // no overlapping runs of the same automation
  running.add(a.id);
  const runId = uid();
  const started = nowIso();
  await db.execute("INSERT INTO automation_runs(id, automation_id, scheduled_for, started_at, status) VALUES (?, ?, ?, ?, 'running')", [runId, a.id, scheduledFor, started]);
  try {
    const handler = HANDLERS[a.kind];
    if (!handler) throw new Error(`Tipo de automatización desconocido: ${a.kind}`);
    // Per-automation monthly AI budget: once spent, the run falls back to deterministic output.
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
    const [{ spent } = { spent: 0 }] = await db.query<{ spent: number }>("SELECT coalesce(sum(cost_usd), 0) AS spent FROM ai_usage WHERE automation_id = ? AND created_at >= ?", [a.id, monthStart]);
    const ctx: AutomationContext = { db, platform, automationId: a.id, allowAi: !!a.allow_ai, aiBudgetLeft: Math.max(0, a.budget_usd - spent), config: JSON.parse(a.config || "{}"), ...extra };
    const out = await handler(ctx);
    await db.execute("UPDATE automation_runs SET finished_at = ?, status = 'ok', output = ? WHERE id = ?", [nowIso(), out.markdown.slice(0, 50000), runId]);
    if (out.notify) await notify(db, out.notify.title, out.notify.body ?? "", "info", `automation:${a.id}`);
    await audit(db, "automation.run", `automation:${a.id}`, { kind: a.kind }, "automation");
    return out;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.execute("UPDATE automation_runs SET finished_at = ?, status = 'error', error = ? WHERE id = ?", [nowIso(), msg.slice(0, 4000), runId]);
    await notify(db, `Error en «${a.name}»`, msg.slice(0, 300), "error", `automation:${a.id}`);
    return null;
  } finally {
    const schedule = JSON.parse(a.schedule) as Schedule;
    await db.execute("UPDATE automations SET last_run_at = ?, next_run_at = ? WHERE id = ?",
      [started, a.enabled ? nextRun(schedule, new Date())?.toISOString() ?? null : null, a.id]);
    running.delete(a.id);
    bus.emit("automations");
  }
}

/**
 * One scheduler pass. At startup (`recover`), each overdue automation runs at most once if still
 * inside its catch-up window; otherwise the miss is recorded as skipped and rescheduled.
 */
export async function tick(db: Db, platform: Platform, now = new Date(), recover = false) {
  const due = await db.query<Automation>("SELECT * FROM automations WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?", [now.toISOString()]);
  for (const a of due) {
    const schedule = JSON.parse(a.schedule) as Schedule;
    const late = now.getTime() - Date.parse(a.next_run_at!);
    if (recover && late > catchUpWindowMs(schedule)) {
      await db.batch([
        { sql: "INSERT INTO automation_runs(id, automation_id, scheduled_for, started_at, finished_at, status, output) VALUES (?, ?, ?, ?, ?, 'skipped', ?)",
          params: [uid(), a.id, a.next_run_at, nowIso(), nowIso(), "Zinc no estaba abierto a la hora programada; la ejecución ya no era relevante."] },
        { sql: "UPDATE automations SET next_run_at = ? WHERE id = ?", params: [nextRun(schedule, now)?.toISOString() ?? null, a.id] },
      ]);
      continue;
    }
    await runAutomation(db, platform, a, a.next_run_at);
  }
  await eventReminders(db, now);
  // Enabled automations without a computed next run (e.g. after import) get one.
  for (const a of await db.query<Automation>("SELECT * FROM automations WHERE enabled = 1 AND next_run_at IS NULL")) {
    const n = nextRun(JSON.parse(a.schedule), now);
    if (n) await db.execute("UPDATE automations SET next_run_at = ? WHERE id = ?", [n.toISOString(), a.id]);
  }
}

/** Notifies once per occurrence when its reminder time arrives (skips reminders more than 1 h late). */
export async function eventReminders(db: Db, now = new Date()) {
  const horizon = new Date(now.getTime() + 2 * 86400_000);
  const occ = await occurrencesBetween(db, new Date(now.getTime() - 3600_000), horizon);
  for (const o of occ) {
    const m = o.event.reminder_min;
    if (m == null) continue;
    const at = o.start.getTime() - m * 60_000;
    if (at > now.getTime() || now.getTime() - at > 3600_000) continue;
    const key = `reminded.${o.key}`;
    const [seen] = await db.query("SELECT 1 FROM settings WHERE key = ?", [key]);
    if (seen) continue;
    await db.execute("INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)", [key, "true", nowIso()]);
    const when = o.event.all_day ? "hoy" : o.start.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
    await notify(db, `Recordatorio: ${o.event.title}`, `${when}${o.event.location ? ` · ${o.event.location}` : ""}`, "info", `event:${o.event.id}`);
  }
}

export function startScheduler(db: Db, platform: Platform, intervalMs = 30_000): () => void {
  let stopped = false;
  void tick(db, platform, new Date(), true);
  const t = setInterval(() => { if (!stopped) void tick(db, platform); }, intervalMs);
  return () => { stopped = true; clearInterval(t); };
}
