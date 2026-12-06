import { lazy, Suspense, useEffect, useState } from "react";
import { boot } from "../app";
import { Sidebar, RightPanelHost, CommandPalette, QuickCapture, GlobalHotkeys } from "./shell";
import { TitleBar } from "./titlebar";
import Terminal from "./views/Terminal";
import { UpdatePrompt } from "./updates";
import { Toaster, Button, cx } from "./kit";
import { listen } from "@tauri-apps/api/event";
import { useUi, type View } from "./store";
import { listenForDrops } from "./importer";
import "./piper"; // registers the local voice engine for every view that speaks

const views: Record<Exclude<View, "terminal">, React.LazyExoticComponent<React.ComponentType>> = {
  voice: lazy(() => import("./views/Voice")),
  home: lazy(() => import("./views/Home")),
  inbox: lazy(() => import("./views/Inbox")),
  brain: lazy(() => import("./views/Brain")),
  graph: lazy(() => import("./views/Graph")),
  library: lazy(() => import("./views/Library")),
  notes: lazy(() => import("./views/Notes")),
  calendar: lazy(() => import("./views/Calendar")),
  tasks: lazy(() => import("./views/Tasks")),
  projects: lazy(() => import("./views/Projects")),
  goals: lazy(() => import("./views/Goals")),
  github: lazy(() => import("./views/GitHub")),
  assistant: lazy(() => import("./views/Assistant")),
  automations: lazy(() => import("./views/Automations")),
  integrations: lazy(() => import("./views/Integrations")),
  stats: lazy(() => import("./views/Stats")),
  settings: lazy(() => import("./views/Settings")),
};
const Onboarding = lazy(() => import("./views/Onboarding"));
let booting: ReturnType<typeof boot> | null = null;

export function App() {
  const [state, setState] = useState<"loading" | "ready" | "onboarding" | { error: string }>("loading");
  const view = useUi((s) => s.route.view);
  // «Llamar» / «Ok Jarvis» keep going out of sight only if the user allowed it (background switch).
  const voiceAlive = useUi((s) => s.route.view === "voice" || (s.listening !== "off" && s.keepListening));
  // One boot at a time: StrictMode runs effects twice in dev; a failed boot is cleared so «Reintentar» runs it again.
  const start = () => (booting ??= boot().catch((e: unknown) => { booting = null; throw e; })).then((r) => setState(r.firstRun ? "onboarding" : "ready"), (e) => setState({ error: e instanceof Error ? e.message : String(e) }));
  useEffect(() => { void start(); }, []);
  useEffect(() => {
    if (state !== "ready") return;
    let off: (() => void) | undefined;
    listenForDrops().then((f) => { off = f; }, () => {});
    let offMic: (() => void) | undefined; // tray entry «Micrófono abierto: apagar»
    void listen("zinc-mic-off", () => useUi.getState().requestListenOff()).then((f) => { offMic = f; }, () => {});
    return () => { off?.(); offMic?.(); };
  }, [state]);

  if (state === "loading") return <div className="h-full flex flex-col"><TitleBar /><div className="flex-1 grid place-items-center text-muted z-fade">Abriendo Zinc…</div></div>;
  if (typeof state === "object") return (
    <div className="h-full grid place-items-center p-8">
      <div className="max-w-lg space-y-3">
        <h1 className="text-[15px] font-semibold">No se pudo abrir la base de datos</h1>
        <pre className="text-xs text-danger whitespace-pre-wrap">{state.error}</pre>
        <p className="text-xs text-muted">Tus datos no se han modificado. Revisa la carpeta de datos o restaura una copia de seguridad.</p>
        <Button onClick={() => { setState("loading"); void start(); }}>Reintentar</Button>
      </div>
    </div>
  );
  if (state === "onboarding") return <div className="h-full flex flex-col"><TitleBar /><Suspense fallback={null}><div className="flex-1 min-h-0 overflow-auto"><Onboarding onDone={() => setState("ready")} /></div><Toaster /></Suspense></div>;
  const V = view === "terminal" || view === "voice" ? null : views[view];
  const Voice = views.voice;
  return (
    <div className="h-full flex flex-col">
      <TitleBar />
      <div className="flex-1 min-h-0 flex">
        <GlobalHotkeys />
        <Sidebar />
        <div className="flex-1 min-h-0 min-w-0 flex">
          <main className="flex-1 min-w-0 min-h-0 flex flex-col">
            {/* The terminal stays mounted so its sessions survive switching views. */}
            <Terminal active={view === "terminal"} />
            {voiceAlive && <div className={cx("z-view flex-1 min-h-0 flex flex-col", view !== "voice" && "hidden")}><Suspense fallback={<div className="p-6 text-muted">Cargando…</div>}><Voice /></Suspense></div>}
            {V && <div key={view} className="z-view flex-1 min-h-0 flex flex-col"><Suspense fallback={<div className="p-6 text-muted">Cargando…</div>}><V /></Suspense></div>}
          </main>
          {view !== "terminal" && view !== "github" && <RightPanelHost />}
        </div>
      </div>
      <CommandPalette />
      <QuickCapture />
      <UpdatePrompt />
      <Toaster />
    </div>
  );
}
