import type { Db } from "../db/types";
import { bus } from "../bus";
import { ref } from "../refs";
import { addDays, localDate, nowIso, uid } from "../util";
import { audit, type Actor } from "./audit";
import { indexItem, unindexItem } from "./search";
import { occurrences } from "./recurrence";

export type EventKind = "event" | "study" | "work" | "deadline";
export interface CalEvent {
  id: string; title: string; description: string; start_at: string; end_at: string; all_day: number;
  location: string | null; category: string | null; color: string | null; recurrence: string | null;
  reminder_min: number | null; kind: EventKind; project_id: string | null; source: string;
  external_id: string | null; read_only: number; created_at: string; updated_at: string;
}
/** A concrete (possibly recurring) instance placed on the calendar. */
export interface Occurrence { event: CalEvent; start: Date; end: Date; key: string }

export type EventInput = Partial<Omit<CalEvent, "id" | "created_at" | "updated_at">> & { title: string; start_at: string; end_at: string };

export const KIND_LABEL: Record<EventKind, string> = { event: "Evento", study: "Bloque de estudio", work: "Bloque de trabajo", deadline: "Fecha límite" };

/** All-day events store dates (YYYY-MM-DD, end exclusive); timed events store ISO instants. */
export function parseEventDate(s: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const [y, m, d] = s.split("-").map(Number); return new Date(y!, m! - 1, d!); }
  return new Date(s);
}

function validate(e: Partial<EventInput>) {
  if (e.title !== undefined && !e.title.trim()) throw new Error("El evento necesita un título");
  if (e.start_at && e.end_at && parseEventDate(e.end_at) < parseEventDate(e.start_at)) throw new Error("El evento termina antes de empezar");
}

/** Input for a one-day event made from the day panel: all-day (end exclusive) or `HH:MM` for one hour. */
export function dayEventInput(day: string, title: string, time: string | null, color: string | null): EventInput {
  if (time === null) return { title, start_at: day, end_at: addDays(day, 1), all_day: 1, color };
  const s = new Date(`${day}T${time}`);
  if (!/^\d{2}:\d{2}$/.test(time) || isNaN(s.getTime())) throw new Error("Hora inválida");
  return { title, start_at: s.toISOString(), end_at: new Date(s.getTime() + 3600_000).toISOString(), color };
}

export async function getEvent(db: Db, id: string) {
  const [e] = await db.query<CalEvent>("SELECT * FROM events WHERE id = ?", [id]);
  return e;
}

export async function createEvent(db: Db, e: EventInput, actor: Actor = "user"): Promise<CalEvent> {
  validate(e);
  const id = uid();
  const now = nowIso();
  await db.execute(
    `INSERT INTO events(id, title, description, start_at, end_at, all_day, location, category, color, recurrence, reminder_min, kind, project_id, source, external_id, read_only, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, e.title.trim(), e.description ?? "", e.start_at, e.end_at, e.all_day ?? 0, e.location ?? null, e.category ?? null,
      e.color ?? null, e.recurrence ?? null, e.reminder_min ?? null, e.kind ?? "event", e.project_id ?? null,
      e.source ?? "local", e.external_id ?? null, e.read_only ?? 0, now, now],
  );
  await indexItem(db, ref("event", id), "event", e.title, e.description ?? "");
  await audit(db, "event.create", ref("event", id), undefined, actor);
  bus.emit("events");
  return (await getEvent(db, id))!;
}

export async function updateEvent(db: Db, id: string, p: Partial<EventInput>, actor: Actor = "user"): Promise<CalEvent> {
  const cur = await getEvent(db, id);
  if (!cur) throw new Error("Evento no encontrado");
  if (cur.read_only) throw new Error("Este evento procede de un calendario externo de solo lectura");
  const next = { ...cur, ...p };
  validate(next);
  await db.execute(
    `UPDATE events SET title=?, description=?, start_at=?, end_at=?, all_day=?, location=?, category=?, color=?, recurrence=?, reminder_min=?, kind=?, project_id=?, updated_at=? WHERE id=?`,
    [next.title.trim(), next.description, next.start_at, next.end_at, next.all_day, next.location, next.category, next.color,
      next.recurrence, next.reminder_min, next.kind, next.project_id, nowIso(), id],
  );
  await indexItem(db, ref("event", id), "event", next.title, next.description);
  await audit(db, "event.update", ref("event", id), undefined, actor);
  bus.emit("events");
  return (await getEvent(db, id))!;
}

export async function deleteEvent(db: Db, id: string, actor: Actor = "user") {
  const cur = await getEvent(db, id);
  if (cur && (cur.read_only || cur.source !== "local")) throw new Error("Este evento procede de un calendario externo de solo lectura");
  const r = ref("event", id);
  await db.batch([
    { sql: "DELETE FROM relations WHERE src = ? OR dst = ?", params: [r, r] },
    { sql: "DELETE FROM events WHERE id = ?", params: [id] },
  ]);
  await unindexItem(db, r);
  await audit(db, "event.delete", r, undefined, actor);
  bus.emit("events");
}

/** Expands events (including recurring ones) into concrete occurrences overlapping [from, to). */
export async function occurrencesBetween(db: Db, from: Date, to: Date): Promise<Occurrence[]> {
  const toIso = to.toISOString();
  const rows = await db.query<CalEvent>(
    // Dates compare lexicographically against ISO instants well enough for a coarse prefilter.
    "SELECT * FROM events WHERE recurrence IS NOT NULL OR (start_at < ? AND end_at >= ?) ORDER BY start_at",
    [toIso, addDays(localDate(from), -1)],
  );
  const out: Occurrence[] = [];
  for (const e of rows) {
    const s = parseEventDate(e.start_at), en = parseEventDate(e.end_at);
    const dur = Math.max(0, en.getTime() - s.getTime());
    const starts = e.recurrence ? occurrences(e.recurrence, e.start_at, new Date(from.getTime() - dur), to) : [s];
    for (const st of starts) {
      const end = new Date(st.getTime() + dur);
      if (st < to && (end > from || (dur === 0 && st >= from))) out.push({ event: e, start: st, end, key: `${e.id}@${st.getTime()}` });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Overlapping timed occurrences (all-day items and deadlines don't block time). */
export function findConflicts(occ: Occurrence[]): [Occurrence, Occurrence][] {
  const timed = occ.filter((o) => !o.event.all_day && o.event.kind !== "deadline" && o.end > o.start)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: [Occurrence, Occurrence][] = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length && timed[j]!.start < timed[i]!.end; j++) out.push([timed[i]!, timed[j]!]);
  }
  return out;
}

// ---------- ICS (RFC 5545) ----------

function unfold(ics: string): string[] {
  return ics.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}
const unescapeIcs = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
const escapeIcs = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** shortcut: TZID times are read as local wall time (no VTIMEZONE math); fine for same-zone calendars, upgrade to ical.js if needed. */
function icsDate(value: string, params: string): { iso: string; allDay: boolean } {
  if (/VALUE=DATE(?!-)/.test(params) || /^\d{8}$/.test(value)) {
    return { iso: `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`, allDay: true };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) throw new Error(`Fecha ICS no reconocida: ${value}`);
  const [, y, mo, d, h, mi, s, z] = m;
  const date = z ? new Date(Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!)) : new Date(+y!, +mo! - 1, +d!, +h!, +mi!, +s!);
  return { iso: date.toISOString(), allDay: false };
}

export interface ParsedIcsEvent { uid: string; title: string; description: string; location: string | null; start_at: string; end_at: string; all_day: number; recurrence: string | null }

export function parseIcs(ics: string): ParsedIcsEvent[] {
  const out: ParsedIcsEvent[] = [];
  let cur: Record<string, { value: string; params: string }> | null = null;
  for (const line of unfold(ics)) {
    if (line === "BEGIN:VEVENT") { cur = {}; continue; }
    if (line === "END:VEVENT" && cur) {
      if (cur.DTSTART) {
        const st = icsDate(cur.DTSTART.value, cur.DTSTART.params);
        let en = cur.DTEND ? icsDate(cur.DTEND.value, cur.DTEND.params).iso : st.iso;
        if (!cur.DTEND && st.allDay) en = addDays(st.iso, 1);
        out.push({
          uid: cur.UID?.value ?? `${st.iso}-${cur.SUMMARY?.value ?? ""}`,
          title: unescapeIcs(cur.SUMMARY?.value ?? "(sin título)"), description: unescapeIcs(cur.DESCRIPTION?.value ?? ""),
          location: cur.LOCATION ? unescapeIcs(cur.LOCATION.value) : null, start_at: st.iso, end_at: en, all_day: st.allDay ? 1 : 0,
          recurrence: cur.RRULE?.value ?? null,
        });
      }
      cur = null; continue;
    }
    if (!cur) continue;
    const m = line.match(/^([A-Z-]+)((?:;[^:]*)?):(.*)$/);
    if (m) cur[m[1]!] = { params: m[2]!, value: m[3]! };
  }
  return out;
}

/** Imports (or updates by UID) events from ICS text. */
export async function importIcs(db: Db, ics: string, source = "ics", readOnly = false): Promise<{ added: number; updated: number }> {
  let added = 0, updated = 0;
  for (const e of parseIcs(ics)) {
    const [existing] = await db.query<{ id: string }>("SELECT id FROM events WHERE source = ? AND external_id = ?", [source, e.uid]);
    if (existing) {
      await db.execute("UPDATE events SET title=?, description=?, location=?, start_at=?, end_at=?, all_day=?, recurrence=?, updated_at=? WHERE id=?",
        [e.title, e.description, e.location, e.start_at, e.end_at, e.all_day, e.recurrence, nowIso(), existing.id]);
      updated++;
    } else {
      await createEvent(db, { ...e, source, external_id: e.uid, read_only: readOnly ? 1 : 0 }, "integration");
      added++;
    }
  }
  bus.emit("events");
  return { added, updated };
}

const icsStamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function exportIcs(events: CalEvent[]): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zinc//ES", "CALSCALE:GREGORIAN"];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:${e.external_id ?? e.id}@zinc`, `DTSTAMP:${icsStamp(e.updated_at)}`);
    if (e.all_day) lines.push(`DTSTART;VALUE=DATE:${e.start_at.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${e.end_at.replace(/-/g, "")}`);
    else lines.push(`DTSTART:${icsStamp(e.start_at)}`, `DTEND:${icsStamp(e.end_at)}`);
    lines.push(`SUMMARY:${escapeIcs(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeIcs(e.description)}`);
    if (e.location) lines.push(`LOCATION:${escapeIcs(e.location)}`);
    if (e.recurrence) lines.push(`RRULE:${e.recurrence.replace(/^RRULE:/i, "")}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
