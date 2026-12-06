/** Voice activity detection for «Llamar»: decides from the volume of each short frame when someone starts and stops speaking. */
import { encodeWav } from "./dictation";

export interface VadOptions { frameMs: number; minLevel?: number; startMs?: number; endMs?: number; minSpeechMs?: number; maxMs?: number; calibrateMs?: number }

/** Pure state machine, one `step(rms)` per frame. «start» after sustained loud frames, «end» after a pause, «drop» when it was too short. */
export class Vad {
  floor = 0.005; silent = 0; active = false;
  private run = 0; private voiced = 0; private total = 0; private seen = 0;
  private readonly o: Required<VadOptions>;
  constructor(o: VadOptions) { this.o = { minLevel: 0.015, startMs: 190, endMs: 1200, minSpeechMs: 400, maxMs: 30_000, calibrateMs: 500, ...o }; }
  reset() { this.active = false; this.run = this.voiced = this.total = this.silent = 0; }
  /** `boost` raises the threshold (used while the assistant is talking, so its own voice does not count). */
  step(rms: number, boost = 1): "start" | "end" | "drop" | null {
    const { frameMs, startMs, endMs, minSpeechMs, maxMs, calibrateMs, minLevel } = this.o;
    if (this.seen * frameMs < calibrateMs) { // first moments: learn the room noise (assumes nobody speaks yet)
      this.floor = this.seen === 0 ? rms : this.floor + (rms - this.floor) / (this.seen + 1); this.seen++; return null;
    }
    const thr = Math.max(minLevel, this.floor * 3) * boost, loud = rms > thr;
    if (!this.active) {
      if (!loud) { this.floor += (rms - this.floor) * (rms < this.floor ? 0.3 : 0.02); this.run = 0; return null; }
      if (++this.run * frameMs < startMs) return null;
      this.active = true; this.voiced = this.run; this.total = this.run; this.silent = 0; return "start";
    }
    this.total++;
    if (loud) { this.voiced++; this.silent = 0; } else this.silent++;
    if (this.silent * frameMs < endMs && this.total * frameMs < maxMs) return null;
    const ok = this.voiced * frameMs >= minSpeechMs;
    this.active = false; this.run = 0;
    return ok ? "end" : "drop";
  }
}

/** How many frames of an utterance to keep: all the speech plus a short tail of the closing silence. */
export const keepFrames = (total: number, silent: number, tail = 5) => Math.max(1, total - Math.max(0, silent - tail));

export type ListenMode = "listen" | "speaking" | "paused";
export interface Listener { stop(): void; setMode(m: ListenMode): void; level(): number }

/** What can go wrong under an open microphone: the device disappears (unplugged, sleep) or the audio context is suspended for good. */
export interface DeviceLike { tracks: { onended: (() => void) | null }[]; ctx: { state: string; onstatechange: (() => void) | null; resume(): Promise<void> } }
export function watchDevice(d: DeviceLike, onLost: () => void) {
  d.tracks.forEach((t) => { t.onended = onLost; });
  d.ctx.onstatechange = () => {
    if (d.ctx.state === "closed") onLost();
    else if (d.ctx.state === "suspended") d.ctx.resume().then(() => { if (d.ctx.state !== "running") onLost(); }, onLost);
  };
}

const FRAME = 1024, RATE = 16000, FRAME_MS = (FRAME / RATE) * 1000, PREROLL = 8;

/**
 * Opens the microphone (the user asked for it) and calls `onUtterance` with a WAV for each thing said. Nothing is stored:
 * frames live in memory only while someone speaks. In «paused» frames are discarded; in «speaking» the threshold is higher and
 * `onSpeechStart` lets the caller cut the assistant's voice (barge-in).
 */
export async function startListening(o: { onUtterance(wav: Uint8Array): void; onSpeechStart?(): void; onLost?(): void; minSpeechMs?: number }): Promise<Listener> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  let ctx: AudioContext | undefined;
  try {
    ctx = new AudioContext({ sampleRate: RATE });
    const c = ctx, src = c.createMediaStreamSource(stream), node = c.createScriptProcessor(FRAME, 1, 1); // shortcut: deprecated but works in WebView2; same as dictation.ts
    const vad = new Vad({ frameMs: FRAME_MS, ...(o.minSpeechMs ? { minSpeechMs: o.minSpeechMs } : {}) });
    let mode: ListenMode = "paused", level = 0, utt: Float32Array[] = [], pre: Float32Array[] = [], stopped = false;
    node.onaudioprocess = (e) => {
      const d = new Float32Array(e.inputBuffer.getChannelData(0)); let s = 0;
      for (let i = 0; i < d.length; i++) s += d[i]! * d[i]!;
      const rms = Math.sqrt(s / d.length); level = Math.min(1, rms * 6);
      if (mode === "paused" || stopped) { level = 0; return; }
      const r = vad.step(rms, mode === "speaking" ? 2.5 : 1);
      if (vad.active || r === "end" || r === "drop") utt.push(d); else { pre.push(d); if (pre.length > PREROLL) pre.shift(); }
      if (r === "start") { utt = [...pre, ...utt]; pre = []; o.onSpeechStart?.(); }
      else if (r === "end") {
        const keep = utt.slice(0, keepFrames(utt.length, vad.silent)); utt = [];
        const all = new Float32Array(keep.length * FRAME); keep.forEach((k, i) => all.set(k, i * FRAME));
        mode = "paused"; vad.reset(); o.onUtterance(encodeWav(all, RATE));
      } else if (r === "drop") { utt = []; }
    };
    src.connect(node); node.connect(c.destination); // the processor needs an output to run; it writes silence
    const lost = () => { if (stopped) return; handle.stop(); o.onLost?.(); };
    watchDevice({ tracks: stream.getTracks() as unknown as DeviceLike["tracks"], ctx: c as unknown as DeviceLike["ctx"] }, lost);
    const handle: Listener = {
      level: () => level,
      setMode: (m) => { if (m === mode) return; mode = m; if (m === "paused") { vad.reset(); utt = []; pre = []; } },
      stop: () => { if (stopped) return; stopped = true; c.onstatechange = null; node.disconnect(); src.disconnect(); release(); void c.close().catch(() => {}); utt = []; pre = []; },
    };
    return handle;
  } catch (e) { release(); void ctx?.close().catch(() => {}); throw e; }
}
