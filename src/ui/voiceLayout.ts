/** Small pure helpers of the Voz view. */

/** «0.9 s» / «320 ms». */
export const fmtMs = (ms?: number) => (ms === undefined ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Words of a text with the whitespace that follows each one, so it can be shown word by word. */
export const wordsOf = (text: string) => text.match(/\S+\s*/g) ?? [];

/** How many words have been «said» after `elapsedMs` at `rate` (1 = about 2.8 words a second, the pace of Spanish speech). */
export const saidWords = (total: number, elapsedMs: number, rate = 1) => Math.min(total, Math.floor((elapsedMs / 1000) * 2.8 * rate));

/** Counts timestamps (ISO) of today into `n` equal slots of the day (local time). */
export function todaySlots(iso: string[], now: Date, n = 6): number[] {
  const out = Array<number>(n).fill(0), day = now.toDateString();
  for (const s of iso) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime()) && d.toDateString() === day) out[Math.min(n - 1, Math.floor((d.getHours() * n) / 24))]!++;
  }
  return out;
}

export const SUGGESTIONS = ["¿Qué tengo para hoy?", "Resume mis notas más recientes", "¿Qué tareas vencen esta semana?"];
