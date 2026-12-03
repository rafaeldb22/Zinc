// The heart of Zinc 0.2: a real terminal (ConPTY) opened in the vault, where Claude Code or Codex run with
// the user's own subscription. The vault's CLAUDE.md / AGENTS.md teach them to write notes, tasks, projects
// and goals as Markdown; the vault watcher brings those into Zinc as they are written.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { invoke, Channel } from "@tauri-apps/api/core";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Check, ChevronDown, Cpu, FolderOpen, History, Palette, Play, Plus, RotateCcw, Sparkles, X } from "lucide-react";
import { openPath } from "@tauri-apps/plugin-opener";
import { app } from "../../app";
import { useData } from "../hooks";
import { reportError, useUi } from "../store";
import { Button, cx, IconButton, Input, Segmented } from "../kit";
import { token } from "../theme";

type Tool = "claude" | "codex";
const TOOL_LABEL: Record<Tool, string> = { claude: "Claude Code", codex: "Codex" };
// Aliases the CLIs resolve to their current model; no versioned model names in code.
const MODELS: Record<Tool, { id: string; label: string; desc: string }[]> = {
  claude: [
    { id: "", label: "Predeterminado", desc: "El que elija tu cuenta" },
    { id: "opus", label: "Opus", desc: "El más capaz, para tareas difíciles" },
    { id: "sonnet", label: "Sonnet", desc: "Equilibrio entre calidad y rapidez" },
    { id: "haiku", label: "Haiku", desc: "El más rápido y ligero" },
  ],
  codex: [{ id: "", label: "Predeterminado", desc: "El de tu configuración de Codex" }],
};
// Codex's own list (from its cache, see pty.rs); loaded once, empty until Codex has run on this PC.
let codexModels: Promise<{ id: string; label: string; desc: string }[]> | null = null;
const loadCodexModels = () => (codexModels ??= invoke<[string, string, string][]>("codex_models")
  .then((l) => l.map(([id, label, desc]) => ({ id, label, desc }))).catch(() => []));

/** Closes a popover on a click outside it or Escape. */
function useDismiss(open: boolean, box: RefObject<HTMLDivElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open, box, close]);
}

/** Pill + animated popover to pick the model; "Otro" accepts any name the CLI understands. */
function ModelPicker({ tool, value, onChange }: { tool: Tool; value: string; onChange: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [extra, setExtra] = useState<{ id: string; label: string; desc: string }[]>([]);
  useEffect(() => { if (tool === "codex") void loadCodexModels().then(setExtra); else setExtra([]); }, [tool]);
  const models = [...MODELS[tool], ...extra];
  const known = models.find((m) => m.id === value);
  useDismiss(open, box, useCallback(() => setOpen(false), []));
  const pick = (m: string) => { onChange(m); setOpen(false); };
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => { setCustom(known ? "" : value); setOpen((o) => !o); }}
        className={cx("z-press group flex items-center gap-1.5 h-7 pl-2 pr-1.5 rounded-full border text-xs transition-colors duration-200",
          open ? "border-accent/60 bg-accent/10 text-fg" : "border-line bg-surface text-muted hover:text-fg hover:border-accent/40")}>
        <Cpu size={13} strokeWidth={1.75} className={cx("transition-colors", open || value ? "text-accent" : "")} aria-hidden />
        <span key={value} className="z-fade font-medium">{known?.label ?? value}</span>
        <ChevronDown size={13} strokeWidth={2} aria-hidden className={cx("transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && (
        <div role="listbox" aria-label="Modelo" className="z-pop absolute left-0 top-9 z-30 w-72 max-h-[70vh] overflow-y-auto origin-top-left rounded-z border border-line bg-surface p-1 shadow-xl">
          {models.map((m, i) => (
            <button key={m.id || "default"} type="button" role="option" aria-selected={value === m.id} onClick={() => pick(m.id)}
              style={{ animationDelay: `${i * 30}ms` }}
              className={cx("z-fade flex w-full items-start gap-2 rounded-[4px] px-2 py-1.5 text-left transition-colors", value === m.id ? "bg-accent/15" : "hover:bg-surface-2")}>
              <span className={cx("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full transition-all duration-200", value === m.id ? "bg-accent text-accent-fg scale-100" : "scale-75 border border-line")}>
                {value === m.id && <Check size={10} strokeWidth={3} aria-hidden />}
              </span>
              <span className="min-w-0"><span className="block text-xs font-medium text-fg">{m.label}</span><span className="block text-[11px] text-faint">{m.desc}</span></span>
            </button>
          ))}
          <form className="mt-1 flex items-center gap-1 border-t border-line px-1 pt-1.5 pb-0.5" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) pick(custom.trim()); }}>
            <Input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Otro modelo (nombre exacto)" aria-label="Otro modelo" className="h-6 text-xs flex-1" />
            <Button size="sm" type="submit" disabled={!custom.trim()}>Usar</Button>
          </form>
        </div>
      )}
    </div>
  );
}

const pref = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const setPref = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

/**
 * The command typed into the shell. Model names are user input: only allow CLI-safe characters.
 * `addDir` (the vault, when working in a repo) gives Claude access to it and, with the env set by pty.rs, its CLAUDE.md.
 */
export function launchCommand(tool: Tool, model: string, addDir?: string, resume = false): string {
  const m = model.trim();
  if (m && !/^[\w.:-]+$/.test(m)) throw new Error("Nombre de modelo no válido");
  if (addDir && /['\r\n`]/.test(addDir)) throw new Error("Ruta de la bóveda no válida");
  // Resume opens each CLI's own picker of past conversations (synced ones included).
  // --no-daemon: the npm build of Codex has no "complete local package" for the shared background server and fails to start.
  if (tool === "codex") return `codex${resume ? " resume" : ""} --no-daemon${m ? ` -m ${m}` : ""}`;
  return `claude${resume ? " --resume" : ""}${m ? ` --model ${m}` : ""}${addDir ? ` --add-dir '${addDir}'` : ""}`;
}

// Terminal colour schemes. "zinc" follows the app theme (light/dark); the rest are fixed.
type TermScheme = { label: string; background: string; foreground: string; cursor: string; selectionBackground: string; black: string; red: string; green: string; yellow: string; blue: string; magenta: string; cyan: string; white: string; brightBlack: string };
export const TERM_THEMES: Record<string, TermScheme> = {
  medianoche: { label: "Medianoche", background: "#0f1420", foreground: "#d6deeb", cursor: "#82aaff", selectionBackground: "#2a3a5a", black: "#1b2233", red: "#ef6b73", green: "#9ece6a", yellow: "#e0af68", blue: "#82aaff", magenta: "#c792ea", cyan: "#7fdbca", white: "#d6deeb", brightBlack: "#5f6b85" },
  bosque: { label: "Bosque", background: "#141a16", foreground: "#d3dccf", cursor: "#a7c080", selectionBackground: "#2e3b31", black: "#232a25", red: "#e67e80", green: "#a7c080", yellow: "#dbbc7f", blue: "#7fbbb3", magenta: "#d699b6", cyan: "#83c092", white: "#d3dccf", brightBlack: "#6b7a6e" },
  ambar: { label: "Ámbar retro", background: "#140f08", foreground: "#ffb547", cursor: "#ffcc66", selectionBackground: "#4a3214", black: "#24190c", red: "#ff7a45", green: "#e8c15a", yellow: "#ffcc66", blue: "#d9a35b", magenta: "#ff9d6e", cyan: "#ffd58a", white: "#ffe2b0", brightBlack: "#8a6a3c" },
  papel: { label: "Papel", background: "#f6f1e7", foreground: "#3b3a36", cursor: "#7c5cff", selectionBackground: "#ddd3c0", black: "#3b3a36", red: "#b5403a", green: "#4f7a3a", yellow: "#a1701f", blue: "#3864a8", magenta: "#8a4fa8", cyan: "#2f7f80", white: "#e9e2d4", brightBlack: "#8b867a" },
};

/** Palette button + popover of little terminal previews, one per scheme. */
function ThemePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, box, useCallback(() => setOpen(false), []));
  const options = [["zinc", "Zinc (sigue a la app)"], ...Object.entries(TERM_THEMES).map(([k, v]) => [k, v.label])] as [string, string][];
  return (
    <div ref={box} className="relative">
      <IconButton icon={Palette} label="Tema de la terminal" active={open} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)} />
      {open && (
        <div role="listbox" aria-label="Tema de la terminal" className="z-pop absolute right-0 top-9 z-30 w-[300px] origin-top-right rounded-z border border-line bg-surface p-2 shadow-xl grid grid-cols-2 gap-2">
          {options.map(([k, label], i) => {
            const t = theme(k);
            return (
              <button key={k} type="button" role="option" aria-selected={value === k} onClick={() => { onChange(k); setOpen(false); }}
                style={{ animationDelay: `${i * 30}ms` }}
                className={cx("z-fade z-press rounded-[6px] border p-1 text-left transition-all duration-200", value === k ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-accent/50")}>
                <div className="rounded-[4px] px-2 py-1.5 font-mono text-[10px] leading-4" style={{ background: t.background, color: t.foreground }}>
                  <div><span style={{ color: t.green ?? t.cursor }}>❯</span> claude</div>
                  <div className="flex gap-1 mt-1">{[t.red, t.yellow, t.green, t.blue, t.magenta, t.cyan].map((c, j) => <span key={j} className="h-1.5 w-3 rounded-full" style={{ background: c ?? t.cursor }} />)}</div>
                </div>
                <div className="flex items-center gap-1 px-1 pt-1 text-[11px] text-fg">{value === k && <Check size={11} strokeWidth={3} className="text-accent" aria-hidden />}{label}</div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function theme(name: string): Record<string, string> {
  const t = TERM_THEMES[name];
  if (t) { const { label: _l, ...colors } = t; return { ...colors, cursorAccent: t.background }; }
  return {
    background: token("term-bg"), foreground: token("fg"), cursor: token("accent"), cursorAccent: token("term-bg"),
    selectionBackground: token("selection"), black: "#1e1e1e", brightBlack: "#6f6f6f",
  };
}

/** Several terminals side by side as tabs, each its own shell (Claude in one, Codex in another…). */
export default function Terminal({ active }: { active: boolean }) {
  const [tabs, setTabs] = useState<{ id: number; tool: Tool | null }[]>([{ id: 1, tool: null }]);
  const [cur, setCur] = useState(1);
  const next = useRef(2);
  const add = () => { const id = next.current++; setTabs((t) => [...t, { id, tool: null }]); setCur(id); };
  const close = (id: number) => setTabs((t) => {
    const rest = t.filter((x) => x.id !== id);
    if (cur === id) setCur(rest[Math.max(0, t.findIndex((x) => x.id === id) - 1)]!.id);
    return rest;
  });
  return (
    <div className={cx("flex-1 min-h-0 flex-col", active ? "flex" : "hidden")}>
      <div role="tablist" aria-label="Terminales" className="flex items-center gap-0.5 h-8 px-2 bg-bg border-b border-line shrink-0">
        {tabs.map((t, i) => (
          <div key={t.id} className={cx("group flex items-center h-6 rounded-z text-xs transition-colors", cur === t.id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg hover:bg-surface")}>
            <button type="button" role="tab" aria-selected={cur === t.id} onClick={() => setCur(t.id)} className="flex items-center gap-1.5 pl-2 pr-1 h-full">
              {t.tool && <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden />}Terminal {i + 1}{t.tool ? ` · ${TOOL_LABEL[t.tool]}` : ""}
            </button>
            {tabs.length > 1 && <button type="button" aria-label={`Cerrar terminal ${i + 1}`} title="Cerrar" onClick={() => close(t.id)} className="mr-1 grid h-4 w-4 place-items-center rounded opacity-50 hover:opacity-100 hover:bg-surface"><X size={11} aria-hidden /></button>}
          </div>
        ))}
        <IconButton icon={Plus} label="Nueva terminal" className="h-6 w-6" onClick={add} />
      </div>
      {tabs.map((t) => <TerminalPane key={t.id} active={active && cur === t.id} first={t.id === 1}
        onRunning={(tool) => setTabs((all) => all.map((x) => (x.id === t.id ? { ...x, tool } : x)))} />)}
    </div>
  );
}

function TerminalPane({ active, first, onRunning }: { active: boolean; first: boolean; onRunning: (t: Tool | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const pty = useRef<number | null>(null);
  const [tool, setTool] = useState<Tool>(() => pref("zinc.term.tool", "claude") as Tool);
  const [model, setModel] = useState(() => pref(`zinc.term.model.${pref("zinc.term.tool", "claude")}`, ""));
  const [running, setRunning] = useState<Tool | null>(null);
  const [scheme, setScheme] = useState(() => pref("zinc.term.theme", "zinc"));
  const schemeRef = useRef(scheme);
  const [cwd, setCwd] = useState<string | null>(null); // a repo folder from the GitHub view; null = the vault
  const cwdRef = useRef<string | null>(null);
  const current = useRef<Channel<string> | null>(null);
  const route = useUi((s) => s.route);
  // A tab opened later must not replay the route that opened the first one (e.g. «Abrir Claude Code»).
  const mountRoute = useRef(first ? null : route);
  useEffect(() => onRunning(running), [running]); // eslint-disable-line react-hooks/exhaustive-deps
  const vaultDir = useData(() => app.platform.vaultDir(), []);

  const spawn = async (dir: string | null = null) => {
    const t = term.current!;
    if (pty.current !== null) await invoke("pty_kill", { id: pty.current }).catch(() => {});
    t.reset();
    const ch = new Channel<string>();
    current.current = ch;
    ch.onmessage = (d) => { if (current.current === ch) t.write(d); };
    pty.current = await invoke<number>("pty_spawn", { cols: t.cols, rows: t.rows, cwd: dir, onData: ch });
    cwdRef.current = dir; setCwd(dir);
    setRunning(null);
  };

  const launch = async (which: Tool = tool, m: string = model, resume = false) => {
    try {
      const cmd = launchCommand(which, m, cwdRef.current ? await app.platform.vaultDir() : undefined, resume);
      if (pty.current === null) await spawn();
      await invoke("pty_write", { id: pty.current, data: `${cmd}\r` });
      setRunning(which);
      term.current?.focus();
    } catch (e) { reportError(e); }
  };

  useEffect(() => {
    const t = new XTerm({
      fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 13.5, lineHeight: 1.2, cursorBlink: true,
      allowProposedApi: true, scrollback: 10000, theme: theme(schemeRef.current),
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    term.current = t; fit.current = f;
    // Ctrl+C copies when there is a selection (otherwise it interrupts, as in any terminal); Ctrl+V pastes.
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || !e.ctrlKey) return true;
      if (e.key === "c" && t.hasSelection()) { void navigator.clipboard.writeText(t.getSelection()); t.clearSelection(); return false; }
      if (e.key === "v") { void navigator.clipboard.readText().then((s) => pty.current !== null && invoke("pty_write", { id: pty.current, data: s })); return false; }
      return true;
    });
    const input = t.onData((d) => { if (pty.current !== null) void invoke("pty_write", { id: pty.current, data: d }).catch(() => {}); });
    const resize = t.onResize(({ cols, rows }) => { if (pty.current !== null) void invoke("pty_resize", { id: pty.current, cols, rows }).catch(() => {}); });
    const ro = new ResizeObserver(() => { if (host.current?.offsetParent) f.fit(); });
    ro.observe(host.current!);
    const onTheme = () => { t.options.theme = theme(schemeRef.current); };
    window.addEventListener("zinc-theme", onTheme);
    f.fit();
    void spawn().catch(reportError);
    return () => {
      ro.disconnect(); input.dispose(); resize.dispose(); window.removeEventListener("zinc-theme", onTheme);
      if (pty.current !== null) void invoke("pty_kill", { id: pty.current });
      t.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (active) { requestAnimationFrame(() => { fit.current?.fit(); term.current?.focus(); }); } }, [active]);
  // The command palette can ask for a tool: «Abrir Claude Code en la terminal».
  useEffect(() => {
    if (route.view !== "terminal" || !active || route === mountRoute.current) return;
    if (route.arg === "claude" || route.arg === "codex") {
      setTool(route.arg);
      void launch(route.arg, pref(`zinc.term.model.${route.arg}`, ""));
    } else if (route.arg === "repo" && route.id) {
      // «Trabajar con IA» from the GitHub view. Already there with the AI running: keep that session.
      if (cwdRef.current === route.id && running) return;
      const dir = route.id;
      void spawn(dir).then(() => launch()).catch(reportError);
    } else if (route.arg === "gh-login") {
      void (async () => {
        if (pty.current === null) await spawn();
        await invoke("pty_write", { id: pty.current, data: "gh auth login --web -h github.com\r" });
        term.current?.focus();
      })().catch(reportError);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  const pickScheme = (v: string) => { setScheme(v); schemeRef.current = v; setPref("zinc.term.theme", v); if (term.current) term.current.options.theme = theme(v); };
  const pickTool = (t: Tool) => { setTool(t); setPref("zinc.term.tool", t); setModel(pref(`zinc.term.model.${t}`, "")); };

  return (
    <div className={cx("flex-1 min-h-0 flex-col bg-[var(--z-term-bg)]", active ? "flex z-view" : "hidden")} style={TERM_THEMES[scheme] ? { background: TERM_THEMES[scheme].background } : undefined}>
      <div className="flex items-center gap-2 h-11 px-3 border-b border-line bg-bg shrink-0">
        <Sparkles size={15} strokeWidth={1.75} className="text-accent" aria-hidden />
        <Segmented value={tool} onChange={pickTool} options={[{ value: "claude", label: "Claude Code" }, { value: "codex", label: "Codex" }]} />
        <ModelPicker tool={tool} value={model} onChange={(m) => { setModel(m); setPref(`zinc.term.model.${tool}`, m); }} />
        <IconButton icon={Play} label={`Iniciar ${TOOL_LABEL[tool]}`} onClick={() => void launch()} className="bg-accent text-accent-fg hover:bg-accent hover:text-accent-fg hover:brightness-110" />
        <IconButton icon={History} label="Continuar un chat anterior (también los de tus otros equipos, si los sincronizas)" onClick={() => void launch(tool, model, true)} />
        {running && <span className="z-fade text-[11px] text-ok flex items-center gap-1 whitespace-nowrap"><span className="h-1.5 w-1.5 rounded-full bg-ok animate-pulse" />{TOOL_LABEL[running]} en marcha</span>}
        <div className="ml-auto flex items-center gap-1">
          {cwd ? (
            <>
              <span className="text-[11px] text-faint truncate max-w-[200px]" title={cwd}>Repositorio: {cwd.split(/[\\/]/).pop()}</span>
              <Button size="sm" onClick={() => void spawn().catch(reportError)}>Volver a la bóveda</Button>
            </>
          ) : <span className="text-[11px] text-faint truncate max-w-[280px]" title={vaultDir.data}>Bóveda: {vaultDir.data}</span>}
          <ThemePicker value={scheme} onChange={pickScheme} />
          <IconButton icon={FolderOpen} label="Abrir la carpeta" onClick={() => { const d = cwd ?? vaultDir.data; if (d) void openPath(d).catch(reportError); }} />
          <IconButton icon={RotateCcw} label="Reiniciar la terminal" onClick={() => void spawn(cwdRef.current).catch(reportError)} />
        </div>
      </div>
      <div ref={host} className="flex-1 min-h-0" onMouseDown={() => term.current?.focus()} />
      <div className="h-7 shrink-0 flex items-center gap-2 px-3 border-t border-line text-[11px] text-faint bg-bg">
        {cwd ? <>Trabajando en <code className="text-muted">{cwd}</code>: la IA cambia el repositorio y sigue guardando notas y tareas en la bóveda. Revisa los cambios en GitHub → Cambios.</> : <>Usa tu suscripción: la IA lee <code className="text-muted">CLAUDE.md</code>/<code className="text-muted">AGENTS.md</code> de la bóveda y guarda sola notas, tareas, proyectos y objetivos, que aparecen en Zinc al instante.</>}
      </div>
    </div>
  );
}
