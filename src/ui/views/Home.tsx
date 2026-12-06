import { useEffect, useState, type ReactNode } from "react";
import { LayoutGrid, Eye, EyeOff, Maximize2, Minimize2, GripVertical, Check, Square, AlertTriangle, CalendarDays, SquareCheck, Sparkles, FolderKanban, Target, FileText, Inbox, Share2, Clock, Gauge, CloudSun, Music, SkipBack, SkipForward, Play, Pause, type LucideIcon } from "lucide-react";
import { app } from "../../app";
import { loadLayout, saveLayout, normalizeLayout, type WidgetSlot } from "../../core/services/dashboards";
import { listTasks, updateTask } from "../../core/services/tasks";
import { occurrencesBetween, findConflicts } from "../../core/services/events";
import { projectsNeedingAttention } from "../../core/services/projects";
import { listGoals, goalProgress, milestones } from "../../core/services/goals";
import { listInbox } from "../../core/services/personal";
import { pendingSuggestions } from "../../core/services/relations";
import { PROVIDER_NAME, type ProviderId } from "../../ai/types";
import { getSetting } from "../../core/services/settings";
import { loadWeather, weatherText } from "../../core/weather";
import { useData } from "../hooks";
import { limitWindows, useAiLimits, usedNow, type Win } from "../aiLimits";
import { openRef, reportError, useUi } from "../store";
import { Button, cx, IconButton, Markdown, fmtDate, relTime } from "../kit";
import { draggable } from "../dnd";

interface WidgetDef { id: string; title: string; size: 1 | 2; visible?: boolean; render: () => ReactNode }

const WIDGET_ICON: Record<string, LucideIcon> = { agenda: CalendarDays, today: SquareCheck, overdue: AlertTriangle, summary: Sparkles, attention: FolderKanban, goals: Target, recent: FileText, inbox: Inbox, suggestions: Share2, pending: Clock, tokens: Gauge, weather: CloudSun, music: Music };

const WIDGETS: WidgetDef[] = [
  { id: "agenda", title: "Agenda de hoy", size: 1, render: () => <Agenda /> },
  { id: "today", title: "Tareas para hoy", size: 1, render: () => <TodayTasks /> },
  { id: "overdue", title: "Vencidas", size: 1, render: () => <Overdue /> },
  { id: "summary", title: "Último resumen", size: 2, render: () => <LastSummary /> },
  { id: "attention", title: "Proyectos que requieren atención", size: 1, render: () => <Attention /> },
  { id: "goals", title: "Objetivos", size: 1, render: () => <GoalsW /> },
  { id: "recent", title: "Documentos recientes", size: 1, render: () => <Recent /> },
  { id: "inbox", title: "Bandeja de entrada", size: 1, render: () => <InboxW /> },
  { id: "suggestions", title: "Conexiones sugeridas", size: 1, render: () => <SuggestionsW /> },
  { id: "pending", title: "Te toca a ti", size: 1, render: () => <PendingW /> },
  { id: "weather", title: "Tiempo", size: 1, render: () => <WeatherW /> },
  { id: "music", title: "Música", size: 1, render: () => <MusicW /> },
  { id: "tokens", title: "Uso de IA", size: 1, render: () => <><LimitsW /><TokensW /></> },
];

export default function Home() {
  const [layout, setLayout] = useState<WidgetSlot[] | null>(null);
  const [edit, setEdit] = useState(false);
  useEffect(() => { loadLayout(app.db).then((l) => setLayout(normalizeLayout(l, WIDGETS)), reportError); }, []);
  const update = (l: WidgetSlot[]) => { setLayout(l); void saveLayout(app.db, l).catch(reportError); };
  const move = (from: string, to: string) => {
    if (!layout || from === to) return;
    const l = layout.filter((w) => w.id !== from);
    const i = l.findIndex((w) => w.id === to);
    l.splice(i, 0, layout.find((w) => w.id === from)!);
    update(l);
  };
  const greeting = (() => { const h = new Date().getHours(); return h < 13 ? "Buenos días" : h < 20 ? "Buenas tardes" : "Buenas noches"; })();
  if (!layout) return null;
  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-6xl mx-auto p-5">
        <div className="flex items-end mb-4">
          <div>
            <h1 className="text-[clamp(22px,3vw,30px)] leading-tight font-light tracking-tight">{greeting}<span className="text-muted capitalize">{" · "}{new Date().toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" })}</span></h1>
          </div>
          <Button size="sm" variant={edit ? "primary" : "ghost"} icon={edit ? Check : LayoutGrid} className="ml-auto" onClick={() => setEdit(!edit)}>{edit ? "Listo" : "Personalizar"}</Button>
        </div>
        <div className="grid grid-cols-2 xl:grid-cols-3 gap-3">
          {layout.filter((w) => edit || w.visible).map((w, n) => {
            const def = WIDGETS.find((d) => d.id === w.id)!, WIcon = WIDGET_ICON[w.id];
            return (
              <section key={w.id} style={{ "--i": Math.min(n, 8) } as React.CSSProperties} data-drop={edit ? `w:${w.id}` : undefined}
                className={cx("z-card z-enter min-h-[140px] flex flex-col", w.size === 2 && "col-span-2", edit && !w.visible && "opacity-50")}>
                <header className="flex items-center gap-2 h-11 px-3 border-b border-line" {...(edit ? draggable({ type: "widget", id: w.id }, def.title, (z) => z.startsWith("w:") && move(w.id, z.slice(2))) : {})}>
                  {edit && <GripVertical size={13} className="text-faint cursor-grab" aria-hidden />}
                  {WIcon && <span className="z-circle" aria-hidden><WIcon size={13} strokeWidth={1.75} /></span>}
                  <h2 className="text-xs font-semibold text-muted">{def.title}</h2>
                  {edit && (
                    <span className="ml-auto flex">
                      <IconButton icon={w.size === 2 ? Minimize2 : Maximize2} label={w.size === 2 ? "Estrechar" : "Ensanchar"} className="h-6 w-6" onClick={() => update(layout.map((x) => (x.id === w.id ? { ...x, size: x.size === 2 ? 1 : 2 } : x)))} />
                      <IconButton icon={w.visible ? EyeOff : Eye} label={w.visible ? "Ocultar" : "Mostrar"} className="h-6 w-6" onClick={() => update(layout.map((x) => (x.id === w.id ? { ...x, visible: !x.visible } : x)))} />
                    </span>
                  )}
                </header>
                <div className="flex-1 p-3 overflow-auto max-h-80">{def.render()}</div>
              </section>
            );
          })}
        </div>
        {edit && <p className="text-[11px] text-faint mt-3">Arrastra un widget por su cabecera sobre otro para reordenarlos.</p>}
      </div>
    </div>
  );
}

const Line = ({ children, onClick, right }: { children: ReactNode; onClick?: () => void; right?: ReactNode }) => (
  <div className="flex items-center gap-2 py-1 text-[13px]"><button type="button" onClick={onClick} className="flex-1 min-w-0 truncate text-left hover:text-accent">{children}</button>{right && <span className="z-num text-[11px] text-faint shrink-0">{right}</span>}</div>
);
const None = ({ children }: { children: ReactNode }) => <p className="text-xs text-faint">{children}</p>;

function WeatherW() {
  const go = useUi((s) => s.go);
  const w = useData(async () => {
    const city = await getSetting(app.db, "weather.city", "");
    if (!city) return null;
    try { return await loadWeather(app.platform.weatherGet, city); } catch (e) { return String(e); }
  }, ["settings"]);
  if (typeof w.data === "string") return <None>No se pudo obtener el tiempo: {w.data}</None>;
  if (!w.data) return w.loading ? <None>Cargando…</None> : <None>Elige tu ciudad en <button type="button" className="text-accent hover:underline" onClick={() => go({ view: "settings" })}>Configuración → General</button>.</None>;
  const { current: c, daily: d } = w.data, day = (t: string) => new Date(`${t}T12:00`).toLocaleDateString("es-ES", { weekday: "short" });
  return (<>
    <p className="text-[13px]"><span className="text-2xl font-light z-num">{Math.round(c.temperature_2m)}°</span> {weatherText(c.weather_code)} · {w.data.name}{w.data.region ? `, ${w.data.region}` : ""} · viento {Math.round(c.wind_speed_10m)} km/h</p>
    {d.time.slice(1).map((t, k) => { const i = k + 1; return <Line key={t} right={`${Math.round(d.temperature_2m_min[i] ?? 0)}° / ${Math.round(d.temperature_2m_max[i] ?? 0)}° · ${d.precipitation_probability_max[i] ?? 0} %`}>{day(t)} · {weatherText(d.weather_code[i] ?? 0)}</Line>; })}
  </>);
}

function MusicW() {
  const go = useUi((s) => s.go);
  const m = useData(() => app.platform.musicState(), [], []);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) m.reload(); }, 3000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const send = (c: "playpause" | "next" | "previous") => void app.platform.musicCommand(c).catch(reportError);
  const t = m.data?.track;
  if (m.data?.problem) return <None>{m.data.problem}.</None>;
  if (!m.data?.connected || !t) return <None>Spotify no está conectado. Instala la extensión en <button type="button" className="text-accent hover:underline" onClick={() => go({ view: "settings" })}>Configuración</button> y abre Spotify.</None>;
  return (<>
    <p className="text-[13px] truncate">{t.title || "Sin pista"}</p>
    <p className="text-[11px] text-faint truncate mb-1">{t.artist}</p>
    <div className="flex gap-1">
      <IconButton icon={SkipBack} label="Anterior" onClick={() => send("previous")} />
      <IconButton icon={t.playing ? Pause : Play} label={t.playing ? "Pausar" : "Reproducir"} onClick={() => send("playpause")} />
      <IconButton icon={SkipForward} label="Siguiente" onClick={() => send("next")} />
    </div>
  </>);
}

function Agenda() {
  const d = useData(async () => {
    const s = new Date(); s.setHours(0, 0, 0, 0); const e = new Date(s); e.setDate(e.getDate() + 1);
    const occ = await occurrencesBetween(app.db, s, e);
    return { occ, conflicts: findConflicts(occ).length };
  }, ["events"]);
  if (!d.data?.occ.length) return <None>Sin eventos hoy.</None>;
  return (<>
    {d.data.conflicts > 0 && <p className="text-[11px] text-warn flex items-center gap-1 mb-1"><AlertTriangle size={11} aria-hidden />{d.data.conflicts} solapamiento(s)</p>}
    {d.data.occ.map((o) => <Line key={o.key} onClick={() => openRef(`event:${o.event.id}`)} right={o.event.all_day ? "Todo el día" : o.start.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}>{o.event.title}</Line>)}
  </>);
}

function TodayTasks() {
  const t = useData(() => listTasks(app.db, { view: "today", limit: 15 }), ["tasks"]);
  if (!t.data?.length) return <None>Nada pendiente para hoy.</None>;
  return <>{t.data.map((x) => (
    <div key={x.id} className="flex items-center gap-1.5 py-0.5 text-[13px]">
      <IconButton icon={Square} label="Completar" className="h-6 w-6" onClick={() => void updateTask(app.db, x.id, { status: "done" }).catch(reportError)} />
      <button type="button" onClick={() => openRef(`task:${x.id}`)} className="flex-1 min-w-0 truncate text-left hover:text-accent">{x.title}</button>
    </div>
  ))}</>;
}

function Overdue() {
  const t = useData(() => listTasks(app.db, { view: "overdue", limit: 15 }), ["tasks"]);
  if (!t.data?.length) return <None>Ninguna tarea vencida.</None>;
  return <>{t.data.map((x) => <Line key={x.id} onClick={() => openRef(`task:${x.id}`)} right={<span className="text-danger">{fmtDate(x.due_date)}</span>}>{x.title}</Line>)}</>;
}

function LastSummary() {
  const go = useUi((s) => s.go);
  const r = useData(() => app.db.query<{ output: string; started_at: string; name: string }>(
    "SELECT r.output, r.started_at, a.name FROM automation_runs r JOIN automations a ON a.id = r.automation_id WHERE r.status = 'ok' AND a.kind IN ('morning_summary','evening_summary','weekly_review') AND r.output IS NOT NULL ORDER BY r.started_at DESC LIMIT 1"), ["automations"]);
  const last = r.data?.[0];
  if (!last) return <None>Activa el resumen matutino o nocturno en <button type="button" className="text-accent hover:underline" onClick={() => go({ view: "automations" })}>Automatizaciones</button> para verlo aquí.</None>;
  return <><p className="text-[11px] text-faint mb-1">{last.name} · {relTime(last.started_at)}</p><Markdown text={last.output} className="text-[13px]" /></>;
}

function Attention() {
  const p = useData(() => projectsNeedingAttention(app.db), ["projects", "tasks"]);
  if (!p.data?.length) return <None>Todos los proyectos activos van al día.</None>;
  return <>{p.data.map((x) => <Line key={x.project.id} onClick={() => openRef(`project:${x.project.id}`)} right={x.reason}>{x.project.name}</Line>)}</>;
}

function GoalsW() {
  const g = useData(async () => Promise.all((await listGoals(app.db, "active")).slice(0, 8).map(async (x) => ({ g: x, p: goalProgress(x, await milestones(app.db, x.id)) }))), ["goals"]);
  if (!g.data?.length) return <None>Sin objetivos activos.</None>;
  return <>{g.data.map(({ g: x, p }) => (
    <button key={x.id} type="button" onClick={() => openRef(`goal:${x.id}`)} className="block w-full text-left py-1 hover:text-accent">
      <div className="flex text-[13px]"><span className="truncate flex-1">{x.title}</span><span className="z-num text-[11px] text-faint">{p === null ? "—" : `${Math.round(p * 100)} %`}</span></div>
      {p !== null && <div className="h-1 mt-1 rounded bg-surface-2 overflow-hidden"><div className="h-full bg-accent" style={{ width: `${p * 100}%` }} /></div>}
    </button>
  ))}</>;
}

function Recent() {
  const d = useData(() => app.db.query<{ id: string; title: string; updated_at: string }>("SELECT id, title, updated_at FROM documents WHERE archived = 0 ORDER BY updated_at DESC LIMIT 8"), ["documents"]);
  if (!d.data?.length) return <None>Aún no hay documentos.</None>;
  return <>{d.data.map((x) => <Line key={x.id} onClick={() => openRef(`doc:${x.id}`)} right={relTime(x.updated_at)}>{x.title}</Line>)}</>;
}

function InboxW() {
  const go = useUi((s) => s.go);
  const i = useData(() => listInbox(app.db), ["inbox"]);
  if (!i.data?.length) return <None>Bandeja vacía.</None>;
  return <>{i.data.slice(0, 6).map((x) => <Line key={x.id} onClick={() => go({ view: "inbox" })} right={relTime(x.created_at)}>{x.title || x.content}</Line>)}{i.data.length > 6 && <None>y {i.data.length - 6} más…</None>}</>;
}

function SuggestionsW() {
  const go = useUi((s) => s.go);
  const s = useData(() => pendingSuggestions(app.db, 500), ["relations"]);
  return s.data?.length
    ? <p className="text-[13px]">Hay <span className="text-accent">{s.data.length}</span> conexiones sugeridas esperando tu revisión. <button type="button" className="text-accent hover:underline" onClick={() => go({ view: "brain" })}>Revisar</button></p>
    : <None>No hay sugerencias pendientes.</None>;
}


/** Tasks "en espera": done by the AI but waiting for the user to try them, answer or decide. */
function PendingW() {
  const t = useData(() => listTasks(app.db, { view: "waiting", limit: 20 }), ["tasks"]);
  if (!t.data?.length) return <None>Nada esperando por ti.</None>;
  return <>{t.data.map((x) => (
    <div key={x.id} className="flex items-center gap-1.5 py-0.5 text-[13px]">
      <IconButton icon={Square} label="Hecho" className="h-6 w-6" onClick={() => void updateTask(app.db, x.id, { status: "done" }).catch(reportError)} />
      <button type="button" onClick={() => openRef(`task:${x.id}`)} className="flex-1 min-w-0 truncate text-left hover:text-accent">{x.title}</button>
    </div>
  ))}</>;
}

const fmtTokens = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : String(n);


/** How much of each subscription's 5-hour and weekly limits is used. Claude Code reports it to Zinc's status line
 *  after each reply in the terminal and Codex writes it in its session logs (pty.rs); re-read every minute. */
function LimitsW() {
  const data = useAiLimits();
  const c = data?.claude;
  const rows: [string, Win, Win][] = (["claude", "codex"] as const).map((t) => [t === "claude" ? "Claude Code" : "Codex", limitWindows(data, t).five, limitWindows(data, t).week]);
  const bar = (label: string, w: Win) => {
    const used = usedNow(w);
    const live = w && w.resets > Date.now() / 1000;
    return (
      <div className="flex-1 min-w-0" title={live ? `Se reinicia ${new Date(w.resets * 1000).toLocaleString("es-ES", { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : undefined}>
        <div className="flex justify-between text-[11px] text-faint"><span>{label}</span><span className={cx("z-num", used >= 90 && "text-danger", used >= 70 && used < 90 && "text-warn")}>{w ? `${used}%` : "—"}</span></div>
        <div className="mt-0.5 h-1.5 rounded-full bg-surface-2"><div className={cx("h-full rounded-full transition-[width] duration-500", used >= 90 ? "bg-danger" : used >= 70 ? "bg-warn" : "bg-accent")} style={{ width: `${used}%` }} /></div>
      </div>
    );
  };
  return (
    <div className="mb-3 pb-3 border-b border-line">
      {rows.map(([name, five, week]) => (
        <div key={name} className="py-1 text-[13px]">
          <div className="mb-1">{name}</div>
          <div className="flex gap-3">{bar("5 horas", five)}{bar("Semana", week)}</div>
        </div>
      ))}
      {!c && <p className="mt-1 text-[11px] text-faint">Claude Code aparece tras su primera respuesta en la Terminal IA de Zinc.</p>}
    </div>
  );
}

/** Tokens Zinc's own AI calls used per provider (from ai_usage). The terminal's Claude Code / Codex are not counted. */
function TokensW() {
  const r = useData(() => app.db.query<{ provider: string; tin: number; tout: number }>(
    "SELECT provider, coalesce(sum(input_tokens),0) AS tin, coalesce(sum(output_tokens),0) AS tout FROM ai_usage WHERE created_at >= date('now','-30 days') GROUP BY provider ORDER BY tin + tout DESC"), ["ai"]);
  if (!r.data?.length) return <None>Las IAs internas de Zinc no han gastado tokens este mes.</None>;
  const max = Math.max(...r.data.map((x) => x.tin + x.tout), 1);
  return <>{r.data.map((x) => (
    <div key={x.provider} className="py-1 text-[13px]">
      <div className="flex justify-between"><span>{PROVIDER_NAME[x.provider as ProviderId] ?? x.provider}</span><span className="z-num text-[11px] text-faint">{fmtTokens(x.tin)} entrada · {fmtTokens(x.tout)} salida</span></div>
      <div className="mt-1 h-1.5 rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${((x.tin + x.tout) / max) * 100}%` }} /></div>
    </div>
  ))}<p className="mt-2 text-[11px] text-faint">Tokens de las IAs internas de Zinc en los últimos 30 días.</p></>;
}
