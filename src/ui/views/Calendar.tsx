import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Upload, Download, AlertTriangle, Repeat, Lock, Calendar as CalIcon } from "lucide-react";
import { addDays as dfAddDays, addMonths, startOfWeek, startOfMonth, endOfMonth, format, isSameDay, isSameMonth } from "date-fns";
import { es } from "date-fns/locale";
import { app } from "../../app";
import { occurrencesBetween, findConflicts, createEvent, updateEvent, deleteEvent, getEvent, importIcs, exportIcs, KIND_LABEL, type CalEvent, type EventKind, type Occurrence } from "../../core/services/events";
import { listTasks } from "../../core/services/tasks";
import { listProjects } from "../../core/services/projects";
import { RECURRENCE_PRESETS } from "../../core/services/recurrence";
import { localDate } from "../../core/util";
import { useData } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Field, Header, IconButton, Input, Modal, Segmented, Select, TextArea, Toggle } from "../kit";
import { draggable } from "../dnd";

type Mode = "month" | "week" | "day" | "agenda";
const HOUR_PX = 44;
const KIND_COLOR: Record<EventKind, string> = { event: "var(--z-accent)", study: "#8fae8b", work: "#b59a6b", deadline: "var(--z-danger)" };
const fmtT = (d: Date) => d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });

function range(mode: Mode, cursor: Date): [Date, Date] {
  if (mode === "month") return [startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }), dfAddDays(startOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }), 7)];
  if (mode === "week") { const s = startOfWeek(cursor, { weekStartsOn: 1 }); return [s, dfAddDays(s, 7)]; }
  if (mode === "day") { const s = new Date(cursor); s.setHours(0, 0, 0, 0); return [s, dfAddDays(s, 1)]; }
  const s = new Date(cursor); s.setHours(0, 0, 0, 0); return [s, dfAddDays(s, 30)];
}

export default function Calendar() {
  const { route, go, toast } = useUi();
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("zinc.cal.mode") as Mode) || "week");
  const [cursor, setCursor] = useState(new Date());
  const [editing, setEditing] = useState<Partial<CalEvent> | null>(null);
  const [from, to] = range(mode, cursor);
  const data = useData(async () => {
    const occ = await occurrencesBetween(app.db, from, to);
    const tasks = (await listTasks(app.db, { view: "open", limit: 2000 })).filter((t) => t.due_date && t.due_date.slice(0, 10) >= localDate(from) && t.due_date.slice(0, 10) < localDate(to));
    return { occ, tasks, conflicts: new Set(findConflicts(occ).flat().map((o) => o.key)) };
  }, ["events", "tasks"], [mode, from.getTime()]);
  useEffect(() => { try { localStorage.setItem("zinc.cal.mode", mode); } catch { /* ignore */ } }, [mode]);
  useEffect(() => {
    if (route.arg === "new") setEditing(defaultEvent(new Date()));
    else if (route.id) getEvent(app.db, route.id).then((e) => { if (e) { setEditing(e); setCursor(new Date(e.start_at.length === 10 ? `${e.start_at}T00:00` : e.start_at)); } }, reportError);
  }, [route.id, route.arg]);

  const step = (n: number) => setCursor((c) => (mode === "month" ? addMonths(c, n) : dfAddDays(c, n * (mode === "week" ? 7 : mode === "day" ? 1 : 30))));
  const title = mode === "month" ? format(cursor, "LLLL yyyy", { locale: es }) : mode === "day" ? format(cursor, "EEEE d 'de' LLLL", { locale: es }) : `${format(from, "d MMM", { locale: es })} – ${format(dfAddDays(to, -1), "d MMM yyyy", { locale: es })}`;

  const move = async (o: Occurrence, zone: string) => {
    if (o.event.read_only) { toast("Evento de solo lectura (calendario externo)", "error"); return; }
    const dur = o.end.getTime() - o.start.getTime();
    let start: Date;
    if (zone.startsWith("slot:")) start = new Date(zone.slice(5));
    else if (zone.startsWith("day:")) { start = new Date(`${zone.slice(4)}T00:00`); if (!o.event.all_day) start.setHours(o.start.getHours(), o.start.getMinutes()); }
    else return;
    const delta = start.getTime() - o.start.getTime();
    if (!delta) return;
    if (o.event.recurrence && !(await confirmDialog("Este evento se repite. ¿Mover toda la serie?", { confirmText: "Mover la serie", danger: false }))) return;
    try {
      if (o.event.all_day) {
        const s = new Date(`${o.event.start_at}T00:00`).getTime() + delta, e = new Date(`${o.event.end_at}T00:00`).getTime() + delta;
        await updateEvent(app.db, o.event.id, { start_at: localDate(new Date(s)), end_at: localDate(new Date(e)) });
      } else {
        const s = new Date(new Date(o.event.start_at).getTime() + delta);
        await updateEvent(app.db, o.event.id, { start_at: s.toISOString(), end_at: new Date(s.getTime() + dur).toISOString() });
      }
    } catch (e) { reportError(e); }
  };

  const importFile = async () => {
    try {
      const [p] = await app.platform.pickFiles(false, ["ics"]);
      if (!p) return;
      const r = await importIcs(app.db, await app.platform.readPickedText(p), "ics");
      toast(`Calendario importado: ${r.added} nuevos, ${r.updated} actualizados`, "success");
    } catch (e) { reportError(e); }
  };
  const exportFile = async () => {
    try {
      const path = await app.platform.pickSave("zinc-calendario.ics", "ics");
      if (!path) return;
      const events = await app.db.query<CalEvent>("SELECT * FROM events");
      await app.platform.writeText(path, exportIcs(events));
      toast(`Exportados ${events.length} eventos`, "success");
    } catch (e) { reportError(e); }
  };

  const occ = data.data?.occ ?? [];
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title={<span className="capitalize">{title}</span>}>
        <IconButton icon={ChevronLeft} label="Anterior" onClick={() => step(-1)} />
        <Button size="sm" onClick={() => setCursor(new Date())}>Hoy</Button>
        <IconButton icon={ChevronRight} label="Siguiente" onClick={() => step(1)} />
        <Segmented value={mode} onChange={setMode} options={[{ value: "day", label: "Día" }, { value: "week", label: "Semana" }, { value: "month", label: "Mes" }, { value: "agenda", label: "Agenda" }]} />
        <IconButton icon={Upload} label="Importar archivo .ics" onClick={() => void importFile()} />
        <IconButton icon={Download} label="Exportar a .ics" onClick={() => void exportFile()} />
        <Button variant="primary" icon={Plus} onClick={() => setEditing(defaultEvent(cursor))}>Evento</Button>
      </Header>
      {!!data.data?.conflicts.size && <div className="flex items-center gap-2 px-4 py-1.5 text-xs text-warn border-b border-line"><AlertTriangle size={13} aria-hidden />Hay {data.data.conflicts.size} eventos que se solapan en este periodo.</div>}
      <div className="flex-1 min-h-0 overflow-auto">
        {mode === "month" && <MonthGrid cursor={cursor} from={from} occ={occ} tasks={data.data?.tasks ?? []} conflicts={data.data?.conflicts} onOpen={setEditing} onMove={move} onNew={(d) => setEditing(defaultEvent(d, true))} />}
        {(mode === "week" || mode === "day") && <TimeGrid days={mode === "week" ? 7 : 1} from={from} occ={occ} conflicts={data.data?.conflicts} onOpen={setEditing} onMove={move} onNew={(d) => setEditing(defaultEvent(d))} />}
        {mode === "agenda" && <Agenda occ={occ} tasks={data.data?.tasks ?? []} onOpen={setEditing} />}
      </div>
      {editing && <EventModal ev={editing} onClose={() => { setEditing(null); if (route.id || route.arg) go({ view: "calendar" }); }} />}
    </div>
  );
}

function defaultEvent(d: Date, allDay = false): Partial<CalEvent> {
  const s = new Date(d);
  if (allDay) return { title: "", start_at: localDate(s), end_at: localDate(dfAddDays(s, 1)), all_day: 1, kind: "event" };
  if (s.getHours() === 0 && s.getMinutes() === 0) s.setHours(new Date().getHours() + 1, 0, 0, 0);
  return { title: "", start_at: s.toISOString(), end_at: new Date(s.getTime() + 3600_000).toISOString(), all_day: 0, kind: "event" };
}

function Chip({ o, conflict, onOpen, onMove, compact }: { o: Occurrence; conflict?: boolean; onOpen: (e: CalEvent) => void; onMove: (o: Occurrence, zone: string) => void; compact?: boolean }) {
  return (
    <div {...draggable({ type: "event", id: o.key }, o.event.title, (z) => void onMove(o, z))} onClick={(e) => { e.stopPropagation(); onOpen(o.event); }}
      title={`${o.event.title}${o.event.location ? ` · ${o.event.location}` : ""}`}
      className={cx("truncate rounded-[3px] px-1.5 text-[11px] leading-[18px] cursor-default border-l-2 bg-surface-2 hover:brightness-110", conflict && "outline outline-1 outline-warn")}
      style={{ borderLeftColor: o.event.color ?? KIND_COLOR[o.event.kind] }}>
      {!o.event.all_day && !compact && <span className="text-muted mr-1">{fmtT(o.start)}</span>}
      {o.event.read_only ? <Lock size={9} className="inline mr-0.5 text-faint" aria-label="Solo lectura" /> : null}
      {o.event.recurrence ? <Repeat size={9} className="inline mr-0.5 text-faint" aria-label="Recurrente" /> : null}
      {o.event.title}
    </div>
  );
}

function MonthGrid({ cursor, from, occ, tasks, conflicts, onOpen, onMove, onNew }: { cursor: Date; from: Date; occ: Occurrence[]; tasks: { id: string; title: string; due_date: string | null }[]; conflicts?: Set<string>; onOpen: (e: CalEvent) => void; onMove: (o: Occurrence, z: string) => void; onNew: (d: Date) => void }) {
  const days = Array.from({ length: 42 }, (_, i) => dfAddDays(from, i));
  const rows = days.at(35)! && isSameMonth(days[35]!, cursor) ? 6 : 5;
  return (
    <div className="h-full flex flex-col">
      <div className="grid grid-cols-7 border-b border-line text-[11px] text-faint">{["lun", "mar", "mié", "jue", "vie", "sáb", "dom"].map((d) => <div key={d} className="px-2 py-1">{d}</div>)}</div>
      <div className="flex-1 grid grid-cols-7" style={{ gridTemplateRows: `repeat(${rows}, minmax(90px, 1fr))` }}>
        {days.slice(0, rows * 7).map((d) => {
          const key = localDate(d);
          const dayOcc = occ.filter((o) => o.start < dfAddDays(d, 1) && o.end > d && !(o.event.all_day && localDate(o.end) === key));
          const dayTasks = tasks.filter((t) => t.due_date?.slice(0, 10) === key);
          return (
            <div key={key} data-drop={`day:${key}`} onDoubleClick={() => onNew(d)} className={cx("border-r border-b border-line p-1 min-w-0 overflow-hidden", !isSameMonth(d, cursor) && "bg-sidebar/60")}>
              <div className={cx("text-[11px] mb-0.5 w-5 h-5 grid place-items-center rounded-full", isSameDay(d, new Date()) ? "bg-accent text-accent-fg" : "text-muted")}>{d.getDate()}</div>
              <div className="space-y-0.5">
                {dayOcc.slice(0, 4).map((o) => <Chip key={o.key} o={o} conflict={conflicts?.has(o.key)} onOpen={onOpen} onMove={onMove} />)}
                {dayOcc.length > 4 && <div className="text-[10px] text-faint px-1">+{dayOcc.length - 4} más</div>}
                {dayTasks.slice(0, 2).map((t) => <button key={t.id} type="button" onClick={() => openRef(`task:${t.id}`)} className="block w-full truncate text-left text-[11px] text-muted hover:text-fg px-1">☐ {t.title}</button>)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeGrid({ days, from, occ, conflicts, onOpen, onMove, onNew }: { days: number; from: Date; occ: Occurrence[]; conflicts?: Set<string>; onOpen: (e: CalEvent) => void; onMove: (o: Occurrence, z: string) => void; onNew: (d: Date) => void }) {
  const cols = Array.from({ length: days }, (_, i) => dfAddDays(from, i));
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t); }, []);
  useEffect(() => { document.getElementById("z-cal-scroll")?.scrollTo({ top: HOUR_PX * 7 }); }, []);
  return (
    <div className="flex flex-col h-full">
      <div className="flex border-b border-line pl-12">
        {cols.map((d) => {
          const allDay = occ.filter((o) => o.event.all_day && o.start < dfAddDays(d, 1) && o.end > d);
          return (
            <div key={d.getTime()} data-drop={`day:${localDate(d)}`} className="flex-1 min-w-0 border-l border-line px-1 py-1">
              <div className={cx("text-xs", isSameDay(d, now) ? "text-accent font-semibold" : "text-muted")}>{format(d, "EEE d", { locale: es })}</div>
              <div className="space-y-0.5">{allDay.map((o) => <Chip key={o.key} o={o} onOpen={onOpen} onMove={onMove} />)}</div>
            </div>
          );
        })}
      </div>
      <div id="z-cal-scroll" className="flex-1 overflow-auto">
        <div className="flex relative" style={{ height: HOUR_PX * 24 }}>
          <div className="w-12 shrink-0">{Array.from({ length: 24 }, (_, h) => <div key={h} style={{ height: HOUR_PX }} className="text-[10px] text-faint text-right pr-1.5 -mt-1.5">{h ? `${h}:00` : ""}</div>)}</div>
          {cols.map((d) => {
            const timed = occ.filter((o) => !o.event.all_day && o.start < dfAddDays(d, 1) && o.end > d);
            return (
              <div key={d.getTime()} className="flex-1 min-w-0 border-l border-line relative">
                {Array.from({ length: 48 }, (_, i) => {
                  const s = new Date(d); s.setHours(Math.floor(i / 2), (i % 2) * 30, 0, 0);
                  return <div key={i} data-drop={`slot:${s.toISOString()}`} onDoubleClick={() => onNew(s)} style={{ height: HOUR_PX / 2 }} className={cx(i % 2 === 0 && "border-t border-line/60")} />;
                })}
                {timed.map((o) => {
                  const dayStart = new Date(d); dayStart.setHours(0, 0, 0, 0);
                  const top = Math.max(0, (o.start.getTime() - dayStart.getTime()) / 3600_000) * HOUR_PX;
                  const bottom = Math.min(24, (o.end.getTime() - dayStart.getTime()) / 3600_000) * HOUR_PX;
                  return (
                    <div key={o.key} className="absolute left-0.5 right-1" style={{ top, height: Math.max(18, bottom - top) }}>
                      <div {...draggable({ type: "event", id: o.key }, o.event.title, (z) => void onMove(o, z))} onClick={() => onOpen(o.event)}
                        className={cx("h-full overflow-hidden rounded-[3px] px-1.5 py-0.5 text-[11px] bg-surface-2 border-l-2 cursor-default hover:brightness-110", conflicts?.has(o.key) && "outline outline-1 outline-warn")}
                        style={{ borderLeftColor: o.event.color ?? KIND_COLOR[o.event.kind] }}>
                        <div className="font-medium truncate">{o.event.title}</div>
                        <div className="text-muted">{fmtT(o.start)}–{fmtT(o.end)}{o.event.location ? ` · ${o.event.location}` : ""}</div>
                      </div>
                    </div>
                  );
                })}
                {isSameDay(d, now) && <div className="absolute left-0 right-0 border-t border-danger pointer-events-none" style={{ top: (now.getHours() + now.getMinutes() / 60) * HOUR_PX }} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Agenda({ occ, tasks, onOpen }: { occ: Occurrence[]; tasks: { id: string; title: string; due_date: string | null }[]; onOpen: (e: CalEvent) => void }) {
  const byDay = useMemo(() => {
    const m = new Map<string, { occ: Occurrence[]; tasks: typeof tasks }>();
    for (const o of occ) { const k = localDate(o.start); (m.get(k) ?? m.set(k, { occ: [], tasks: [] }).get(k)!).occ.push(o); }
    for (const t of tasks) { const k = t.due_date!.slice(0, 10); (m.get(k) ?? m.set(k, { occ: [], tasks: [] }).get(k)!).tasks.push(t); }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [occ, tasks]);
  if (!byDay.length) return <div className="p-10 text-center text-muted text-xs"><CalIcon size={22} className="mx-auto mb-2 text-faint" aria-hidden />Sin eventos ni tareas en los próximos 30 días.</div>;
  return (
    <div className="max-w-3xl mx-auto p-4 space-y-4">
      {byDay.map(([day, v]) => (
        <section key={day}>
          <h3 className="text-xs text-muted capitalize mb-1">{format(new Date(`${day}T00:00`), "EEEE d 'de' LLLL", { locale: es })}</h3>
          {v.occ.map((o) => (
            <button key={o.key} type="button" onClick={() => onOpen(o.event)} className="flex w-full items-center gap-3 py-1 text-left hover:bg-surface rounded-z px-2">
              <span className="w-24 text-xs text-muted">{o.event.all_day ? "Todo el día" : `${fmtT(o.start)}–${fmtT(o.end)}`}</span>
              <span className="w-1 self-stretch rounded" style={{ background: o.event.color ?? KIND_COLOR[o.event.kind] }} />
              <span className="truncate">{o.event.title}</span>
              {o.event.kind !== "event" && <Badge>{KIND_LABEL[o.event.kind]}</Badge>}
            </button>
          ))}
          {v.tasks.map((t) => <button key={t.id} type="button" onClick={() => openRef(`task:${t.id}`)} className="flex w-full items-center gap-3 py-1 text-left hover:bg-surface rounded-z px-2 text-muted"><span className="w-24 text-xs">Tarea</span><span className="truncate">{t.title}</span></button>)}
        </section>
      ))}
    </div>
  );
}

const toLocalInput = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

function EventModal({ ev, onClose }: { ev: Partial<CalEvent>; onClose: () => void }) {
  const toast = useUi((s) => s.toast);
  const [e, setE] = useState<Partial<CalEvent>>(ev);
  const projects = useData(() => listProjects(app.db), ["projects"]);
  const ro = !!ev.read_only;
  const set = (p: Partial<CalEvent>) => setE((x) => ({ ...x, ...p }));
  const save = async () => {
    try {
      const input = { title: e.title ?? "", description: e.description ?? "", start_at: e.start_at!, end_at: e.end_at!, all_day: e.all_day ?? 0, location: e.location || null, recurrence: e.recurrence || null, reminder_min: e.reminder_min ?? null, kind: e.kind ?? "event", project_id: e.project_id || null, color: e.color || null };
      if (ev.id) await updateEvent(app.db, ev.id, input); else await createEvent(app.db, input);
      onClose();
    } catch (err) { reportError(err); }
  };
  const remove = async () => {
    if (!ev.id || !(await confirmDialog(`¿Eliminar «${ev.title}»${ev.recurrence ? " y todas sus repeticiones" : ""}?`, { confirmText: "Eliminar" }))) return;
    try { await deleteEvent(app.db, ev.id); toast("Evento eliminado", "success"); onClose(); } catch (err) { reportError(err); }
  };
  const toggleAllDay = (on: boolean) => {
    const s = new Date(e.start_at!.length === 10 ? `${e.start_at}T09:00` : e.start_at!);
    if (on) set({ all_day: 1, start_at: localDate(s), end_at: localDate(dfAddDays(s, 1)) });
    else { s.setHours(9, 0, 0, 0); set({ all_day: 0, start_at: s.toISOString(), end_at: new Date(s.getTime() + 3600_000).toISOString() }); }
  };
  return (
    <Modal open title={ev.id ? (ro ? "Evento (solo lectura)" : "Editar evento") : "Nuevo evento"} onClose={onClose} footer={<>
      {ev.id && !ro && <Button variant="danger" className="mr-auto" onClick={() => void remove()}>Eliminar</Button>}
      <Button onClick={onClose}>{ro ? "Cerrar" : "Cancelar"}</Button>
      {!ro && <Button variant="primary" disabled={!e.title?.trim()} onClick={() => void save()}>Guardar</Button>}
    </>}>
      <fieldset disabled={ro} className="space-y-3">
        {ro && <p className="text-xs text-muted flex items-center gap-1"><Lock size={12} aria-hidden />Procede de un calendario externo ({ev.source}). Zinc no lo modifica.</p>}
        <Input autoFocus placeholder="Título" value={e.title ?? ""} onChange={(x) => set({ title: x.target.value })} onKeyDown={(x) => { if (x.key === "Enter" && e.title?.trim()) void save(); }} />
        <Toggle checked={!!e.all_day} onChange={toggleAllDay} label="Todo el día" />
        <div className="grid grid-cols-2 gap-2">
          {e.all_day ? (<>
            <Field label="Desde"><Input type="date" value={e.start_at} onChange={(x) => set({ start_at: x.target.value })} /></Field>
            <Field label="Hasta (incluido)"><Input type="date" value={localDate(dfAddDays(new Date(`${e.end_at}T00:00`), -1))} onChange={(x) => set({ end_at: localDate(dfAddDays(new Date(`${x.target.value}T00:00`), 1)) })} /></Field>
          </>) : (<>
            <Field label="Inicio"><Input type="datetime-local" value={toLocalInput(e.start_at!)} onChange={(x) => { const s = new Date(x.target.value); const dur = new Date(e.end_at!).getTime() - new Date(e.start_at!).getTime(); set({ start_at: s.toISOString(), end_at: new Date(s.getTime() + Math.max(dur, 0)).toISOString() }); }} /></Field>
            <Field label="Fin"><Input type="datetime-local" value={toLocalInput(e.end_at!)} onChange={(x) => set({ end_at: new Date(x.target.value).toISOString() })} /></Field>
          </>)}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Tipo"><Select value={e.kind ?? "event"} onChange={(x) => set({ kind: x.target.value as EventKind })}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Repetición"><Select value={e.recurrence ?? ""} onChange={(x) => set({ recurrence: x.target.value || null })}>
            <option value="">No se repite</option>{RECURRENCE_PRESETS.map((r) => <option key={r.rule} value={r.rule}>{r.label}</option>)}
            {e.recurrence && !RECURRENCE_PRESETS.some((r) => r.rule === e.recurrence) && <option value={e.recurrence}>Personalizada</option>}
          </Select></Field>
          <Field label="Lugar"><Input value={e.location ?? ""} onChange={(x) => set({ location: x.target.value })} /></Field>
          <Field label="Aviso"><Select value={e.reminder_min ?? ""} onChange={(x) => set({ reminder_min: x.target.value === "" ? null : Number(x.target.value) })}>
            <option value="">Sin aviso</option><option value="0">A la hora</option><option value="10">10 min antes</option><option value="30">30 min antes</option><option value="60">1 hora antes</option><option value="1440">1 día antes</option>
          </Select></Field>
        </div>
        <Field label="Proyecto"><Select value={e.project_id ?? ""} onChange={(x) => set({ project_id: x.target.value || null })}><option value="">Sin proyecto</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="Descripción"><TextArea rows={3} value={e.description ?? ""} onChange={(x) => set({ description: x.target.value })} /></Field>
      </fieldset>
    </Modal>
  );
}
