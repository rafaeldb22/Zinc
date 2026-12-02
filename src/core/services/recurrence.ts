import { rrulestr } from "rrule";
import { localDate } from "../util";

/**
 * rrule works in UTC; we feed it local wall-clock time disguised as UTC ("floating" time) so a
 * weekly 09:00 event stays at 09:00 across daylight-saving changes in the system time zone.
 */
const toFloating = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
const fromFloating = (d: Date) => new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());

function parseLocal(s: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const [y, m, d] = s.split("-").map(Number); return new Date(y!, m! - 1, d!); }
  return new Date(s);
}

export function ruleFor(rule: string, start: Date) {
  const r = rule.replace(/^RRULE:/i, "").trim();
  return rrulestr(r, { dtstart: toFloating(start) });
}

/** Next date (YYYY-MM-DD) strictly after `from` for a task recurrence rule. */
export function nextOccurrence(rule: string, from: string): string | null {
  try {
    const start = parseLocal(from);
    const next = ruleFor(rule, start).after(toFloating(start), false);
    return next ? localDate(fromFloating(next)) : null;
  } catch { return null; }
}

/** Occurrence start instants of a recurring item inside [from, to). Capped to keep the UI safe. */
export function occurrences(rule: string, start: string, from: Date, to: Date, cap = 500): Date[] {
  try {
    return ruleFor(rule, parseLocal(start))
      .between(toFloating(from), toFloating(to), true, (_d, i) => i < cap)
      .map(fromFloating)
      .filter((d) => d < to);
  } catch { return []; }
}

export const RECURRENCE_PRESETS: { label: string; rule: string }[] = [
  { label: "Cada día", rule: "FREQ=DAILY" },
  { label: "Días laborables", rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
  { label: "Cada semana", rule: "FREQ=WEEKLY" },
  { label: "Cada dos semanas", rule: "FREQ=WEEKLY;INTERVAL=2" },
  { label: "Cada mes", rule: "FREQ=MONTHLY" },
  { label: "Cada año", rule: "FREQ=YEARLY" },
];
