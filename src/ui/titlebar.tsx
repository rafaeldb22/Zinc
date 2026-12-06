// Custom title bar, like Oganesson's: drag to move, double-click to maximize, own window buttons,
// dimmed when the window loses focus. The window has no native decorations (tauri.conf.json).
import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ChevronLeft, ChevronRight, Copy, Minus, MicOff, PanelRight, Search, Square, X } from "lucide-react";
import { cx, IconButton } from "./kit";
import { useUi } from "./store";
import { Notifications } from "./shell";
import { UpdateButton } from "./updates";

function WinButton({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={cx("h-9 w-[46px] grid place-items-center text-muted transition-colors duration-150",
        danger ? "hover:bg-[#e81123] hover:text-white" : "hover:bg-surface-2 hover:text-fg")}>
      {children}
    </button>
  );
}


/** Permanent while the microphone is open for «Llamar» / «Ok Jarvis», in every view: where it is and a one-click off switch. */
function MicIndicator() {
  const listening = useUi((s) => s.listening), go = useUi((s) => s.go), off = useUi((s) => s.requestListenOff);
  if (listening === "off") return null;
  const what = listening === "wake" ? "esperando «Ok Jarvis»" : "llamada";
  return (
    <div className="flex items-center gap-1 mr-1 rounded-full border border-danger/50 bg-danger/10 pl-2">
      <button type="button" onClick={() => go({ view: "voice" })} aria-label={`Micrófono abierto (${what}): ir a Voz`} title="Micrófono abierto: ir a Voz" className="flex items-center gap-1.5 text-[11px] text-fg">
        <span className="h-2 w-2 rounded-full bg-danger z-rec" aria-hidden />Micrófono abierto
      </button>
      <IconButton icon={MicOff} label="Apagar el micrófono" onClick={off} className="h-6 w-6 text-danger" />
    </div>
  );
}

/** Checks GitHub Releases (latest.json) and offers a one-click update. */
export function TitleBar() {
  const { back, forward, goBack, goForward, go, setPalette, rightPanel, toggleRight } = useUi();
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
        <button type="button" aria-label="Ir a Inicio" title="Inicio" onClick={() => go({ view: "home" })} className="z-press grid place-items-center rounded hover:bg-surface-2">
          <img src="/zinc.svg" alt="" className="z-logo h-4 w-4 pointer-events-none" />
        </button>
        {/* A slow wave across the name, like Oganesson's title: each letter a little behind the previous one. */}
        <span data-tauri-drag-region aria-label="Zinc" className="z-wave text-[12.5px] font-semibold tracking-wide text-fg">
          {[..."Zinc"].map((c, i) => <span key={i} aria-hidden style={{ animationDelay: `${i * -0.45}s` }}>{c}</span>)}
        </span>
      </div>
      <IconButton icon={ChevronLeft} label="Atrás (Alt+←)" disabled={!back.length} onClick={goBack} className="h-6 w-6" />
      <IconButton icon={ChevronRight} label="Adelante (Alt+→)" disabled={!forward.length} onClick={goForward} className="h-6 w-6" />
      <div data-tauri-drag-region className="flex-1 h-full flex items-center justify-center">
        <button type="button" onClick={() => setPalette(true)}
          className="z-press flex items-center gap-2 h-6 w-[min(420px,42vw)] px-2.5 rounded-full bg-surface/70 border border-line-control text-faint text-[12px] hover:text-muted hover:border-accent/50">
          <Search size={13} strokeWidth={1.75} aria-hidden /> Buscar o ejecutar un comando
          <kbd className="ml-auto text-[10.5px]">Ctrl K</kbd>
        </button>
      </div>
      <MicIndicator />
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
