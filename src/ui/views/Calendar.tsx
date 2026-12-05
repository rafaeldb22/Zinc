// Calendar: events, the day's journal (mood + text + streak) and the activity history, all on one month.
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, NotebookPen, SquareCheck, FolderKanban, Target, CalendarDays, Flame, Clock, Trash2, Plus, type LucideIcon } from "lucide-react";
import { addDays, addMonths, endOfMonth, format, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { es } from "date-fns/locale";
import { app } from "../../app";
import { activityBetween, countByDay, type Activity, type ActivityVerb } from "../../core/services/activity";
import { useUi } from "../store";
import { createEvent, dayEventInput, deleteEvent, occurrencesBetween, type Occurrence } from "../../core/services/events";
import { EMOTIONS, emotionsOf, getJournal, journalRange, journalStreak, MOODS, moodSeries, hasEntry, saveEmotions, saveJournal, saveMood, topEmotions, type JournalEntry, type Part } from "../../core/services/personal";
import { addDays as addDay, localDate } from "../../core/util";
import { refLabels } from "../refs";
import { useData } from "../hooks";
import { openRef } from "../store";
import { Button, cx, Empty, Header, IconButton, Input, Segmented, TextArea, confirmDialog } from "../kit";

const ICON: Record<Activity["kind"], LucideIcon> = { doc: NotebookPen, task: SquareCheck, project: FolderKanban, goal: Target };
const NOUN: Record<Activity["kind"], string> = { doc: "la nota", task: "la tarea", project: "el proyecto", goal: "el objetivo" };
const VERB: Record<ActivityVerb, string> = { created: "Creó", edited: "Editó", completed: "Completó", deleted: "Eliminó" };
const WHO: Partial<Record<Activity["actor"], string>> = { integration: "desde la bóveda", ai: "IA", automation: "automatización", system: "sistema" };

export default function Calendar() {
  const [cursor, setCursor] = useState(() => new Date());
  const [day, setDay] = useState(() => localDate());
  const from = startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 });
  const to = addDays(startOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }), 7);
  const data = useData(async () => {
    const items = await activityBetween(app.db, from, to);
    const labels = await refLabels(app.db, items.filter((a) => a.verb !== "deleted").map((a) => a.ref));
    const occ = await occurrencesBetween(app.db, from, to);
    const events = new Map<string, Occurrence[]>();
    for (const o of occ) for (let d = new Date(o.start.getFullYear(), o.start.getMonth(), o.start.getDate()); d < to && (d <= o.start || d < o.end); d = addDays(d, 1)) {
      const k = localDate(d); events.set(k, [...(events.get(k) ?? []), o]);
    }
    const journal = new Map((await journalRange(app.db, localDate(from), localDate(to))).map((e) => [e.date, e]));
    const today = localDate(), last30 = await journalRange(app.db, addDay(today, -29), today);
    return { items, labels, counts: countByDay(items), events, journal, streak: await journalStreak(app.db, today), last30,
      weekAgo: await getJournal(app.db, addDay(day, -7)) };
  }, ["documents", "tasks", "projects", "goals", "events", "journal"], [from.getTime(), day]);
  const max = Math.max(1, ...(data.data?.counts.values() ?? []));
  const days = Array.from({ length: Math.round((to.getTime() - from.getTime()) / 86400000) }, (_, i) => addDays(from, i));
  const selected = data.data?.items.filter((a) => a.day === day) ?? [];

  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Calendario" sub="Eventos, diario con ánimo y lo que se ha hecho cada día en Zinc.">
        <IconButton icon={ChevronLeft} label="Mes anterior" onClick={() => setCursor(addMonths(cursor, -1))} />
        <span className="w-36 text-center text-[13px] capitalize">{format(cursor, "LLLL yyyy", { locale: es })}</span>
        <IconButton icon={ChevronRight} label="Mes siguiente" onClick={() => setCursor(addMonths(cursor, 1))} />
        <Button size="sm" onClick={() => { setCursor(new Date()); setDay(localDate()); }}>Hoy</Button>
      </Header>
      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 p-4 overflow-auto">
          <div className="grid grid-cols-7 gap-1.5 max-w-4xl">
            {["lun", "mar", "mié", "jue", "vie", "sáb", "dom"].map((d) => <div key={d} className="text-[11px] text-faint text-center pb-1">{d}</div>)}
            {days.map((d) => {
              const key = localDate(d), n = data.data?.counts.get(key) ?? 0, evs = data.data?.events.get(key) ?? [], mood = data.data?.journal.get(key)?.mood;
              return (
                <button key={key} type="button" onClick={() => setDay(key)} aria-pressed={key === day} aria-current={key === localDate() ? "date" : undefined} aria-label={`${format(d, "d 'de' LLLL", { locale: es })}: ${n} acciones, ${evs.length} eventos${mood ? `, ánimo ${MOODS[mood - 1]}` : ""}`}
                  className={cx("z-press relative min-h-[84px] rounded-md border text-left p-1.5 text-[12px] flex flex-col gap-0.5 overflow-hidden",
                    key === day ? "border-accent ring-2 ring-accent" : "border-line hover:border-faint", !isSameMonth(d, cursor) && "opacity-40")}
                  style={n ? { background: `color-mix(in srgb, var(--z-accent) ${Math.round(12 + (n / max) * 48)}%, transparent)` } : undefined}>
                  <span className="flex justify-between">
                    <span className={cx(key === localDate() && "text-accent font-semibold underline underline-offset-4 decoration-2")}>{d.getDate()}{key === localDate() && <span className="sr-only"> (hoy)</span>}</span>
                    {mood ? <span className="font-mono text-[10.5px] text-muted" aria-hidden title={`Ánimo: ${MOODS[mood - 1]}`}>☺{mood}</span> : null}
                  </span>
                  {evs.slice(0, 2).map((o) => (
                    <span key={o.key} aria-hidden className="truncate rounded-full px-1.5 text-[10.5px] leading-4 bg-surface-2 border-l-2" style={{ borderColor: o.event.color ?? "var(--z-accent)" }}>{o.event.title}</span>
                  ))}
                  {evs.length > 2 && <span aria-hidden className="text-[10.5px] text-faint">+{evs.length - 2} más</span>}
                  {n > 0 && <span aria-hidden className="mt-auto self-end text-[10.5px] text-fg/80">{n}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <aside className="w-96 shrink-0 border-l border-line overflow-auto p-3 space-y-4" aria-label="Detalle del día">
          <h2 className="text-[15px] font-semibold first-letter:uppercase">{format(new Date(`${day}T12:00`), "EEEE d 'de' LLLL", { locale: es })}</h2>
          <p className="flex items-center gap-1.5 text-[12.5px] text-muted"><Flame size={14} aria-hidden className={data.data?.streak ? "text-warn" : ""} />
            Racha: <span className="font-mono text-fg">{data.data?.streak ?? 0}</span> {data.data?.streak === 1 ? "día" : "días"} seguidos con diario</p>
          <Summary entries={data.data?.last30 ?? []} weekAgo={data.data?.weekAgo} />
          <DayDiary key={day} day={day} entry={data.data?.journal.get(day)} />
          <section aria-label="Eventos">
            <h3 className="text-[12px] font-semibold text-muted mb-1">Eventos</h3>
            {!(data.data?.events.get(day)?.length) ? <p className="text-[12px] text-faint">Sin eventos este día.</p> : (
              <ul className="space-y-1">
                {data.data.events.get(day)!.map((o) => (
                  <li key={o.key} className="rounded-md border border-line border-l-2 px-2 py-1.5 text-[12.5px]" style={{ borderLeftColor: o.event.color ?? "var(--z-accent)" }}>
                    <span className="flex items-start justify-between gap-1"><span className="font-medium">{o.event.title}</span>
                      {o.event.source === "local" && !o.event.read_only && (
                        <IconButton icon={Trash2} label={`Eliminar el evento ${o.event.title}`} className="shrink-0"
                          onClick={async () => { if (await confirmDialog(`¿Eliminar «${o.event.title}»?`, { confirmText: "Eliminar" })) await deleteEvent(app.db, o.event.id); }} />)}
                    </span>
                    <span className="flex items-center gap-1 text-[11px] text-faint"><Clock size={11} aria-hidden />
                      {o.event.all_day ? "Todo el día" : `${format(o.start, "HH:mm")}–${format(o.end, "HH:mm")}`}{o.event.location ? ` · ${o.event.location}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
            <NewEvent key={day} day={day} />
          </section>
          <section aria-label="Actividad">
            <h3 className="text-[12px] font-semibold text-muted mb-1">Actividad</h3>
            {!selected.length ? <Empty icon={CalendarDays} title="Sin actividad este día" /> : (
              <ul className="space-y-1">
                {selected.map((a) => {
                  const Icon = ICON[a.kind];
                  const title = a.title ?? data.data?.labels.get(a.ref) ?? "";
                  return (
                    <li key={`${a.ref}|${a.verb}`} className="z-fade">
                      <button type="button" disabled={a.verb === "deleted"} onClick={() => openRef(a.ref)}
                        className="w-full flex items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-2 disabled:hover:bg-transparent">
                        <Icon size={14} strokeWidth={1.75} className={cx("mt-0.5 shrink-0", a.verb === "completed" ? "text-ok" : "text-muted")} aria-hidden />
                        <span className="flex-1 min-w-0 text-[12.5px]">
                          {VERB[a.verb]} {NOUN[a.kind]} <span className="text-fg font-medium">{title}</span>
                          {a.count > 1 && <span className="text-faint"> ×{a.count}</span>}
                          <span className="block text-[11px] text-faint">{new Date(a.at).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}{WHO[a.actor] ? ` · ${WHO[a.actor]}` : ""}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

const COLORS = [["", "Sin color"], ["#7dd3fc", "Azul"], ["#f9a8d4", "Rosa"], ["#fcd34d", "Ámbar"], ["#86efac", "Verde"], ["#c4b5fd", "Violeta"]] as const;
const MOOD_COLOR = (m: number) => `color-mix(in srgb, var(--z-accent) ${20 + m * 16}%, transparent)`;

/** 30-day mood strip (an image with a text alternative), most felt emotions and the entry from a week before the selected day. */
function Summary({ entries, weekAgo }: { entries: JournalEntry[]; weekAgo?: JournalEntry }) {
  const series = moodSeries(entries, localDate(), 30), done = series.filter((x) => x.mood !== null);
  const avg = done.length ? done.reduce((a, x) => a + x.mood!, 0) / done.length : null;
  const top = topEmotions(entries), ago = weekAgo ? `${weekAgo.content} ${weekAgo.content_pm}`.trim() : "";
  return (
    <section aria-label="Resumen" className="space-y-2">
      <h3 className="text-[12px] font-semibold text-muted">Últimos 30 días</h3>
      <div role="img" className="flex items-end gap-px h-10"
        aria-label={avg === null ? "Ánimo de los últimos 30 días: sin registros" : `Ánimo de los últimos 30 días: media ${avg.toFixed(1)} de 5 en ${done.length} días registrados; ${series.map((x) => x.mood === null ? "" : `${x.date} ${x.mood.toFixed(1)}`).filter(Boolean).join(", ")}`}>
        {series.map((x) => <span key={x.date} aria-hidden title={x.mood === null ? `${x.date}: sin registro` : `${x.date}: ${x.mood.toFixed(1)}`} className="flex-1 rounded-sm"
          style={x.mood === null ? { height: 3, background: "var(--z-border)" } : { height: `${x.mood * 20}%`, background: MOOD_COLOR(x.mood) }} />)}
      </div>
      <p className="text-[12px] text-muted">{avg === null ? "Sin registros todavía." : <>Media <span className="font-mono text-fg">{avg.toFixed(1)}</span> / 5</>}</p>
      <h3 className="text-[12px] font-semibold text-muted">Lo más sentido</h3>
      <p className="text-[12.5px]">{top.length ? top.map((t) => `${t.emotion} ×${t.count}`).join(" · ") : <span className="text-faint">Aún sin emociones marcadas.</span>}</p>
      <h3 className="text-[12px] font-semibold text-muted">Hace una semana</h3>
      <p className="text-[12.5px] line-clamp-3">{weekAgo && hasEntry(weekAgo) ? <>{weekAgo.mood ? <span className="font-mono">{weekAgo.mood}/5 </span> : null}{ago || <span className="text-faint">Sin texto.</span>}</> : <span className="text-faint">Sin entrada ese día.</span>}</p>
    </section>
  );
}

/** Morning/afternoon tabs; each part has its own mood and text. Native radios/checkboxes: arrows, Space and Tab work. Texts are saved on blur and when the panel closes. */
function DayDiary({ day, entry }: { day: string; entry?: JournalEntry }) {
  const [part, setPart] = useState<Part>(new Date().getHours() >= 14 && day === localDate() ? "pm" : "am");
  const [text, setText] = useState({ am: entry?.content ?? "", pm: entry?.content_pm ?? "" });
  const saved = { am: entry?.content ?? "", pm: entry?.content_pm ?? "" };
  const latest = useRef({ text, saved });
  latest.current = { text, saved };
  const prev = useRef(saved);
  useEffect(() => { // the entry loads after the first render; each part is replaced only if the user has not edited it
    const cur = latest.current.text;
    setText({ am: cur.am === prev.current.am ? saved.am : cur.am, pm: cur.pm === prev.current.pm ? saved.pm : cur.pm });
    prev.current = saved;
  }, [saved.am, saved.pm]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { // leaving the day or the view must not lose what was typed
    for (const p of ["am", "pm"] as const) if (latest.current.text[p] !== latest.current.saved[p]) void saveJournal(app.db, day, latest.current.text[p], p);
  }, [day]);
  const mood = (part === "am" ? entry?.mood : entry?.mood_pm) ?? null, emotions = emotionsOf(entry);
  const flush = () => { if (text[part] !== saved[part]) void saveJournal(app.db, day, text[part], part); };
  return (
    <section aria-label="Diario" className="space-y-2">
      <div className="flex items-center justify-between"><h3 className="text-[12px] font-semibold text-muted">Diario</h3>
        <Segmented value={part} onChange={(v) => { flush(); setPart(v); }} options={[{ value: "am", label: "Mañana" }, { value: "pm", label: "Tarde" }]} /></div>
      <fieldset>
        <legend className="text-[12px] text-muted mb-1">¿Cómo te sientes {part === "am" ? "por la mañana" : "por la tarde"}?</legend>
        <div className="grid grid-cols-5 gap-1">
          {MOODS.map((label, i) => (
            <label key={label} className="group z-press cursor-pointer rounded-md border border-line-control px-1 py-1.5 text-center has-[:checked]:bg-accent has-[:checked]:text-accent-fg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent hover:border-faint">
              <input type="radio" name={`mood-${day}-${part}`} className="sr-only" checked={mood === i + 1} onChange={() => void saveMood(app.db, day, i + 1, part)} />
              <span className="block font-mono text-[13px]">{i + 1}<span aria-hidden className="hidden group-has-[:checked]:inline"> ✓</span></span>
              <span className="block text-[10px] leading-3">{label}</span>
            </label>
          ))}
        </div>
        {mood !== null && <button type="button" className="mt-1 text-[11px] text-muted underline" onClick={() => void saveMood(app.db, day, null, part)}>Quitar ánimo</button>}
      </fieldset>
      <fieldset>
        <legend className="text-[12px] text-muted mb-1">Emociones del día</legend>
        <div className="flex flex-wrap gap-1">
          {EMOTIONS.map((x) => (
            <label key={x} className="group z-press cursor-pointer rounded-full border border-line-control px-2.5 py-0.5 text-[12px] has-[:checked]:bg-accent has-[:checked]:text-accent-fg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent hover:border-faint">
              <input type="checkbox" className="sr-only" checked={emotions.includes(x)} onChange={(e) => void saveEmotions(app.db, day, e.target.checked ? [...emotions, x] : emotions.filter((y) => y !== x))} /><span aria-hidden className="hidden group-has-[:checked]:inline">✓ </span>{x}
            </label>
          ))}
        </div>
      </fieldset>
      <TextArea rows={5} aria-label={`Texto del diario, ${part === "am" ? "mañana" : "tarde"}`} placeholder="Qué tal ha ido…" value={text[part]}
        onChange={(e) => setText({ ...text, [part]: e.target.value })} onBlur={flush} />
    </section>
  );
}

function NewEvent({ day }: { day: string }) {
  const [open, setOpen] = useState(false), [title, setTitle] = useState(""), [allDay, setAllDay] = useState(true), [time, setTime] = useState("09:00"), [color, setColor] = useState("");
  if (!open) return <Button size="sm" icon={Plus} className="mt-2" onClick={() => setOpen(true)}>Nuevo evento</Button>;
  const add = async () => {
    try {
      await createEvent(app.db, dayEventInput(day, title.trim(), allDay ? null : time, color || null));
      setTitle(""); setOpen(false);
    } catch (e) { useUi.getState().toast(e instanceof Error ? e.message : "No se pudo crear el evento", "error"); }
  };
  return (
    <form className="mt-2 space-y-2 rounded-md border border-line p-2" onSubmit={(e) => { e.preventDefault(); void add(); }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <Input autoFocus aria-label="Título del evento" placeholder="Título" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="flex items-center gap-2 text-[12px]">
        <label className="flex items-center gap-1"><input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> Todo el día</label>
        <Input type="time" aria-label="Hora" disabled={allDay} value={time} onChange={(e) => setTime(e.target.value)} className="w-28" />
        <select aria-label="Color" value={color} onChange={(e) => setColor(e.target.value)} className="h-8 rounded-md border border-line-control bg-surface px-1 text-[12px]">
          {COLORS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
      </div>
      <div className="flex gap-2"><Button size="sm" variant="primary" type="submit" disabled={!title.trim()}>Añadir</Button><Button size="sm" onClick={() => setOpen(false)}>Cancelar</Button></div>
    </form>
  );
}
