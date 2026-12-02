import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  House, Inbox, Brain, Network, Library, NotebookPen, Calendar, SquareCheck, FolderKanban, Target, BookOpen, Bot, Workflow, Plug,
  ChartColumn, Settings, ChevronLeft, ChevronRight, Search, Bell, PanelRight, PanelLeft, Plus, Cpu, type LucideIcon,
} from "lucide-react";
import { app } from "../app";
import { aiActivity, loadAiConfig } from "../ai/client";
import { MODE_LABEL, PROVIDER_NAME, type ProviderId } from "../ai/types";
import { listNotifications, markNotificationsRead, addInbox } from "../core/services/personal";
import { occurrencesBetween } from "../core/services/events";
import { listTasks } from "../core/services/tasks";
import { search } from "../core/services/search";
import { createDoc } from "../core/services/documents";
import { createTask } from "../core/services/tasks";
import { useData, useDebounced, useHotkey } from "./hooks";
import { openRef, reportError, useUi, type View } from "./store";
import { Badge, Button, cx, Empty, IconButton, Input, Modal, relTime, Segmented, TextArea } from "./kit";
import { setTheme } from "./theme";

export const NAV: { view: View; label: string; icon: LucideIcon; key?: string }[] = [
  { view: "home", label: "Inicio", icon: House, key: "1" },
  { view: "inbox", label: "Bandeja de entrada", icon: Inbox, key: "2" },
  { view: "brain", label: "Segundo cerebro", icon: Brain, key: "3" },
  { view: "graph", label: "Grafo de conocimiento", icon: Network, key: "4" },
  { view: "library", label: "Biblioteca", icon: Library, key: "5" },
  { view: "notes", label: "Notas", icon: NotebookPen, key: "6" },
  { view: "calendar", label: "Calendario", icon: Calendar, key: "7" },
  { view: "tasks", label: "Tareas", icon: SquareCheck, key: "8" },
  { view: "projects", label: "Proyectos", icon: FolderKanban, key: "9" },
  { view: "goals", label: "Objetivos", icon: Target },
  { view: "journal", label: "Diario", icon: BookOpen },
  { view: "assistant", label: "Asistente IA", icon: Bot },
  { view: "automations", label: "Automatizaciones", icon: Workflow },
  { view: "integrations", label: "Integraciones", icon: Plug },
  { view: "stats", label: "Estadísticas", icon: ChartColumn },
  { view: "settings", label: "Configuración", icon: Settings },
];

export function Sidebar() {
  const { route, go, sidebarCollapsed: c, toggleSidebar } = useUi();
  const inbox = useData(async () => (await app.db.query<{ n: number }>("SELECT count(*) AS n FROM inbox_items WHERE status = 'new'"))[0]?.n ?? 0, ["inbox"]);
  return (
    <nav aria-label="Secciones" className={cx("flex flex-col shrink-0 bg-sidebar border-r border-line transition-[width] duration-150", c ? "w-12" : "w-56")}>
      <div className={cx("flex items-center h-11 px-3 gap-2 border-b border-line", c && "justify-center px-0")}>
        <img src="/zinc.svg" alt="" className="h-5 w-5" />
        {!c && <span className="font-semibold tracking-wide">Zinc</span>}
      </div>
      <div className="flex-1 overflow-y-auto py-1.5">
        {NAV.map((n) => {
          const active = route.view === n.view;
          return (
            <button key={n.view} type="button" onClick={() => go({ view: n.view })} title={c ? n.label : undefined} aria-current={active ? "page" : undefined}
              className={cx("flex items-center gap-2.5 w-full h-7 text-[13px] relative", c ? "justify-center" : "px-3",
                active ? "text-fg bg-surface-2" : "text-muted hover:text-fg hover:bg-surface/60")}>
              {active && <span className="absolute left-0 top-1 bottom-1 w-0.5 bg-accent" />}
              <n.icon size={15} strokeWidth={1.75} aria-hidden />
              {!c && <span className="truncate">{n.label}</span>}
              {!c && n.view === "inbox" && !!inbox.data && <span className="ml-auto mr-1 text-[11px] text-accent">{inbox.data}</span>}
            </button>
          );
        })}
      </div>
      <div className={cx("border-t border-line p-1.5 flex", c ? "justify-center" : "justify-end")}>
        <IconButton icon={c ? PanelLeft : ChevronLeft} label={c ? "Expandir barra lateral (Ctrl+B)" : "Plegar barra lateral (Ctrl+B)"} onClick={toggleSidebar} />
      </div>
    </nav>
  );
}

function AiIndicator() {
  const [busy, setBusy] = useState<{ busy: number; provider?: ProviderId; model?: string }>({ busy: 0 });
  const cfg = useData(() => loadAiConfig(app.db), ["settings"]);
  useEffect(() => { const off = aiActivity.on(setBusy); return () => { off(); }; }, []);
  const go = useUi((s) => s.go);
  const enabled = cfg.data ? (Object.keys(cfg.data.providers) as ProviderId[]).filter((p) => cfg.data!.providers[p].enabled) : [];
  return (
    <button type="button" onClick={() => go({ view: "settings", arg: "ai" })} title="Proveedor y modo de IA"
      className="flex items-center gap-1.5 h-7 px-2 rounded-z text-xs text-muted hover:bg-surface-2 hover:text-fg">
      <Cpu size={14} strokeWidth={1.75} className={cx(busy.busy > 0 && "text-accent animate-pulse")} aria-hidden />
      {busy.busy > 0 && busy.provider
        ? <span className="text-fg">{PROVIDER_NAME[busy.provider]} · {busy.model}</span>
        : <span>{cfg.data ? MODE_LABEL[cfg.data.mode] : "IA"}{enabled.length ? ` · ${enabled.map((p) => PROVIDER_NAME[p].split(" ").pop()).join(", ")}` : " · sin proveedor"}</span>}
    </button>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const n = useData(() => listNotifications(app.db, 30), ["notifications"]);
  const unread = n.data?.filter((x) => !x.read).length ?? 0;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <IconButton icon={Bell} label={`Notificaciones${unread ? ` (${unread} sin leer)` : ""}`} onClick={() => { setOpen(!open); if (!open && unread) void markNotificationsRead(app.db); }} />
      {unread > 0 && <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-accent pointer-events-none" />}
      {open && (
        <div className="absolute right-0 top-8 z-40 w-96 max-h-[70vh] overflow-auto rounded-z border border-line bg-surface shadow-xl">
          {!n.data?.length ? <Empty icon={Bell} title="Sin notificaciones" /> : n.data.map((x) => (
            <button key={x.id} type="button" onClick={() => { if (x.ref) openRef(x.ref); setOpen(false); }}
              className="block w-full text-left px-3 py-2 border-b border-line last:border-0 hover:bg-surface-2">
              <div className="flex items-center gap-2">
                <span className={cx("text-[13px]", x.level === "error" && "text-danger", x.level === "warning" && "text-warn")}>{x.title}</span>
                <span className="ml-auto text-[11px] text-faint">{relTime(x.created_at)}</span>
              </div>
              {x.body && <div className="text-xs text-muted mt-0.5 line-clamp-2">{x.body}</div>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const { back, forward, goBack, goForward, setPalette, rightPanel, toggleRight, setQuickCapture } = useUi();
  return (
    <div className="flex items-center gap-1 h-11 px-2 border-b border-line bg-bg shrink-0">
      <IconButton icon={ChevronLeft} label="Atrás (Alt+←)" disabled={!back.length} onClick={goBack} />
      <IconButton icon={ChevronRight} label="Adelante (Alt+→)" disabled={!forward.length} onClick={goForward} />
      <button type="button" onClick={() => setPalette(true)}
        className="ml-2 flex items-center gap-2 h-7 w-[min(440px,40vw)] px-2.5 rounded-z border border-line bg-surface text-faint text-[13px] hover:border-accent/60">
        <Search size={14} strokeWidth={1.75} aria-hidden /> Buscar o ejecutar un comando…
        <kbd className="ml-auto text-[11px] text-faint">Ctrl K</kbd>
      </button>
      <Button size="sm" variant="ghost" icon={Plus} onClick={() => setQuickCapture(true)} title="Captura rápida (Ctrl+Shift+N)">Capturar</Button>
      <div className="ml-auto flex items-center gap-1">
        <AiIndicator />
        <Notifications />
        <IconButton icon={PanelRight} label="Panel contextual (Ctrl+.)" active={rightPanel} onClick={toggleRight} />
      </div>
    </div>
  );
}

// ---------- right contextual panel ----------
let portalCount = 0;
const portalListeners = new Set<() => void>();
/** Views render their own contextual content into the right panel through this portal. */
export function RightPanel({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    portalCount++; portalListeners.forEach((f) => f());
    setEl(document.getElementById("z-right"));
    return () => { portalCount--; portalListeners.forEach((f) => f()); };
  }, []);
  return el ? createPortal(children, el) : null;
}

export function RightPanelHost() {
  const open = useUi((s) => s.rightPanel);
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((x) => x + 1); portalListeners.add(f); return () => { portalListeners.delete(f); }; }, []);
  return (
    <aside aria-label="Panel contextual" className={cx("shrink-0 border-l border-line bg-sidebar overflow-y-auto", open ? "w-72" : "hidden")}>
      <div id="z-right" />
      {portalCount === 0 && <DefaultContext />}
    </aside>
  );
}

function DefaultContext() {
  const today = useData(async () => {
    const s = new Date(); s.setHours(0, 0, 0, 0);
    const e = new Date(s); e.setDate(e.getDate() + 1);
    return { occ: await occurrencesBetween(app.db, s, e), tasks: await listTasks(app.db, { view: "today", limit: 10 }) };
  }, ["events", "tasks"]);
  return (
    <div className="p-3 space-y-4">
      <section>
        <h3 className="text-[11px] uppercase tracking-wider text-faint mb-1.5">Hoy</h3>
        {!today.data?.occ.length ? <p className="text-xs text-muted">Sin eventos.</p> : today.data.occ.map((o) => (
          <button key={o.key} type="button" onClick={() => openRef(`event:${o.event.id}`)} className="block w-full text-left text-xs py-1 hover:text-fg text-muted">
            <span className="text-fg">{o.event.all_day ? "Todo el día" : o.start.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}</span> · {o.event.title}
          </button>
        ))}
      </section>
      <section>
        <h3 className="text-[11px] uppercase tracking-wider text-faint mb-1.5">Tareas para hoy</h3>
        {!today.data?.tasks.length ? <p className="text-xs text-muted">Nada pendiente para hoy.</p> : today.data.tasks.map((t) => (
          <button key={t.id} type="button" onClick={() => openRef(`task:${t.id}`)} className="block w-full text-left text-xs py-1 text-muted hover:text-fg truncate">{t.title}</button>
        ))}
      </section>
    </div>
  );
}

// ---------- command palette ----------
interface Cmd { id: string; label: string; hint?: string; run: () => void | Promise<void>; icon?: LucideIcon }

export function CommandPalette() {
  const { paletteOpen, setPalette, go, setQuickCapture, toggleSidebar, toggleRight } = useUi();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const dq = useDebounced(q, 120);
  const [hits, setHits] = useState<Awaited<ReturnType<typeof search>>>([]);
  useEffect(() => { if (paletteOpen) { setQ(""); setSel(0); } }, [paletteOpen]);
  useEffect(() => {
    if (!dq.trim()) { setHits([]); return; }
    search(app.db, dq, { limit: 12 }).then(setHits, reportError);
  }, [dq]);
  const commands: Cmd[] = useMemo(() => [
    ...NAV.map((n) => ({ id: `go-${n.view}`, label: `Ir a ${n.label}`, icon: n.icon, run: () => go({ view: n.view }) })),
    { id: "new-note", label: "Nueva nota", icon: NotebookPen, run: async () => { const d = await createDoc(app.db, { title: q.replace(/^>?\s*/, "") && !q.startsWith(">") ? "Nueva nota" : "Nueva nota" }); go({ view: "notes", id: d.id }); } },
    { id: "new-task", label: "Nueva tarea", icon: SquareCheck, run: () => go({ view: "tasks", arg: "new" }) },
    { id: "new-event", label: "Nuevo evento", icon: Calendar, run: () => go({ view: "calendar", arg: "new" }) },
    { id: "capture", label: "Captura rápida", hint: "Ctrl+Shift+N", icon: Inbox, run: () => setQuickCapture(true) },
    { id: "today-journal", label: "Diario de hoy", icon: BookOpen, run: () => go({ view: "journal" }) },
    { id: "ask", label: "Preguntar al asistente", icon: Bot, run: () => go({ view: "assistant", arg: q }) },
    { id: "theme-dark", label: "Tema oscuro", run: () => setTheme("dark") },
    { id: "theme-light", label: "Tema claro", run: () => setTheme("light") },
    { id: "theme-system", label: "Tema del sistema", run: () => setTheme("system") },
    { id: "toggle-sidebar", label: "Plegar/expandir barra lateral", hint: "Ctrl+B", run: toggleSidebar },
    { id: "toggle-right", label: "Mostrar/ocultar panel contextual", hint: "Ctrl+.", run: toggleRight },
  ], [go, q, setQuickCapture, toggleRight, toggleSidebar]);
  const filtered = commands.filter((c) => !q || c.label.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 6 : 10);
  const items: Cmd[] = [
    ...filtered,
    ...hits.map((h) => ({ id: h.ref, label: h.title, hint: { doc: "Documento", task: "Tarea", project: "Proyecto", goal: "Objetivo", event: "Evento", journal: "Diario", entity: "Concepto" }[h.kind], run: () => openRef(h.ref) })),
  ];
  const exec = async (c?: Cmd) => { if (!c) return; setPalette(false); try { await c.run(); } catch (e) { reportError(e); } };
  if (!paletteOpen) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center pt-[12vh]" onMouseDown={() => setPalette(false)}>
      <div role="dialog" aria-label="Paleta de comandos" className="w-[620px] max-w-[92vw] rounded-z border border-line bg-surface shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-3 border-b border-line">
          <Search size={15} strokeWidth={1.75} className="text-faint" aria-hidden />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Buscar documentos, tareas, proyectos… o escribe un comando"
            aria-label="Buscar" className="flex-1 h-11 bg-transparent outline-none text-[14px]"
            onKeyDown={(e) => {
              if (e.key === "Escape") setPalette(false);
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              if (e.key === "Enter") void exec(items[sel]);
            }} />
        </div>
        <ul role="listbox" className="max-h-[50vh] overflow-auto py-1">
          {items.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === sel}>
              <button type="button" onMouseEnter={() => setSel(i)} onClick={() => void exec(c)}
                className={cx("flex items-center gap-2 w-full h-8 px-3 text-left text-[13px]", i === sel ? "bg-surface-2" : "")}>
                {c.icon ? <c.icon size={14} strokeWidth={1.75} className="text-muted" aria-hidden /> : <span className="w-3.5" />}
                <span className="truncate">{c.label}</span>
                {c.hint && <span className="ml-auto text-[11px] text-faint">{c.hint}</span>}
              </button>
            </li>
          ))}
          {!items.length && <li className="px-3 py-6 text-center text-xs text-muted">Sin resultados para «{q}»</li>}
        </ul>
        {hits.length > 0 && <div className="px-3 py-1.5 border-t border-line text-[11px] text-faint">Búsqueda local (FTS5) · sin conexión</div>}
      </div>
    </div>
  );
}

// ---------- quick capture ----------
export function QuickCapture() {
  const { quickCapture, setQuickCapture, toast } = useUi();
  const [kind, setKind] = useState<"idea" | "task" | "link" | "text">("idea");
  const [text, setText] = useState("");
  const close = () => { setQuickCapture(false); setText(""); };
  const save = async () => {
    if (!text.trim()) return;
    try {
      if (kind === "task") await createTask(app.db, { title: text.trim().split("\n")[0]!, description: text.split("\n").slice(1).join("\n") });
      else await addInbox(app.db, kind, text.trim());
      toast(kind === "task" ? "Tarea creada" : "Guardado en la Bandeja de entrada", "success");
      close();
    } catch (e) { reportError(e); }
  };
  return (
    <Modal open={quickCapture} onClose={close} title="Captura rápida" footer={<>
      <span className="mr-auto text-[11px] text-faint self-center">Ctrl+Enter para guardar</span>
      <Button onClick={close}>Cancelar</Button><Button variant="primary" onClick={() => void save()}>Guardar</Button>
    </>}>
      <div className="space-y-3">
        <Segmented value={kind} onChange={setKind} options={[{ value: "idea", label: "Idea" }, { value: "task", label: "Tarea" }, { value: "link", label: "Enlace" }, { value: "text", label: "Texto" }]} />
        {kind === "link"
          ? <Input autoFocus placeholder="https://…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} />
          : <TextArea autoFocus rows={5} placeholder={kind === "task" ? "Título de la tarea (las líneas siguientes son la descripción)" : "Escribe lo que tengas en mente…"} value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey) void save(); }} />}
      </div>
    </Modal>
  );
}

export function GlobalHotkeys() {
  const { setPalette, toggleSidebar, toggleRight, goBack, goForward, setQuickCapture, go } = useUi();
  useHotkey("ctrl+k", () => setPalette(true));
  useHotkey("ctrl+p", () => setPalette(true));
  useHotkey("ctrl+b", toggleSidebar);
  useHotkey("ctrl+.", toggleRight);
  useHotkey("ctrl+shift+n", () => setQuickCapture(true));
  useHotkey("alt+arrowleft", goBack);
  useHotkey("alt+arrowright", goForward);
  useHotkey("ctrl+n", async () => { try { const d = await createDoc(app.db, { title: "Nueva nota" }); go({ view: "notes", id: d.id }); } catch (e) { reportError(e); } });
  for (const n of NAV) if (n.key) useHotkey(`ctrl+${n.key}`, () => go({ view: n.view })); // NAV is static, so hook order is stable
  return null;
}

export { Badge };
