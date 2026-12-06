// Plays the local Piper voice: the text is cut into sentences, each is synthesised by Rust (voice_piper_speak) and played
// with Web Audio (no media element, so no CSP change). The next sentence is prepared while the current one plays.
import { app } from "../app";
import { registerPiper, chunks } from "./speech";

let status: Promise<boolean> | null = null;
export const piperReady = () => (status ??= app.platform.piperStatus().then((s) => s.installed).catch(() => false));
export const resetPiperStatus = () => { status = null; };

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

let gen = 0, ctx: AudioContext | null = null, src: AudioBufferSourceNode | null = null;
function stop() { gen++; try { src?.stop(); } catch { /* already ended */ } src = null; void ctx?.close().catch(() => {}); ctx = null; }

async function speak(text: string, rate: number) {
  stop();
  const mine = gen, parts = chunks(text);
  if (!parts.length) return;
  const c = (ctx = new AudioContext());
  const synth = (s: string) => app.platform.piperSpeak(s, rate).then((b64) => c.decodeAudioData(bytes(b64).buffer as ArrayBuffer));
  let next = synth(parts[0]!), played = false;
  for (let i = 0; i < parts.length; i++) {
    let buf: AudioBuffer;
    try { buf = await next; } catch (e) { if (mine !== gen) return; if (!played) throw e; break; } // an error after the first sentence just ends the reading
    if (mine !== gen) return;
    if (i + 1 < parts.length) { next = synth(parts[i + 1]!); next.catch(() => {}); }
    played = true;
    if (c.state === "suspended") await c.resume().catch(() => {}); // the answer arrives without a click: the browser may have paused the audio
    await new Promise<void>((done) => {
      const s = c.createBufferSource(); s.buffer = buf; s.connect(c.destination); src = s;
      const t = setTimeout(done, buf.duration * 1000 + 2000); // safety: never leave «Hablando…» hanging if `onended` does not fire
      s.onended = () => { clearTimeout(t); done(); };
      s.start();
    });
    if (mine !== gen) return;
  }
  if (mine === gen) { void c.close().catch(() => {}); ctx = null; src = null; }
}

registerPiper({ ready: piperReady, speak, stop });
