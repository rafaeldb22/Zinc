// Custom title bar, like Oganesson's: drag to move, double-click to maximize, own window buttons,
// dimmed when the window loses focus. The window has no native decorations (tauri.conf.json).
import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { ChevronLeft, ChevronRight, Copy, Download, Minus, PanelRight, Search, Square, X } from "lucide-react";
import { cx, confirmDialog, IconButton } from "./kit";
import { reportError, useUi } from "./store";
import { Notifications } from "./shell";

function WinButton({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={cx("h-9 w-[46px] grid place-items-center text-muted transition-colors duration-150",
        danger ? "hover:bg-[#e81123] hover:text-white" : "hover:bg-surface-2 hover:text-fg")}>
      {children}
    </button>
  );
}

const UPDATE_EVERY = 6 * 3600_000;

/** Checks GitHub Releases (latest.json) and offers a one-click update. */
function UpdateButton() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    const run = () => check().then(setUpdate, (e) => console.warn("No se pudo comprobar si hay actualizaciones", e));
    void run();
    const t = setInterval(run, UPDATE_EVERY);
    return () => clearInterval(t);
  }, []);
  if (!update) return null;
  const install = async () => {
    if (!(await confirmDialog(`Hay una versión nueva de Zinc (${update.version}). ¿Descargar e instalar ahora?`, {
      confirmText: "Actualizar", danger: false, detail: update.body ? `Novedades:\n${update.body}` : "Zinc se reiniciará al terminar.",
    }))) return;
    try {
      let total = 0, got = 0;
      setProgress(0);
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        if (e.event === "Progress") { got += e.data.chunkLength; if (total) setProgress(Math.round((got / total) * 100)); }
      });
      await relaunch();
    } catch (e) { setProgress(null); reportError(e); }
  };
  return (
    <button type="button" onClick={() => void install()} disabled={progress !== null}
      className="z-press z-fade flex items-center gap-1.5 h-6 px-2.5 mr-1 rounded-full bg-accent text-accent-fg text-[12px] font-medium">
      <Download size={13} strokeWidth={2} aria-hidden />
      {progress === null ? `Actualizar a ${update.version}` : `Descargando… ${progress}%`}
    </button>
  );
}

export function TitleBar() {
  const { back, forward, goBack, goForward, setPalette, rightPanel, toggleRight } = useUi();
  const [max, setMax] = useState(false);
  const [focused, setFocused] = useState(true);
  useEffect(() => {
    const w = getCurrentWindow();
    void w.isMaximized().then(setMax);
    const offs = [w.onResized(() => void w.isMaximized().then(setMax)), w.onFocusChanged((e) => setFocused(e.payload))];
    return () => { offs.forEach((p) => void p.then((f) => f())); };
  }, []);
  const w = getCurrentWindow();
  return (
    <header data-tauri-drag-region data-blur={focused ? undefined : ""} className="z-titlebar flex items-center h-9 shrink-0 bg-titlebar border-b border-line select-none">
      <div data-tauri-drag-region className="flex items-center gap-2 pl-3 pr-2">
        <img src="/zinc.svg" alt="" className="z-logo h-4 w-4 pointer-events-none" />
        {/* A slow wave across the name, like Oganesson's title: each letter a little behind the previous one. */}
        <span data-tauri-drag-region aria-label="Zinc" className="z-wave text-[12.5px] font-semibold tracking-wide text-fg">
          {[..."Zinc"].map((c, i) => <span key={i} aria-hidden style={{ animationDelay: `${i * -0.45}s` }}>{c}</span>)}
        </span>
      </div>
      <IconButton icon={ChevronLeft} label="Atrás (Alt+←)" disabled={!back.length} onClick={goBack} className="h-6 w-6" />
      <IconButton icon={ChevronRight} label="Adelante (Alt+→)" disabled={!forward.length} onClick={goForward} className="h-6 w-6" />
      <div data-tauri-drag-region className="flex-1 h-full flex items-center justify-center">
        <button type="button" onClick={() => setPalette(true)}
          className="z-press flex items-center gap-2 h-6 w-[min(420px,42vw)] px-2.5 rounded-md bg-surface/70 border border-line text-faint text-[12px] hover:text-muted hover:border-accent/50">
          <Search size={13} strokeWidth={1.75} aria-hidden /> Buscar o ejecutar un comando
          <kbd className="ml-auto text-[10.5px]">Ctrl K</kbd>
        </button>
      </div>
      <UpdateButton />
      <Notifications />
      <IconButton icon={PanelRight} label="Panel contextual (Ctrl+.)" active={rightPanel} onClick={toggleRight} />
      <div className="w-2" />
      <WinButton label="Minimizar" onClick={() => void w.minimize()}><Minus size={15} strokeWidth={1.75} /></WinButton>
      <WinButton label={max ? "Restaurar" : "Maximizar"} onClick={() => void w.toggleMaximize()}>
        {max ? <Copy size={12} strokeWidth={1.75} className="-scale-x-100" /> : <Square size={12} strokeWidth={1.75} />}
      </WinButton>
      <WinButton label="Cerrar" danger onClick={() => void w.close()}><X size={16} strokeWidth={1.75} /></WinButton>
    </header>
  );
}
