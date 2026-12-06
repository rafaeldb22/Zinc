import { useEffect, useRef, useState } from "react";
import { app } from "../app";
import { toBase64 } from "./dictation";
import { cleanDictation, isEcho, isNoise, micError } from "./speech";
import { decideWake, recheckWake, WAKE_MIN_SPEECH_MS, WakeGate } from "./wake";
import { reportError, useUi } from "./store";
import { startListening, type Listener, type ListenMode } from "./vad";

export type CallKind = "call" | "wake";

export type CallPhase = "off" | "starting" | "calibrating" | "listening" | "hearing" | "transcribing";
const IDLE_MS = 5 * 60 * 1000;  // a forgotten open microphone closes itself
const ECHO_WINDOW_MS = 3000;    // only a phrase that began while Zinc talked (or just after) can be its own echo
const ECHO_GAP_MS = 800;        // after the assistant stops talking, its voice still rings in the room for a moment
const MAX_ERRORS = 3;

/**
 * «Llamar»: keeps the microphone open (only after the user turns it on) and hands each thing said to `onText`.
 * `mode` is what the caller is doing: «listen» (waiting for the user), «speaking» (assistant talking: barge-in allowed)
 * or «paused» (thinking). `reply` is the assistant's last answer: transcriptions that are just its own voice are dropped.
 * Kind «wake» is stand-by: each phrase is transcribed with `wakeModel` and thrown away unless it starts with «Ok Jarvis».
 */
export function useCall(o: { model: string | null; wakeModel?: string | null; mode: ListenMode; reply: string; onText: (t: string) => void; onBargeIn?: () => void }) {
  const toast = useUi((s) => s.toast);
  const [phase, setPhase] = useState<CallPhase>("off");
  const l = useRef<Listener | null>(null), mounted = useRef(true), starting = useRef(false), last = useRef(0);
  const session = useRef(0), errors = useRef(0), prevMode = useRef<ListenMode>(o.mode);
  const cb = useRef(o); cb.current = o;
  const level = useRef(0), kind = useRef<CallKind>("call"), awakeUntil = useRef(0);
  const [awake, setAwake] = useState(false);
  const gate = useRef(new WakeGate());
  const speakEnd = useRef(0), nearVoice = useRef(false); // when Zinc's voice last stopped / whether the phrase being heard began while it rang

  const stop = () => { session.current++; awakeUntil.current = 0; setAwake(false); l.current?.stop(); l.current = null; level.current = 0; setPhase("off"); };
  const utterance = async (wav: Uint8Array) => {
    const s = session.current, near = nearVoice.current;
    setPhase("transcribing");
    try {
      const main = cb.current.model ?? "base", k = kind.current;
      const standby = k === "wake" && Date.now() > awakeUntil.current;
      if (standby && !gate.current.allow(Date.now())) { setPhase("listening"); return; } // resting after many phrases that were not for Jarvis
      const small = standby && cb.current.wakeModel ? cb.current.wakeModel : main;
      let text = cleanDictation(await app.platform.voiceTranscribe(toBase64(wav), small));
      if (!mounted.current || !l.current || s !== session.current) return; // hung up (or hung up and called again) while whisper was working
      errors.current = 0; last.current = Date.now();
      setPhase("listening");
      if (!text || (near && isEcho(text, cb.current.reply))) return;
      if (k === "wake") {
        const w = decideWake({ text, standby, now: Date.now(), small, main });
        if (w.kind === "ignore") { gate.current.miss(Date.now()); return; } // not for Jarvis: thrown away, nothing is kept
        gate.current.hit();
        if (w.kind === "arm") { awakeUntil.current = w.until; setAwake(true); setTimeout(() => { if (session.current === s && Date.now() >= awakeUntil.current) setAwake(false); }, w.until - Date.now() + 50); return; }
        text = w.text;
        if (w.recheck) { // the request was heard by the light model: hear it again with the better one
          setPhase("transcribing");
          const again = cleanDictation(await app.platform.voiceTranscribe(toBase64(wav), main));
          if (!mounted.current || !l.current || s !== session.current) return;
          setPhase("listening"); text = recheckWake(again, text);
        }
        awakeUntil.current = 0; setAwake(false);
      }
      if (!isNoise(text)) cb.current.onText(text);
    } catch (e) {
      if (!mounted.current || !l.current || s !== session.current) return;
      reportError(e);
      if (++errors.current >= MAX_ERRORS) { stop(); toast("Llamada terminada: la transcripción falla una y otra vez", "error"); } else setPhase("listening");
    }
  };
  const start = async (k: CallKind = "call") => {
    if (l.current || starting.current) return;
    kind.current = k; gate.current = new WakeGate();
    if (!cb.current.model) { toast("Descarga el dictado en Configuración → Voz", "error"); return; }
    starting.current = true; setPhase("starting"); errors.current = 0;
    const s = ++session.current;
    try {
      const ls = await startListening({
        onUtterance: (w) => void utterance(w),
        minSpeechMs: k === "wake" ? WAKE_MIN_SPEECH_MS : undefined,
        onLost: () => { if (session.current === s) { session.current++; l.current = null; level.current = 0; awakeUntil.current = 0; setAwake(false); setPhase("off"); toast("El micrófono se desconectó: la escucha se ha apagado", "error"); } },
        onSpeechStart: () => { last.current = Date.now(); nearVoice.current = cb.current.mode === "speaking" || Date.now() - speakEnd.current < ECHO_WINDOW_MS; setPhase("hearing"); cb.current.onBargeIn?.(); },
      });
      if (!mounted.current || s !== session.current) { ls.stop(); return; }
      l.current = ls; last.current = Date.now(); setPhase("calibrating");
      setTimeout(() => { if (session.current === s && l.current) setPhase((p) => (p === "calibrating" ? "listening" : p)); }, 700); // it learns the room noise first
    } catch (e) { setPhase("off"); toast(micError(e), "error"); } finally { starting.current = false; }
  };

  useEffect(() => {
    if (prevMode.current === "speaking" && o.mode !== "speaking") speakEnd.current = Date.now();
    const m = phase === "transcribing" || phase === "starting" ? "paused" : o.mode;
    if (m === "listen") last.current = Date.now();
    const back = prevMode.current === "speaking" && m === "listen";
    prevMode.current = m;
    if (!back) { l.current?.setMode(m); return; }
    l.current?.setMode("paused"); // echo guard
    const t = setTimeout(() => l.current?.setMode("listen"), ECHO_GAP_MS);
    return () => clearTimeout(t);
  }, [o.mode, phase]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; session.current++; l.current?.stop(); l.current = null; }; }, []);
  useEffect(() => { // level for the orb + idle timeout, one timer only while the call is on
    if (phase === "off") return;
    const t = setInterval(() => {
      level.current = l.current?.level() ?? 0;
      if (kind.current === "call" && cb.current.mode === "listen" && Date.now() - last.current > IDLE_MS) { stop(); toast("Llamada terminada por inactividad: el micrófono se ha cerrado", "info"); }
    }, 50);
    return () => clearInterval(t);
  }, [phase === "off"]); // eslint-disable-line react-hooks/exhaustive-deps
  return { phase, level, awake, kind: kind.current, on: phase !== "off", start, stop, toggle: (k: CallKind = "call") => (l.current ? stop() : void start(k)) };
}
