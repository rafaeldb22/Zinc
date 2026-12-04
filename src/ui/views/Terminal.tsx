// The heart of Zinc 0.2: a real terminal (ConPTY) opened in the vault, where Claude Code or Codex run with
// the user's own subscription. The vault's CLAUDE.md / AGENTS.md teach them to write notes, tasks, projects
// and goals as Markdown; the vault watcher brings those into Zinc as they are written.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { invoke, Channel } from "@tauri-apps/api/core";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Check, ChevronDown, Cpu, FolderOpen, History, Palette, Play, Plus, RotateCcw, Sparkles, Users, X } from "lucide-react";
import { openPath } from "@tauri-apps/plugin-opener";
import { app } from "../../app";
import { useData } from "../hooks";
import { reportError, useUi } from "../store";
import { Button, cx, IconButton, Input, Modal, Segmented, TextArea, Toggle } from "../kit";
import { listAutomations, updateAutomation } from "../../automations/engine";
import { token } from "../theme";
import { BOARD, completedRoles, teamTasks, type Effort } from "../../core/teamDispatch";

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
export function launchCommand(tool: Tool, model: string, addDir?: string, resume = false, prompt?: string, effort?: Effort): string {
  const m = model.trim();
  if (m && !/^[\w.:-]+$/.test(m)) throw new Error("Nombre de modelo no válido");
  if (addDir && /['\r\n`]/.test(addDir)) throw new Error("Ruta de la bóveda no válida");
  // Resume opens each CLI's own picker of past conversations (synced ones included).
  // --no-daemon: the npm build of Codex has no "complete local package" for the shared background server and fails to start.
  if (effort && !["low", "medium", "high"].includes(effort)) throw new Error("Nivel de IA no válido");
  const first = prompt ? ` ${psQuote(prompt)}` : ""; // the opening message of an AI team member
  if (tool === "codex") return `codex${resume ? " resume" : ""} --no-daemon${effort ? " -c model_reasoning_effort=" + effort : ""}${m ? ` -m ${m}` : ""}${first}`;
  // The env var (set by pty.rs) points to Zinc's settings: a status line that records the plan limits for Home.
  return `claude${resume ? " --resume" : ""}${m ? ` --model ${m}` : ""}${addDir ? ` --add-dir '${addDir}'` : ""}${effort ? " --effort " + effort : ""} --settings $env:ZINC_CLAUDE_SETTINGS${first}`;
}

/** One PowerShell argument, literal: single quotes (PowerShell also treats curly ones as quotes) are doubled, line breaks flattened. */
export const psQuote = (t: string) => `'${t.replace(/[\u0000-\u001f]+/g, " ").replace(/['\u2018\u2019\u201a\u201b]/g, "''")}'`;

// ---------- AI team: several CLIs in their own tabs, each with a role, coordinating through one vault note ----------
type RoleId = "coordinador" | "programador" | "revisor" | "organizador";
export const ROLES: { id: RoleId; name: string; desc: string; tool: Tool; brief: string }[] = [
  { id: "coordinador", name: "Coordinador", desc: "Divide el objetivo en tareas y las reparte", tool: "claude",
    brief: "Eres el COORDINADOR. Divide el objetivo en tareas pequeñas en Tareas/ (formato de CLAUDE.md) con `asignada:` Programador, Revisor u Organizador, y apúntalas en el tablero. Vuelve a mirarlo a menudo, reparte lo nuevo y avisa al usuario cuando todo esté hecho. No programes tú." },
  { id: "programador", name: "Programador", desc: "Hace las tareas que le asignan", tool: "claude",
    brief: "Eres el PROGRAMADOR. Coge las tareas con `asignada: Programador`, ponlas `estado: en curso`, hazlas, ponlas `en espera` para que las revise el Revisor y anota en el tablero qué hiciste y qué archivos tocaste." },
  { id: "revisor", name: "Revisor", desc: "Revisa y prueba lo que hacen los demás", tool: "codex",
    brief: "Eres el REVISOR. Revisa las tareas en `en espera` del Programador: lee el cambio y pruébalo (tests, compilación). Si está bien, márcala `hecha`; si no, devuélvela a `pendiente` con lo que falla escrito en la tarea y en el tablero." },
  { id: "organizador", name: "Organizador", desc: "Guarda el conocimiento y ordena la bóveda", tool: "claude",
    brief: "Eres el ORGANIZADOR. Guarda en notas las decisiones del equipo, ponles nivel, ↑ [[Padre]] y ## Mapa según CLAUDE.md, enlaza ideas y apunta en el Registro del plan de trabajo del proyecto lo que el equipo termine." },
];

export function teamPrompt(role: RoleId, goal: string, members: string[], teamId = ""): string {
  const r = ROLES.find((x) => x.id === role)!;
  return [
    `Trabajas en un equipo de IAs, cada una en su pestaña de la terminal de Zinc: ${members.join(", ")}.`,
    `Objetivo del equipo: ${goal.trim() || (role === "coordinador" ? "pregúntaselo al usuario" : "lo que el Coordinador reparta")}.`,
    r.brief,
    role === "coordinador"
      ? `Elige esfuerzo low para fichas sencillas, medium para habituales o high para complejas. Para cada encargo publica en el tablero una línea como: - zinc-nivel ${teamId} medium {"id":"id-unico","rol":"programador","tarea":"Tareas/Ficha.md"}. Usa un id distinto por encargo y uno de los roles activos programador, revisor u organizador.`
      : "",
    "Los encargos con nivel los ejecuta la terminal dedicada al abrir la ficha desde la pestaña del rol. Espera su entrega para evitar duplicar trabajo.",
    "Os coordináis por la nota «Tablero del equipo» de Notas/ (créala si no existe, como subtema del proyecto del objetivo): léela antes de empezar algo, apúntate en lo que coges y no toques lo que otro tiene en curso.",
    `Identificador del equipo: ${teamId}. Inclúyelo en cada mensaje del tablero y atiende solo mensajes de este equipo dirigidos a tu rol. Escribe ahí preguntas y respuestas con remitente, destinatario y ficha.` ,
    role === "coordinador"
      ? `Tras repartir, consulta el tablero cada 30 segundos mientras haya encargos activos. Lee las entregas incluidas las líneas zinc-fin. Si su archivo de salida aún no existe, búscalo en la siguiente consulta. Busca también en Notas/ los archivos que empiezan por Salida ${teamId} y lee los que correspondan a la entrega. Contrasta sus resultados y evidencias con las fichas y archivos modificados. Responde con tu revisión o pide correcciones en el tablero.`
      : "Al terminar cada encargo, escribe una entrega dirigida al Coordinador indicando ficha, resultado, archivos, comprobaciones y salida pertinente de tu terminal. Omite secretos y datos privados. Cierra la entrega con una línea literal - zinc-entrega EQUIPO ROL , sustituyendo EQUIPO por el identificador de tu equipo y ROL por tu rol en minúsculas. Escribe la línea solo después de guardar la evidencia. Si esperas una respuesta o un encargo, consulta el tablero cada 30 segundos hasta 20 veces.",
  ].filter(Boolean).join(" ");
}

interface Start { tool: Tool; model: string; prompt: string; label: string; teamId: string; role: RoleId; effort?: Effort; assignment?: string; shared?: boolean; mixed?: boolean; workers?: number }

export function sharedTeamCommand(start: Pick<Start, "teamId" | "workers" | "mixed">, which: Tool, m: string, prompt: string): string {
  const session = "zinc-" + start.teamId;
  if (!/^zinc-[a-f0-9-]{36}$/.test(session)) throw new Error("Sesión de equipo no válida");
  const config = start.mixed ? " --mcp-config $env:ZINC_TEAM_MCP" : "";
  const lead = which === "codex" ? launchCommand("codex", m, undefined, false, prompt) : launchCommand("claude", m).replace(" --settings", " --teammate-mode tmux" + config + " --settings") + " " + psQuote(prompt);
  const splits = which === "codex" ? Array.from({ length: start.workers ?? 0 }, () => "& $mux split-window -d -t " + session + "; if ($LASTEXITCODE) { throw 'No se pudo dividir el panel' }; & $mux select-layout -t " + session + " tiled; ").join("") : "";
  const setup = start.mixed
    ? "$env:ZINC_TEAM_MCP = Join-Path $env:TEMP '" + session + ".json'; [IO.File]::WriteAllText($env:ZINC_TEAM_MCP, " +
      psQuote(JSON.stringify({ mcpServers: { codex: { command: "powershell.exe", args: ["-NoProfile", "-Command", "npx.cmd --yes --package=@openai/codex@0.115.0 codex mcp-server"] } } })) + "); "
    : "";
  return "$mux = (Get-Command tmux.exe -ErrorAction SilentlyContinue).Source; if (!$mux) { $mux = Join-Path $env:LOCALAPPDATA 'Zinc/tools/psmux-3.4.0/tmux.exe' }; " +
    "if (!(Test-Path $mux)) { throw 'Instala psmux para abrir un equipo con paneles' }; " +
    "$env:PATH = (Split-Path $mux) + ';' + (Join-Path $env:APPDATA 'npm') + ';' + $env:PATH; $env:CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS = '1'; " + setup +
    "& $mux new-session -d -s " + session + "; if ($LASTEXITCODE) { throw 'No se pudo abrir la sesión' }; try { " + splits +
    "& $mux send-keys -t " + session + " -l " + psQuote(lead) + "; if ($LASTEXITCODE) { throw 'No se pudo iniciar el coordinador' }; " +
    "& $mux send-keys -t " + session + " Enter; & $mux attach-session -t " + session +
    " } finally { & $mux kill-session -t " + session + (start.mixed ? "; Remove-Item -LiteralPath $env:ZINC_TEAM_MCP -ErrorAction SilentlyContinue" : "") + " }";
}

/** «Equipo de IA»: pick roles and a goal; each member opens in its own tab. Also switches the background organiser. */
function TeamButton({ onLaunch }: { onLaunch: (members: Start[]) => void }) {
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState("");
  const [codexOnly, setCodexOnly] = useState(true);
  const [cfg, setCfg] = useState<Record<RoleId, { on: boolean; tool: Tool }>>(() => {
    const base = Object.fromEntries(ROLES.map((r) => [r.id, { on: r.id !== "organizador", tool: r.tool }])) as Record<RoleId, { on: boolean; tool: Tool }>;
    try { return { ...base, ...JSON.parse(pref("zinc.team", "{}")) }; } catch { return base; }
  });
  const save = (c: typeof cfg) => { setCfg(c); setPref("zinc.team", JSON.stringify(c)); };
  const organiser = useData(async () => (await listAutomations(app.db)).find((a) => a.kind === "graph_organize") ?? null, ["automations"]);
  const chosen = ROLES.filter((r) => r.id !== "coordinador" && cfg[r.id].on);
  const launch = () => {
    const teamId = crypto.randomUUID();
    const mixed = !codexOnly && chosen.some(r => cfg[r.id].tool === "codex");
    const roles = chosen.map(r => r.name + " (" + TOOL_LABEL[codexOnly ? "codex" : cfg[r.id].tool] + ")").join(", ");
    const prompt = [
      "Eres el coordinador. Antes de crear trabajadores pregunta al usuario qué modelos priorizar: eficientes, normales o exigentes. Espera su respuesta y elige un modelo disponible por encargo según su preferencia.",
      codexOnly ? "La sesión tmux ya tiene un panel PowerShell por trabajador en el orden de los roles. Descubre sus identificadores con tmux list-panes. Tras conocer la prioridad, inicia un codex interactivo con el modelo elegido en cada panel mediante tmux send-keys -l y Enter por separado. Asigna el rol y la tarea. Usa esos mismos paneles para comunicar cambios inmediatamente. Lee los resultados con capture-pane. Indica a cada trabajador que envíe dudas y entregas al panel del coordinador con send-keys. Consulta al usuario antes de cualquier acción que requiera confirmación y conserva los controles de permisos." :
      "Crea un Agent Team real con un compañero por rol en un panel tmux. Usa SendMessage para encargos, cambios y entregas. Cada compañero te comunicará sus dudas o decisiones pendientes. Tú preguntas al usuario y transmites su respuesta. Respeta las aprobaciones de las herramientas.",
      "Roles: " + roles + (mixed ? ". Para los roles Codex, el compañero del panel delega mediante MCP codex y continúa el mismo hilo con codex-reply." : ""),
      goal.trim() ? "Objetivo: " + goal.trim() : "Pregunta también el objetivo al usuario.",
    ].join(" ");
    const tool = codexOnly ? "codex" : "claude";
    onLaunch([{ tool, model: pref("zinc.term.model." + tool, ""), prompt, label: "Equipo de IA", teamId, role: "coordinador", shared: true, mixed, workers: chosen.length }]);
    setOpen(false);
  };
  const org = organiser.data;
  return (
    <>
      <Button size="sm" variant={open ? "primary" : "ghost"} icon={Users} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className="h-6">Equipo de IA</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Equipo de IA">
        <div className="flex flex-col gap-2.5">
          <Segmented value={codexOnly ? "codex" : "claude"} onChange={v => setCodexOnly(v === "codex")} options={[{ value: "codex", label: "Solo Codex" }, { value: "claude", label: "Coordina Claude" }]} />
          <p className="text-xs text-muted">El coordinador abre una sesión con paneles y te pregunta qué modelos priorizar. Elige los trabajadores.</p>
          <TextArea rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="¿En qué tiene que trabajar el equipo? (opcional: si lo dejas vacío, el Coordinador te lo pregunta)" aria-label="Objetivo del equipo" className="text-xs" />
          <div className="flex flex-col gap-1">
            {ROLES.filter(r => r.id !== "coordinador").map((r, i) => (
              <div key={r.id} style={{ animationDelay: `${i * 30}ms` }} className={cx("z-fade flex items-center gap-2 rounded-[4px] px-1.5 py-1 transition-colors", cfg[r.id].on ? "bg-accent/10" : "opacity-70")}>
                <input type="checkbox" className="accent-[var(--z-accent)]" checked={cfg[r.id].on} aria-label={r.name} onChange={(e) => save({ ...cfg, [r.id]: { ...cfg[r.id], on: e.target.checked } })} />
                <span className="flex-1 min-w-0"><span className="block text-xs font-medium text-fg">{r.name}</span><span className="block text-[11px] text-faint truncate">{r.desc}</span></span>
                {codexOnly ? <span className="text-xs text-muted">Codex</span> : <Segmented value={cfg[r.id].tool} onChange={(t) => save({ ...cfg, [r.id]: { ...cfg[r.id], tool: t } })} options={[{ value: "claude", label: "Claude" }, { value: "codex", label: "Codex" }]} />}
              </div>
            ))}
          </div>
          <Button size="sm" variant="primary" icon={Play} disabled={!chosen.length} onClick={launch}>Abrir terminal de equipo</Button>
          <div className="border-t border-line pt-2 text-xs">
            <Toggle checked={!!org?.enabled && !!org.allow_ai} disabled={!org}
              onChange={(v) => { if (org) void updateAutomation(app.db, org.id, v ? { enabled: true, allowAi: true } : { enabled: false }).catch(reportError); }}
              label={<span><span className="font-medium text-fg">Organizador de fondo</span><span className="block text-[11px] text-faint">Cada 30 min, con la IA gratuita (Ollama o Gemini), coloca en el grafo las notas que no tienen nivel. Informe en Automatizaciones.</span></span>} />
          </div>
        </div>
      </Modal>
    </>
  );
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
  const [tabs, setTabs] = useState<{ id: number; tool: Tool | null; start?: Start }[]>([{ id: 1, tool: null }]);
  const [cur, setCur] = useState(1);
  const [board, setBoard] = useState("");
  const hasTeam = tabs.some((tab) => tab.start && !tab.start.shared);
  useEffect(() => {
    if (!hasTeam) return;
    let active = true;
    async function readBoard() {
      try {
        const content = await app.platform.vaultRead(BOARD);
        if (active) setBoard(content);
      } catch {
        if (active) setBoard("");
      }
    }
    void readBoard();
    const timer = setInterval(() => void readBoard(), 5000);
    return () => { active = false; clearInterval(timer); };
  }, [hasTeam]);
  const launched = useRef(new Set<string>());
  const next = useRef(tabs.length + 1);
  const add = () => { const id = next.current++; setTabs((t) => [...t, { id, tool: null }]); setCur(id); };
  const team = (members: Start[]) => {
    const fresh = members.map((start) => ({ id: next.current++, tool: null, start }));
    setTabs((t) => [...t, ...fresh]); setCur(fresh[0]!.id);
  };
  const close = (id: number) => setTabs((t) => {
    const rest = t.filter((x) => x.id !== id);
    if (cur === id) setCur(rest[Math.max(0, t.findIndex((x) => x.id === id) - 1)]!.id);
    return rest;
  });
  return (
    <div className={cx("flex-1 min-h-0 flex-col", active ? "flex" : "hidden")} onKeyDownCapture={(e) => {
      if (!active || tabs.length < 2 || e.key !== "Tab" || !e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      setCur((id) => {
        const index = tabs.findIndex((tab) => tab.id === id);
        return tabs[(index + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length]!.id;
      });
    }}>
      <div role="tablist" aria-label="Terminales" className="flex items-center gap-0.5 h-8 px-2 bg-bg border-b border-line shrink-0">
        {tabs.map((t, i) => (
          <div key={t.id} className={cx("group flex items-center h-6 rounded-z text-xs transition-colors", cur === t.id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg hover:bg-surface")}>
            <button type="button" role="tab" aria-selected={cur === t.id} onClick={() => setCur(t.id)} className="flex items-center gap-1.5 pl-2 pr-1 h-full">
              {t.tool && <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden />}{t.start?.label ?? `Terminal ${i + 1}`}{t.tool ? ` · ${TOOL_LABEL[t.tool]}` : ""}
            </button>
            {tabs.length > 1 && <button type="button" aria-label={`Cerrar terminal ${i + 1}`} title="Cerrar" onClick={() => close(t.id)} className="mr-1 grid h-4 w-4 place-items-center rounded opacity-50 hover:opacity-100 hover:bg-surface"><X size={11} aria-hidden /></button>}
          </div>
        ))}
        <IconButton icon={Plus} label="Nueva terminal" className="h-6 w-6" onClick={add} />
        <div className="ml-auto"><TeamButton onLaunch={team} /></div>
      </div>
      {tabs.filter((t) => t.id === cur && t.start?.role === "coordinador").map(({ id, start }) => {
        const deliveries = completedRoles(board, start!.teamId);
        return deliveries.length > 0 && <p key={id} role="status" className="px-3 py-1 text-xs text-muted">
          Entregas en el tablero: {ROLES.filter((role) => deliveries.includes(role.id)).map((role) => role.name).join(", ")}
        </p>;
      })}
      {tabs.filter(t => t.id === cur && t.start && !t.start.assignment).map(t => {
        const member = t.start!;
        return teamTasks(board, member.teamId).filter(row => row.rol === member.role && !launched.current.has(member.teamId + "/" + row.id)).map(row =>
          <Button key={row.id} size="sm" onClick={() => {
            const key = member.teamId + "/" + row.id;
            if (launched.current.has(key)) return;
            launched.current.add(key);
            team([{ ...member, assignment: row.id, effort: row.effort, label: row.tarea.slice(7, -3),
              prompt: `Trabaja exclusivamente en la ficha ${JSON.stringify(row.tarea)} como ${row.rol} del equipo ${member.teamId}. Guarda el resultado y la evidencia en la ficha. Finaliza añadiendo al Tablero del equipo una línea literal: - zinc-fin ${member.teamId} ${row.id}` }]);
          }}>Abrir {row.tarea.slice(7, -3)} · {row.effort} y compartir la salida al terminar</Button>);
      })}
      {tabs.map((t) => <TerminalPane delivered={!!t.start?.assignment && board.split(/\r?\n/).includes(`- zinc-fin ${t.start.teamId} ${t.start.assignment}`)} key={t.id} active={active && cur === t.id} first={t.id === 1} start={t.start}
        onRunning={(tool) => setTabs((all) => all.map((x) => (x.id === t.id ? { ...x, tool } : x)))} />)}
    </div>
  );
}

function TerminalPane({ active, first, start, onRunning, delivered }: { delivered: boolean; active: boolean; first: boolean; start?: Start; onRunning: (t: Tool | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const pty = useRef<number | null>(null);
  const [tool, setTool] = useState<Tool>(() => pref("zinc.term.tool", "claude") as Tool);
  const [model, setModel] = useState(() => pref(`zinc.term.model.${pref("zinc.term.tool", "claude")}`, ""));
  const [running, setRunning] = useState<Tool | null>(null);
  const [output, setOutput] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  function terminalOutput() {
    const terminal = term.current;
    if (!terminal) return;
    const buffer = terminal.buffer.active;
    const lines: string[] = [];
    for (let i = Math.max(0, buffer.length - 200); i < buffer.length; i++) {
      lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
    }
    return lines.join("\n").trim().slice(-16000);
  }
  function previewOutput() {
    setOutput((term.current?.getSelection() || terminalOutput() || "").slice(-16000));
  }
  const [deliveryAttempt, retryDelivery] = useState(0);
  const [deliveryFailed, setDeliveryFailed] = useState(false);
  useEffect(() => {
    if (!delivered || !start?.assignment) return;
    const snapshot = terminalOutput();
    if (!snapshot) { setDeliveryFailed(true); return; }
    const title = `Salida ${start.teamId} ${start.role} ${start.assignment}`;
    const excerpt = snapshot.split(/\r?\n/).map(line => "    " + line).join("\n");
    void app.platform.vaultWrite(`Notas/${title}.md`, `# ${title}\n\nFicha: ${start.label}\n\n${excerpt}\n`)
      .then(() => setDeliveryFailed(false)).catch(error => { setDeliveryFailed(true); reportError(error); });
  }, [delivered, start, deliveryAttempt]);
  function retryOutput() {
    retryDelivery(i => i + 1);
  }
  async function shareOutput() {
    if (!start || !output?.trim() || sharing) return;
    setSharing(true);
    try {
      const title = `Salida ${start.teamId} ${start.role} ${crypto.randomUUID()}`;
      const excerpt = output.trim().split(/\r?\n/).map((line) => "    " + line).join("\n");
      await app.platform.vaultWrite(`Notas/${title}.md`, `# ${title}\n\nSalida compartida de la terminal de ${start.label}.\n\n${excerpt}\n`);
      setOutput(null);
    } catch (error) { reportError(error); }
    finally { setSharing(false); }
  }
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

  const launch = async (which: Tool = tool, m: string = model, resume = false, prompt?: string) => {
    try {
      let cmd = launchCommand(which, m, cwdRef.current ? await app.platform.vaultDir() : undefined, resume, prompt, start?.effort);
      if (start?.shared && prompt) {
        cmd = sharedTeamCommand(start, which, m, prompt);
      }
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
    void spawn().then(() => start && launch(start.tool, start.model, false, start.prompt)).catch(reportError);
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
      {start && start.role !== "coordinador" && <div className="px-3 py-1 border-b border-line">
        {deliveryFailed && <Button size="sm" onClick={retryOutput}>Reintentar entrega de salida</Button>}
        <Button size="sm" onClick={previewOutput}>Compartir salida con Coordinador</Button>
      </div>}
      <Modal open={output !== null} onClose={() => { if (!sharing) setOutput(null); }} title="Compartir salida con Coordinador">
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted">Revisa el texto antes de guardarlo en la bóveda. Quita datos privados y conserva la salida de esta entrega.</p>
          <TextArea rows={10} aria-label="Salida de terminal" value={output ?? ""} readOnly={sharing} onChange={(event) => setOutput(event.target.value)} />
          <Button size="sm" variant="primary" disabled={sharing || !output?.trim()} onClick={() => void shareOutput()}>Compartir</Button>
        </div>
      </Modal>
      <div ref={host} className="flex-1 min-h-0" onMouseDown={() => term.current?.focus()} />
      <div className="h-7 shrink-0 flex items-center gap-2 px-3 border-t border-line text-[11px] text-faint bg-bg">
        {cwd ? <>Trabajando en <code className="text-muted">{cwd}</code>: la IA cambia el repositorio y sigue guardando notas y tareas en la bóveda. Revisa los cambios en GitHub → Cambios.</> : <>Usa tu suscripción: la IA lee <code className="text-muted">CLAUDE.md</code>/<code className="text-muted">AGENTS.md</code> de la bóveda y guarda sola notas, tareas, proyectos y objetivos, que aparecen en Zinc al instante.</>}
      </div>
    </div>
  );
}
