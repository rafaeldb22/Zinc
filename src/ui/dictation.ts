/** Dictation: records the microphone as 16 kHz mono WAV (what whisper.cpp wants) and hands it to Rust. */

/** 16-bit PCM WAV from float samples in [-1, 1]. */
export function encodeWav(samples: Float32Array, rate = 16000): Uint8Array {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); out.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVEfmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, "data"); out.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => out.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, x)) * 32767), true));
  return new Uint8Array(out.buffer);
}

export const toBase64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

/** `level()` is the current microphone volume, 0 to 1 (for the orb). */
export interface Recording { stop(): Promise<Uint8Array>; level(): number }

/** Opens the microphone (the user pressed the button) and records until `stop()`; everything is released then. */
/** `onAutoStop` fires when the time limit stops the recording by itself. */
export async function startRecording(onAutoStop?: () => void, maxMs = 5 * 60 * 1000): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  let ctx: AudioContext | undefined;
  try {
    ctx = new AudioContext({ sampleRate: 16000 });
    const c = ctx, src = c.createMediaStreamSource(stream);
    const node = c.createScriptProcessor(4096, 1, 1); // shortcut: deprecated but works in WebView2; move to AudioWorklet if it is ever removed
    const chunks: Float32Array[] = [];
    let level = 0;
    node.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0); let s = 0;
      for (let i = 0; i < d.length; i++) s += d[i]! * d[i]!;
      level = Math.min(1, Math.sqrt(s / d.length) * 6);
      chunks.push(new Float32Array(d));
    };
    src.connect(node); node.connect(c.destination);
    let done: Promise<Uint8Array> | null = null;
    const finish = () => done ??= (async () => {
      clearTimeout(timer);
      node.disconnect(); src.disconnect(); release(); await c.close();
      const all = new Float32Array(chunks.reduce((n, k) => n + k.length, 0));
      let o = 0; for (const k of chunks) { all.set(k, o); o += k.length; }
      return encodeWav(all, c.sampleRate);
    })();
    const timer = setTimeout(() => { void finish(); onAutoStop?.(); }, maxMs); // forgotten microphone: stops by itself, stop() then returns what was recorded
    return { stop: finish, level: () => level };
  } catch (e) {
    release(); void ctx?.close().catch(() => {});
    throw e;
  }
}
