// Voice mode: press the microphone, speak, the answer is read aloud (Asistente) or the text is typed into the terminal (dictation only).
// Everything is local: whisper.cpp for listening, the voices of Windows for speaking.
import { useEffect, useRef, useState } from "react";
import { Download, Mic, Square, Volume2, SlidersHorizontal } from "lucide-react";
import { app } from "../app";
import { getSetting, setSetting } from "../core/services/settings";
import { startRecording, toBase64, type Recording } from "./dictation";
import { useData } from "./hooks";
import { Button, confirmDialog, cx, IconButton, Select } from "./kit";
import { canSpeak, cleanDictation, DEFAULT_PREFS, micError, speakWith, stopSpeaking, VOICE_LANGS, voicesFor, type VoicePrefs } from "./speech";
import { reportError, useUi } from "./store";
import { resetPiperStatus } from "./piper";

export type VoicePhase = "idle" | "listening" | "transcribing" | "thinking" | "speaking";
const PHASE_LABEL: Record<VoicePhase, string> = { idle: "Pulsa el micrófono y habla", listening: "Escuchando…", transcribing: "Transcribiendo…", thinking: "Pensando…", speaking: "Hablando…" };

/** Preferences with local state, so a slider moves smoothly; the database is written once, 400 ms after the last change (and when leaving). */
export function useVoicePrefs(): [VoicePrefs, (p: Partial<VoicePrefs>) => void] {
  const d = useData(() => getSetting<VoicePrefs>(app.db, "voice.prefs", DEFAULT_PREFS), ["settings"]);
  const [local, setLocal] = useState<Partial<VoicePrefs>>({});
  const pending = useRef<VoicePrefs | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const prefs = { ...DEFAULT_PREFS, ...d.data, ...local };
  const latest = useRef(prefs); latest.current = prefs;
  const flush = () => { clearTimeout(timer.current); const v = pending.current; pending.current = null; if (v) void setSetting(app.db, "voice.prefs", v).then(() => { if (pending.current === null) setLocal({}); }).catch(reportError); };
  useEffect(() => () => { if (pending.current) { clearTimeout(timer.current); void setSetting(app.db, "voice.prefs", pending.current).catch(() => {}); } }, []);
  return [prefs, (p) => { const next = { ...latest.current, ...p }; latest.current = next; pending.current = next; setLocal((l) => ({ ...l, ...p })); clearTimeout(timer.current); timer.current = setTimeout(flush, 400); }];
}

/** Dictation model to use: the chosen one if it is installed, otherwise the one that is (null when none). */
export function useDictationModel() {
  const status = useData(() => app.platform.voiceStatus(), []);
  const chosen = useData(() => getSetting(app.db, "voice.model", "base"), ["settings"]);
  const models = status.data?.models ?? [];
  const want = chosen.data ?? "base";
  const use = !status.data?.binary ? null : models.includes(want) ? want : (models[0] ?? null);
  return { use, want, models, binary: !!status.data?.binary, fellBack: !!use && use !== want, reload: status.reload };
}

/** Records, transcribes and hands the cleaned text to `onText`. Safe against double presses and against the panel closing mid-way. */
export function useDictation(onText: (t: string) => void, model: string | null, levelRef?: { current: number }) {
  const toast = useUi((s) => s.toast);
  const rec = useRef<Recording | null>(null), own = useRef(0), level = levelRef ?? own;
  const starting = useRef(false), mounted = useRef(true);
  const cb = useRef({ onText, model }); cb.current = { onText, model }; // the auto-stop callback outlives the render that made it
  const [phase, setPhase] = useState<"idle" | "listening" | "transcribing">("idle");
  const finishRef = useRef<() => Promise<void>>(async () => {});
  const finish = async () => {
    const r = rec.current; if (!r) return;
    rec.current = null; level.current = 0; setPhase("transcribing");
    try {
      const wav = await r.stop();
      if (!mounted.current) return; // the panel was closed: nothing is sent or typed
      const text = cleanDictation(await app.platform.voiceTranscribe(toBase64(wav), cb.current.model ?? "base"));
      if (!mounted.current) return;
      if (text) cb.current.onText(text); else toast("No se oyó nada", "error");
    } catch (e) { if (mounted.current) reportError(e); }
    if (mounted.current) setPhase("idle");
  };
  finishRef.current = finish;
  const toggle = async () => {
    if (phase === "listening") return finish();
    if (phase !== "idle" || starting.current) return;
    if (!cb.current.model) { toast("Descarga el dictado en Configuración → Voz", "error"); return; }
    stopSpeaking();
    starting.current = true;
    try {
      const r = await startRecording(() => void finishRef.current());
      if (!mounted.current) { void r.stop(); return; } // closed while the microphone was opening
      rec.current = r; setPhase("listening");
    } catch (e) { toast(micError(e), "error"); } finally { starting.current = false; }
  };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; void rec.current?.stop(); rec.current = null; }; }, []);
  // One timer, only while listening.
  useEffect(() => { if (phase !== "listening") return; const t = setInterval(() => { if (rec.current) level.current = rec.current.level(); }, 50); return () => clearInterval(t); }, [phase, level]);
  return { phase, level, toggle };
}

/** Small orb: breathes by state; while listening it follows the microphone volume. Static with «Reducir animaciones». */
function MiniOrb({ phase, level }: { phase: VoicePhase; level: { current: number } }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (phase !== "listening" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { el.current?.style.removeProperty("--lvl"); return; }
    let raf = 0;
    const tick = () => { el.current?.style.setProperty("--lvl", String(level.current)); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, level]);
  return <div ref={el} data-phase={phase} className="z-minorb" aria-hidden />;
}

/** Voice and reading settings; `dictation` adds the dictation model. Used in the panel and in Configuración. */
export function VoiceControls({ prefs, set, dictationOnly }: { prefs: VoicePrefs; set: (p: Partial<VoicePrefs>) => void; dictationOnly?: boolean }) {
  const toast = useUi((s) => s.toast);
  const dm = useDictationModel();
  const piper = useData(() => app.platform.piperStatus(), []);
  const [installing, setInstalling] = useState(false);
  const piperOn = !!piper.data?.installed && prefs.engine !== "windows" && prefs.lang === "es";
  const installPiper = async () => {
    if (!(await confirmDialog("Se descargarán Piper (21 MB, github.com/rhasspy/piper) y la voz en español «es_ES davefx» (60 MB, huggingface.co/rhasspy/piper-voices): unos 82 MB en total. Cada archivo se comprueba con su huella SHA-256 antes de usarse. La voz se genera en tu equipo: el texto nunca sale de él.", { confirmText: "Descargar (82 MB)", danger: false }))) return;
    setInstalling(true);
    try { await app.platform.piperInstall(); resetPiperStatus(); piper.reload(); toast("Piper instalado", "success"); } catch (e) { reportError(e); } finally { setInstalling(false); }
  };
  const [, setTick] = useState(0);
  useEffect(() => { if (!canSpeak()) return; const f = () => setTick((n) => n + 1); speechSynthesis.addEventListener("voiceschanged", f); return () => speechSynthesis.removeEventListener("voiceschanged", f); }, []);
  const voices = voicesFor(prefs.lang);
  const slider = (label: string, k: "rate" | "pitch", min: number, max: number) => (
    <label className="block text-xs"><div className="flex justify-between text-muted"><span>{label}</span><span className="z-num text-faint">{prefs[k].toFixed(1)}</span></div>
      <input type="range" className="w-full accent-[var(--z-accent)]" min={min} max={max} step={0.1} value={prefs[k]} onChange={(e) => set({ [k]: Number(e.target.value) })} /></label>
  );
  return (
    <div className="grid gap-3 text-xs sm:grid-cols-2">
      <div className="space-y-1">
        <label className="block text-muted">Modelo de dictado
          <Select value={dm.want} onChange={(e) => void setSetting(app.db, "voice.model", e.target.value).catch(reportError)} className="mt-0.5">
            <option value="base">base{dm.models.includes("base") ? "" : " (no descargado)"}</option><option value="small">small{dm.models.includes("small") ? "" : " (no descargado)"}</option>
          </Select></label>
        <p className={cx("text-[11px]", dm.use ? "text-faint" : "text-warn")} role="status">
          {!dm.binary ? "Dictado sin instalar: Configuración → Voz." : !dm.use ? "No hay ningún modelo descargado." : dm.fellBack ? `«${dm.want}» no está descargado: se usa «${dm.use}».` : `Usando «${dm.use}».`}
        </p>
        <p className="text-[11px] text-faint">El dictado entiende español.</p>
      </div>
      {!dictationOnly && (
        <div className="space-y-2">
          <label className="block text-muted">Motor de voz
            <Select value={prefs.engine} onChange={(e) => set({ engine: e.target.value as VoicePrefs["engine"] })} className="mt-0.5">
              <option value="auto">Automático (Piper si está instalado)</option><option value="piper">Piper (local, neuronal)</option><option value="windows">Voces de Windows</option>
            </Select></label>
          <p className={cx("text-[11px]", piperOn ? "text-faint" : "text-muted")} role="status">
            {piper.data?.installed ? (piperOn ? "Leyendo con Piper (es_ES davefx). Si falla, se usa la voz de Windows. Voz y tono son de las voces de Windows." : "Piper está instalado pero ahora se usa la voz de Windows (motor o idioma elegido).") : "Piper no está instalado: se usa la voz de Windows."}
          </p>
          {!piper.data?.installed && <Button size="sm" icon={Download} disabled={installing} onClick={() => void installPiper()}>{installing ? "Descargando…" : "Descargar Piper (82 MB)"}</Button>}
          <label className="block text-muted">Idioma de la voz
            <Select value={prefs.lang} onChange={(e) => set({ lang: e.target.value, voice: "" })} className="mt-0.5">{VOICE_LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</Select></label>
          <label className="block text-muted">Voz
            <Select value={voices.some((v) => v.name === prefs.voice) ? prefs.voice : ""} onChange={(e) => set({ voice: e.target.value })} className="mt-0.5">
              <option value="">Automática (la mejor disponible)</option>{voices.map((v) => <option key={v.name} value={v.name}>{v.name}{/natural/i.test(v.name) ? " ★" : ""}</option>)}
            </Select></label>
          {canSpeak() && !voices.length && <p className="text-[11px] text-warn">No hay voces de este idioma en Windows (Configuración de Windows → Hora e idioma → Voz).</p>}
          {slider("Velocidad", "rate", 0.5, 2)}{slider("Tono", "pitch", 0, 2)}
          <label className="flex items-center justify-between gap-2 text-muted cursor-pointer">Leer las respuestas automáticamente
            <input type="checkbox" role="switch" className="z-switch" checked={prefs.auto} onChange={(e) => set({ auto: e.target.checked })} /></label>
          <label className="block text-muted cursor-pointer"><span className="flex items-center justify-between gap-2">Seguir escuchando en segundo plano
            <input type="checkbox" role="switch" className="z-switch" checked={prefs.background} onChange={(e) => set({ background: e.target.checked })} /></span>
            <span className="block text-[11px] text-faint mt-1">Si dejas «Llamar» u «Ok Jarvis» activos y cambias de vista, el micrófono sigue abierto (verás el indicador rojo arriba). Apagado: se cierra al salir de Voz.</span></label>
          <Button size="sm" icon={Volume2} onClick={() => { void speakWith("Hola, esta es mi voz. ¿Qué tal suena?", prefs).catch(() => toast("No se pudo reproducir la voz", "error")); }}>Probar voz</Button>
        </div>
      )}
    </div>
  );
}

/**
 * The strip itself. `mode="assistant"`: `onText` sends the question; `busy` and `speaking` come from the chat so the strip can show them.
 * `mode="terminal"`: only dictation, `onText` types into the terminal.
 */
export function VoicePanel({ mode, onText, busy = false, speaking = false, onStopSpeaking, onPhase, levelRef }: {
  mode: "assistant" | "terminal"; onText: (t: string) => void; busy?: boolean; speaking?: boolean; onStopSpeaking?: () => void;
  onPhase?: (p: VoicePhase) => void; levelRef?: { current: number };
}) {
  const [prefs, set] = useVoicePrefs();
  const dm = useDictationModel();
  const [more, setMore] = useState(false);
  const d = useDictation(onText, dm.use, levelRef);
  const phase: VoicePhase = d.phase !== "idle" ? d.phase : busy ? "thinking" : speaking ? "speaking" : "idle";
  useEffect(() => { onPhase?.(phase); }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps
  const [, setTick] = useState(0);
  useEffect(() => { if (!canSpeak()) return; const f = () => setTick((n) => n + 1); speechSynthesis.addEventListener("voiceschanged", f); return () => speechSynthesis.removeEventListener("voiceschanged", f); }, []);
  const noVoice = mode === "assistant" && canSpeak() && speechSynthesis.getVoices().length > 0 && !voicesFor(prefs.lang).length;
  const mic = useRef<HTMLButtonElement>(null);
  useEffect(() => { mic.current?.focus(); }, []);
  return (
    <section aria-label="Modo voz" className="z-pop border-t border-line bg-sidebar px-3 py-2">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center gap-3">
          <MiniOrb phase={phase} level={d.level} />
          <button ref={mic} type="button" aria-pressed={phase === "listening"} disabled={phase === "transcribing" || phase === "thinking"}
            aria-label="Hablar" onClick={() => (speaking ? (onStopSpeaking?.(), void d.toggle()) : void d.toggle())}
            className={cx("z-press grid h-10 w-10 place-items-center rounded-full border disabled:opacity-40", phase === "listening" ? "bg-accent text-accent-fg border-accent" : "border-line hover:bg-surface-2")}>
            {phase === "listening" ? <Square size={16} aria-hidden /> : <Mic size={18} aria-hidden />}
          </button>
          <div className="min-w-0 flex-1">
            <p role="status" aria-live="polite" className="text-[13px]">{PHASE_LABEL[phase]}</p>
            <p className="text-[11px] text-faint truncate">
              {mode === "terminal" ? "Solo dictado: el texto se escribe en la terminal (sin Intro) y la IA no responde hablando aquí." : dm.use ? "Al terminar de hablar, pulsa de nuevo: se envía y la respuesta se lee en voz alta." : "Falta descargar el dictado."}
            </p>
            {noVoice && <p className="text-[11px] text-warn">No hay voz de este idioma en Windows: las respuestas no se leerán en voz alta.</p>}
          </div>
          {speaking && onStopSpeaking && <Button size="sm" icon={Square} onClick={onStopSpeaking}>Callar</Button>}
          <IconButton icon={SlidersHorizontal} label="Ajustes de voz" aria-expanded={more} active={more} onClick={() => setMore((m) => !m)} />
        </div>
        {more && <div className="z-fade mt-3 pb-1"><VoiceControls prefs={prefs} set={set} dictationOnly={mode === "terminal"} /></div>}
      </div>
    </section>
  );
}
