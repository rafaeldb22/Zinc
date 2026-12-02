// Updates from GitHub Releases, shared by the title-bar button, the pop-up and Settings → Acerca de.
// Checked at start-up and every 6 h; a new version pops up once (per version) and stays as a button in the title bar.
import { useEffect } from "react";
import { create } from "zustand";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { Download, Sparkles } from "lucide-react";
import { Button, Markdown, Modal } from "./kit";
import { reportError, useUi } from "./store";

const EVERY = 6 * 60 * 60 * 1000;
const SEEN = "zinc.update.seen";

interface UpdateState {
  update: Update | null;
  checking: boolean;
  progress: number | null;
  prompt: boolean;
  /** `manual`: from the Settings button, so "no update" is reported too. */
  check(manual?: boolean): Promise<void>;
  install(): Promise<void>;
  close(): void;
}

export const useUpdates = create<UpdateState>((set, get) => ({
  update: null, checking: false, progress: null, prompt: false,
  async check(manual = false) {
    if (get().checking) return;
    set({ checking: true });
    try {
      const u = await check();
      let seen: string | null = null;
      try { seen = localStorage.getItem(SEEN); } catch { /* storage unavailable */ }
      set({ update: u, prompt: !!u && (manual || seen !== u.version) });
      if (!u && manual) useUi.getState().toast("Ya tienes la última versión de Zinc", "success");
    } catch (e) {
      if (manual) reportError(e); else console.warn("No se pudo comprobar si hay actualizaciones", e);
    } finally { set({ checking: false }); }
  },
  async install() {
    const u = get().update;
    if (!u) return;
    try {
      let total = 0, got = 0;
      set({ progress: 0, prompt: false });
      await u.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        if (e.event === "Progress") { got += e.data.chunkLength; if (total) set({ progress: Math.round((got / total) * 100) }); }
      });
      await relaunch();
    } catch (e) { set({ progress: null }); reportError(e); }
  },
  close() {
    const u = get().update;
    if (u) try { localStorage.setItem(SEEN, u.version); } catch { /* storage unavailable */ }
    set({ prompt: false });
  },
}));

/** Mounted once (App): periodic checks and the «hay una versión nueva» pop-up. */
export function UpdatePrompt() {
  const { update, prompt, progress, close, install } = useUpdates();
  useEffect(() => {
    const run = () => void useUpdates.getState().check();
    run();
    const t = setInterval(run, EVERY);
    return () => clearInterval(t);
  }, []);
  if (!update) return null;
  return (
    <Modal open={prompt && progress === null} onClose={close} title={`Zinc ${update.version} ya está disponible`}
      footer={<><Button onClick={close}>Más tarde</Button><Button variant="primary" icon={Download} onClick={() => void install()}>Actualizar ahora</Button></>}>
      <div className="flex items-start gap-3">
        <Sparkles size={20} className="text-accent shrink-0 mt-0.5" aria-hidden />
        <div className="min-w-0 text-[13px]">
          {update.body ? <Markdown text={update.body} /> : <p>Hay una versión nueva con mejoras y arreglos.</p>}
          <p className="text-xs text-faint mt-2">Se descarga, se instala y Zinc se reinicia solo. Tus datos no se tocan.</p>
        </div>
      </div>
    </Modal>
  );
}

/** Title-bar pill while an update is waiting (or downloading). */
export function UpdateButton() {
  const { update, progress, install } = useUpdates();
  if (!update) return null;
  return (
    <button type="button" onClick={() => void install()} disabled={progress !== null}
      className="z-press z-fade flex items-center gap-1.5 h-6 px-2.5 mr-1 rounded-full bg-accent text-accent-fg text-[12px] font-medium">
      <Download size={13} strokeWidth={2} aria-hidden />
      {progress === null ? `Actualizar a ${update.version}` : `Descargando… ${progress}%`}
    </button>
  );
}
