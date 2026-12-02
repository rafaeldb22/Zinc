// The heart of Zinc 0.2: a real terminal (ConPTY) opened in the vault, where Claude Code or Codex run with
// the user's own subscription. The vault's CLAUDE.md / AGENTS.md teach them to write notes, tasks, projects
// and goals as Markdown; the vault watcher brings those into Zinc as they are written.
import { useEffect, useRef, useState } from "react";
import { invoke, Channel } from "@tauri-apps/api/core";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { FolderOpen, Play, RotateCcw, Sparkles } from "lucide-react";
import { openPath } from "@tauri-apps/plugin-opener";
import { app } from "../../app";
import { useData } from "../hooks";
import { reportError, useUi } from "../store";
import { Button, cx, IconButton, Input, Segmented } from "../kit";
import { token } from "../theme";

type Tool = "claude" | "codex";
const TOOL_LABEL: Record<Tool, string> = { claude: "Claude Code", codex: "Codex" };
// Aliases the CLIs resolve to their current model; no versioned model names in code.
const MODEL_HINTS: Record<Tool, string[]> = { claude: ["opus", "sonnet", "haiku"], codex: [] };

const pref = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const setPref = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

/**
 * The command typed into the shell. Model names are user input: only allow CLI-safe characters.
 * `addDir` (the vault, when working in a repo) gives Claude access to it and, with the env set by pty.rs, its CLAUDE.md.
 */
export function launchCommand(tool: Tool, model: string, addDir?: string): string {
  const m = model.trim();
  if (m && !/^[\w.:-]+$/.test(m)) throw new Error("Nombre de modelo no válido");
  if (addDir && /['\r\n`]/.test(addDir)) throw new Error("Ruta de la bóveda no válida");
  if (tool === "codex") return `codex${m ? ` -m ${m}` : ""}`;
  return `claude${m ? ` --model ${m}` : ""}${addDir ? ` --add-dir '${addDir}'` : ""}`;
}

function theme() {
  return {
    background: token("term-bg"), foreground: token("fg"), cursor: token("accent"), cursorAccent: token("term-bg"),
    selectionBackground: token("selection"), black: "#1e1e1e", brightBlack: "#6f6f6f",
  };
}

export default function Terminal({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const pty = useRef<number | null>(null);
  const [tool, setTool] = useState<Tool>(() => pref("zinc.term.tool", "claude") as Tool);
  const [model, setModel] = useState(() => pref(`zinc.term.model.${pref("zinc.term.tool", "claude")}`, ""));
  const [running, setRunning] = useState<Tool | null>(null);
  const [cwd, setCwd] = useState<string | null>(null); // a repo folder from the GitHub view; null = the vault
  const cwdRef = useRef<string | null>(null);
  const current = useRef<Channel<string> | null>(null);
  const route = useUi((s) => s.route);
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

  const launch = async (which: Tool = tool, m: string = model) => {
    try {
      const cmd = launchCommand(which, m, cwdRef.current ? await app.platform.vaultDir() : undefined);
      if (pty.current === null) await spawn();
      await invoke("pty_write", { id: pty.current, data: `${cmd}\r` });
      setRunning(which);
      term.current?.focus();
    } catch (e) { reportError(e); }
  };

  useEffect(() => {
    const t = new XTerm({
      fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 13.5, lineHeight: 1.2, cursorBlink: true,
      allowProposedApi: true, scrollback: 10000, theme: theme(),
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
    const onTheme = () => { t.options.theme = theme(); };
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
    if (route.view !== "terminal") return;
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

  const pickTool = (t: Tool) => { setTool(t); setPref("zinc.term.tool", t); setModel(pref(`zinc.term.model.${t}`, "")); };

  return (
    <div className={cx("flex-1 min-h-0 flex-col bg-[var(--z-term-bg)]", active ? "flex z-view" : "hidden")}>
      <div className="flex items-center gap-2 h-11 px-3 border-b border-line bg-bg shrink-0">
        <Sparkles size={15} strokeWidth={1.75} className="text-accent" aria-hidden />
        <Segmented value={tool} onChange={pickTool} options={[{ value: "claude", label: "Claude Code" }, { value: "codex", label: "Codex" }]} />
        <label className="flex items-center gap-1.5 text-xs text-muted">
          Modelo
          <Input list={`models-${tool}`} value={model} placeholder="predeterminado" className="w-36 h-6 text-xs"
            onChange={(e) => { setModel(e.target.value); setPref(`zinc.term.model.${tool}`, e.target.value); }}
            onKeyDown={(e) => { if (e.key === "Enter") void launch(); }} />
          <datalist id={`models-${tool}`}>{MODEL_HINTS[tool].map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <Button size="sm" variant="primary" icon={Play} onClick={() => void launch()}>Iniciar {TOOL_LABEL[tool]}</Button>
        {running && <span className="z-fade text-[11px] text-ok flex items-center gap-1 whitespace-nowrap"><span className="h-1.5 w-1.5 rounded-full bg-ok animate-pulse" />{TOOL_LABEL[running]} en marcha</span>}
        <div className="ml-auto flex items-center gap-1">
          {cwd ? (
            <>
              <span className="text-[11px] text-faint truncate max-w-[200px]" title={cwd}>Repositorio: {cwd.split(/[\\/]/).pop()}</span>
              <Button size="sm" onClick={() => void spawn().catch(reportError)}>Volver a la bóveda</Button>
            </>
          ) : <span className="text-[11px] text-faint truncate max-w-[280px]" title={vaultDir.data}>Bóveda: {vaultDir.data}</span>}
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
