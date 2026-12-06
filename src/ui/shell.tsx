import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  House, Inbox, Brain, Network, Library, NotebookPen, CalendarDays, SquareCheck, FolderKanban, Target, SquareTerminal, Workflow, Plug, AudioLines,
  ChartColumn, Settings, ChevronLeft, Search, Bell, PanelLeft, type LucideIcon, FolderGit2, Plus, SlidersHorizontal, Star,
} from "lucide-react";
import { app } from "../app";
import { listNotifications, markNotificationsRead, addInbox } from "../core/services/personal";
import { listTasks } from "../core/services/tasks";
import { search } from "../core/services/search";
import { createTask } from "../core/services/tasks";
import { useData, useDebounced, useHotkey } from "./hooks";
import { openRef, reportError, useUi, type View } from "./store";
import { Badge, Button, cx, Empty, IconButton, Input, Modal, relTime, Segmented, TextArea } from "./kit";
import { setTheme } from "./theme";
import { folderColor, topFolders } from "./folderColor";
import { newNote } from "./newNote";

export const NAV: { view: View; label: string; icon: LucideIcon; key?: string; group?: "more" }[] = [
  { view: "terminal", label: "Terminal IA", icon: SquareTerminal, key: "1" },
  { view: "voice", label: "Voz", icon: AudioLines },
  { view: "home", label: "Inicio", icon: House, key: "2" },
  { view: "notes", label: "Notas", icon: NotebookPen, key: "3" },
  { view: "graph", label: "Grafo", icon: Network, key: "4" },
  { view: "tasks", label: "Tareas", icon: SquareCheck, key: "5" },
  { view: "projects", label: "Proyectos", icon: FolderKanban, key: "6" },
  { view: "github", label: "GitHub", icon: FolderGit2 },
  { view: "goals", label: "Objetivos", icon: Target, key: "7" },
  { view: "calendar", label: "Calendario", icon: CalendarDays, key: "8" },
  { view: "inbox", label: "Bandeja de entrada", icon: Inbox, key: "9" },
  { view: "brain", label: "Segundo cerebro", icon: Brain, group: "more" },
  { view: "library", label: "Biblioteca", icon: Library, group: "more" },
  { view: "automations", label: "Automatizaciones", icon: Workflow, group: "more" },
  { view: "integrations", label: "Integraciones", icon: Plug, group: "more" },
  { view: "stats", label: "Estadísticas", icon: ChartColumn, group: "more" },
  { view: "settings", label: "Configuración", icon: Settings, group: "more" },
];

/** Pinned notes and folders. Only mounted with the sidebar open, and refreshed slowly: autosave writes would otherwise rerun both queries every few seconds. */
function SidebarLists() {
  const go = useUi((s) => s.go), route = useUi((s) => s.route);
  const pinned = useData(() => app.db.query<{ id: string; title: string }>("SELECT id, title FROM documents WHERE favorite = 1 AND archived = 0 AND kind IN ('note','idea') ORDER BY updated_at DESC LIMIT 8"), ["documents"], [], 500);
  const folders = useData(async () => topFolders(await app.db.query<{ folder: string; n: number }>("SELECT folder, count(*) AS n FROM documents WHERE folder <> '' AND archived = 0 AND kind IN ('note','idea') GROUP BY folder")), ["documents"], [], 500);
  const row = "z-press flex items-center gap-2 w-full h-[26px] px-2.5 rounded-full text-[12.5px]";
  return (
    <>
      <nav aria-label="Notas fijadas">
        <h3 className="px-2.5 pt-3 pb-1 text-[10.5px] uppercase tracking-wider text-faint">Fijadas</h3>
        {pinned.data?.length ? <ul>{pinned.data.map((d) => {
          const on = route.view === "notes" && route.id === d.id;
          return <li key={d.id}><button type="button" aria-current={on ? "page" : undefined} onClick={() => go({ view: "notes", id: d.id })} className={cx(row, on ? "bg-surface-2 text-fg" : "text-muted hover:text-fg hover:bg-surface-2/60")}>
            <Star size={12} strokeWidth={1.75} aria-hidden /><span className="truncate">{d.title}</span></button></li>;
        })}</ul> : <p className="px-2.5 text-[11.5px] text-faint">Marca una nota como favorita para tenerla aquí.</p>}
      </nav>
      {!!folders.data?.length && (
        <nav aria-label="Carpetas de notas">
          <h3 className="px-2.5 pt-3 pb-1 text-[10.5px] uppercase tracking-wider text-faint">Carpetas</h3>
          <ul>{folders.data.map((f) => {
            const on = route.view === "notes" && route.arg === `folder:${f.name}`;
            return (
              <li key={f.name}><button type="button" aria-label={`${f.name}, ${f.n} ${f.n === 1 ? "nota" : "notas"}`} aria-current={on ? "page" : undefined} onClick={() => go({ view: "notes", arg: `folder:${f.name}` })}
                className={cx(row, on ? "bg-surface-2 text-fg" : "text-muted hover:text-fg hover:bg-surface-2/60")}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: folderColor(f.name) }} aria-hidden />
                <span className="truncate">{f.name}</span><span className="z-num ml-auto text-[11px] text-faint" aria-hidden>{f.n}</span>
              </button></li>
            );
          })}</ul>
        </nav>
      )}
    </>
  );
}

export function Sidebar() {
  const { route, go, sidebarCollapsed: c, toggleSidebar } = useUi();
  const inbox = useData(async () => (await app.db.query<{ n: number }>("SELECT count(*) AS n FROM inbox_items WHERE status = 'new'"))[0]?.n ?? 0, ["inbox"]);
  return (
    <div className={cx("shrink-0 overflow-hidden bg-sidebar border border-line rounded-2xl m-2 mr-0", c ? "w-12" : "w-52")}>
    <nav aria-label="Secciones" className={cx("flex flex-col h-full w-[206px]", !c && "z-nav-in")}>
      <div className="flex-1 overflow-y-auto overflow-x-hidden py-2 px-1.5 space-y-px">
        {NAV.map((n, i) => {
          const active = route.view === n.view;
          return (
            <div key={n.view}>
              {n.group && !NAV[i - 1]?.group && <div className="my-2 mx-2 border-t border-line" />}
              <button type="button" onClick={() => go({ view: n.view })} title={c ? n.label : undefined} aria-label={n.label} aria-current={active ? "page" : undefined}
                className={cx("z-press flex items-center gap-2.5 w-full h-[30px] rounded-full text-[13px]", "px-2.5",
                  active ? "text-bg bg-fg" : "text-muted hover:text-fg hover:bg-surface-2/60")}>
                <n.icon size={16} strokeWidth={1.75} aria-hidden />
                {!c && <span className="truncate">{n.label}</span>}
                {!c && n.view === "inbox" && !!inbox.data && <span className={cx("z-num ml-auto text-[11px]", active ? "text-bg" : "text-accent")}>{inbox.data}</span>}
              </button>
            </div>
          );
        })}
        {!c && <SidebarLists />}
      </div>
      <div className="border-t border-line py-1.5 px-1.5 space-y-px">
        {!c && <>
          <button type="button" onClick={() => void newNote()} className="z-press flex items-center gap-2.5 w-full h-[28px] px-2.5 rounded-full text-[12.5px] text-muted hover:text-fg hover:bg-surface-2/60"><Plus size={15} strokeWidth={1.75} aria-hidden />Nueva nota</button>
          <button type="button" onClick={() => go({ view: "settings" })} className="z-press flex items-center gap-2.5 w-full h-[28px] px-2.5 rounded-full text-[12.5px] text-muted hover:text-fg hover:bg-surface-2/60"><SlidersHorizontal size={15} strokeWidth={1.75} aria-hidden />Personalizar</button>
        </>}
        <div className="pl-1 flex justify-start"><IconButton icon={c ? PanelLeft : ChevronLeft} label={c ? "Expandir barra lateral (Ctrl+B)" : "Plegar barra lateral (Ctrl+B)"} onClick={toggleSidebar} /></div>
      </div>
    </nav>
    </div>
  );
}

export function Notifications() {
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
        <div className="z-pop absolute right-0 top-8 z-40 w-96 max-h-[70vh] overflow-auto rounded-z border border-line bg-surface shadow-xl">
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
  useEffect(() => { const f = () => force((x) => x + 1); portalListeners.add(f); f(); return () => { portalListeners.delete(f); }; }, []); // f(): catch portals mounted before this listener
  return (
    <aside aria-label="Panel contextual" className={cx("shrink-0 border border-line bg-sidebar rounded-2xl m-2 overflow-y-auto", open ? "w-72" : "hidden")}>
      <div id="z-right" />
      {portalCount === 0 && <DefaultContext />}
    </aside>
  );
}

function DefaultContext() {
  const today = useData(async () => ({ tasks: await listTasks(app.db, { view: "today", limit: 10 }) }), ["tasks"]);
  return (
    <div className="p-3 space-y-4">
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
    { id: "new-note", label: "Nueva nota", icon: NotebookPen, run: () => newNote() },
    { id: "new-task", label: "Nueva tarea", icon: SquareCheck, run: () => go({ view: "tasks", arg: "new" }) },
    { id: "capture", label: "Captura rápida", hint: "Ctrl+Shift+N", icon: Inbox, run: () => setQuickCapture(true) },
    { id: "claude", label: "Abrir Claude Code en la terminal", icon: SquareTerminal, run: () => go({ view: "terminal", arg: "claude" }) },
    { id: "codex", label: "Abrir Codex en la terminal", icon: SquareTerminal, run: () => go({ view: "terminal", arg: "codex" }) },
    { id: "theme-dark", label: "Tema oscuro", run: () => setTheme("dark") },
    { id: "theme-light", label: "Tema claro", run: () => setTheme("light") },
    { id: "theme-system", label: "Tema del sistema", run: () => setTheme("system") },
    { id: "toggle-sidebar", label: "Plegar/expandir barra lateral", hint: "Ctrl+B", run: toggleSidebar },
    { id: "toggle-right", label: "Mostrar/ocultar panel contextual", hint: "Ctrl+.", run: toggleRight },
  ], [go, setQuickCapture, toggleRight, toggleSidebar]);
  const filtered = commands.filter((c) => !q || c.label.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 6 : 10);
  const items: Cmd[] = [
    ...filtered,
    ...hits.map((h) => ({ id: h.ref, label: h.title, hint: { doc: "Nota", task: "Tarea", project: "Proyecto", goal: "Objetivo", entity: "Concepto" }[h.kind as string], run: () => openRef(h.ref) })),
  ];
  const exec = async (c?: Cmd) => { if (!c) return; setPalette(false); try { await c.run(); } catch (e) { reportError(e); } };
  if (!paletteOpen) return null;
  return (
    <div className="z-fade fixed inset-0 z-50 bg-black/40 flex items-start justify-center pt-[12vh]" onMouseDown={() => setPalette(false)}>
      <div role="dialog" aria-label="Paleta de comandos" className="z-pop w-[620px] max-w-[92vw] rounded-z border border-line bg-surface shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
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
  useHotkey("ctrl+shift+m", () => go({ view: "voice" }));
  useHotkey("alt+arrowleft", goBack);
  useHotkey("alt+arrowright", goForward);
  useHotkey("ctrl+n", () => void newNote());
  for (const n of NAV) if (n.key) useHotkey(`ctrl+${n.key}`, () => go({ view: n.view })); // NAV is static, so hook order is stable
  return null;
}

export { Badge };
