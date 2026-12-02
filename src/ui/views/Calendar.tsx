// Activity calendar: what you (or the AI) did each day. A history, not an agenda.
import { useState } from "react";
import { ChevronLeft, ChevronRight, NotebookPen, SquareCheck, FolderKanban, Target, CalendarDays, type LucideIcon } from "lucide-react";
import { addDays, addMonths, endOfMonth, format, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { es } from "date-fns/locale";
import { app } from "../../app";
import { activityBetween, countByDay, type Activity, type ActivityVerb } from "../../core/services/activity";
import { localDate } from "../../core/util";
import { refLabels } from "../refs";
import { useData } from "../hooks";
import { openRef } from "../store";
import { Button, cx, Empty, Header, IconButton } from "../kit";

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
    return { items, labels, counts: countByDay(items) };
  }, ["documents", "tasks", "projects", "goals"], [from.getTime()]);
  const max = Math.max(1, ...(data.data?.counts.values() ?? []));
  const days = Array.from({ length: Math.round((to.getTime() - from.getTime()) / 86400000) }, (_, i) => addDays(from, i));
  const selected = data.data?.items.filter((a) => a.day === day) ?? [];

  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Actividad" sub="Lo que se ha hecho cada día en Zinc: notas, tareas, proyectos y objetivos creados, editados o completados.">
        <IconButton icon={ChevronLeft} label="Mes anterior" onClick={() => setCursor(addMonths(cursor, -1))} />
        <span className="w-36 text-center text-[13px] capitalize">{format(cursor, "LLLL yyyy", { locale: es })}</span>
        <IconButton icon={ChevronRight} label="Mes siguiente" onClick={() => setCursor(addMonths(cursor, 1))} />
        <Button size="sm" onClick={() => { setCursor(new Date()); setDay(localDate()); }}>Hoy</Button>
      </Header>
      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 p-4 overflow-auto">
          <div className="grid grid-cols-7 gap-1.5 max-w-3xl">
            {["lun", "mar", "mié", "jue", "vie", "sáb", "dom"].map((d) => <div key={d} className="text-[11px] text-faint text-center pb-1">{d}</div>)}
            {days.map((d) => {
              const key = localDate(d), n = data.data?.counts.get(key) ?? 0;
              return (
                <button key={key} type="button" onClick={() => setDay(key)} aria-pressed={key === day} aria-label={`${format(d, "d 'de' LLLL", { locale: es })}: ${n} acciones`}
                  className={cx("z-press relative aspect-square rounded-md border text-left p-1.5 text-[12px]",
                    key === day ? "border-accent" : "border-line hover:border-faint", !isSameMonth(d, cursor) && "opacity-40")}
                  style={n ? { background: `color-mix(in srgb, var(--z-accent) ${Math.round(12 + (n / max) * 48)}%, transparent)` } : undefined}>
                  <span className={cx(key === localDate() && "text-accent font-semibold")}>{d.getDate()}</span>
                  {n > 0 && <span className="absolute bottom-1 right-1.5 text-[10.5px] text-fg/80">{n}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <aside className="w-80 shrink-0 border-l border-line overflow-auto p-3">
          <h2 className="text-[13px] font-semibold capitalize mb-2">{format(new Date(`${day}T12:00`), "EEEE d 'de' LLLL", { locale: es })}</h2>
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
        </aside>
      </div>
    </div>
  );
}
