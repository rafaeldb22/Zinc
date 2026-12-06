/** Read-aloud with the voices installed in Windows (the webview's speechSynthesis): local, nothing leaves the PC. */

/** Markdown to something worth hearing: no code blocks, links as their text, no markup symbols. */
export function speakable(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*\|.*\|\s*$/gm, " ")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a ?? t)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/https?:\S+/g, "enlace")
    .replace(/^\s{0,3}(#{1,6}|[-*+>]|\d+\.)\s+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** False only when voices are loaded and none is Spanish (an empty list just means they are still loading). */
export const hasSpanishVoice = () => { const v = speechSynthesis.getVoices(); return !v.length || v.some((x) => x.lang.toLowerCase().startsWith("es")); };
export const canSpeak = () => typeof speechSynthesis !== "undefined";
export const stopSpeaking = () => { generation++; piper?.stop(); if (canSpeak()) speechSynthesis.cancel(); };

/** Speaks `md` in Spanish, replacing whatever was being read. Resolves when it ends or is cut. */
export function speak(md: string): Promise<void> {
  stopSpeaking();
  const text = speakable(md);
  if (!canSpeak() || !text) return Promise.resolve();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "es-ES";
  const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("es"));
  if (voice) u.voice = voice;
  return new Promise((done) => { u.onend = u.onerror = () => done(); speechSynthesis.speak(u); });
}

/** Reading preferences, kept in the `voice.prefs` setting. `voice` is a Windows voice name ("" = the first one of the language). */
export interface VoicePrefs { voice: string; lang: string; rate: number; pitch: number; auto: boolean; engine: VoiceEngine; background: boolean }
/** `auto` = Piper when it is installed, otherwise the voices of Windows. */
export type VoiceEngine = "auto" | "piper" | "windows";
export const DEFAULT_PREFS: VoicePrefs = { voice: "", lang: "es", rate: 1, pitch: 1, auto: true, engine: "auto", background: false };

/**
 * «Ok Jarvis, …»: the text after the wake word ('' when only the wake word was said), or null. It must open the phrase:
 * «Hablé con Jarvis» does not count. A bare «Jarvis» counts only when it is the whole phrase; with more text it needs «ok/oye/hey/hola/vale».
 * Accents are ignored and the usual mis-hearings (Yarvis, Jarbis, Jarves, Jarvi…) are accepted.
 */
export function extractWake(text: string): string | null {
  const plainText = text.replace(/[À-ſ]/g, (c) => c.normalize("NFD")[0]!); // same length: á -> a
  const m = /^[\s¿¡"'-]*(?:(ok(?:ay|ey)?|oye|hey|hola|vale)[\s,.]+)?([jyh]ar(?:vis|ves|vi|bis|bi))(?![a-z])/i.exec(plainText);
  if (!m) return null;
  const rest = text.slice(m[0].length).replace(/^[\s,.:;!?"'-]+/, "").trim();
  return m[1] || !rest ? rest : null;
}

/** The local neural voice, plugged in by `piper.ts` (kept apart so this file stays free of Tauri). `speak` rejects only if nothing could be played. */
export interface PiperEngine { ready(): Promise<boolean>; speak(text: string, rate: number): Promise<void>; stop(): void }
let piper: PiperEngine | null = null;
export const registerPiper = (e: PiperEngine) => { piper = e; };
let generation = 0; // every stop or new reading bumps it: a reading that finds it changed was cut
export const VOICE_LANGS: { id: string; label: string; tag: string }[] = [
  { id: "es", label: "Español", tag: "es-ES" }, { id: "en", label: "English", tag: "en-US" }, { id: "ca", label: "Català", tag: "ca-ES" },
  { id: "fr", label: "Français", tag: "fr-FR" }, { id: "de", label: "Deutsch", tag: "de-DE" }, { id: "it", label: "Italiano", tag: "it-IT" }, { id: "pt", label: "Português", tag: "pt-PT" },
];
/** How good a Windows voice usually sounds: neural «Natural» voices first, then online ones, then the modern ones, and the old «Desktop» (SAPI) voices last. Spain before other regions. */
export function voiceScore(v: { name: string; lang: string }): number {
  const n = v.name.toLowerCase();
  return (n.includes("natural") ? 100 : 0) + (n.includes("online") ? 50 : 0) + (n.includes("desktop") ? -20 : 0) + (v.lang.toLowerCase() === "es-es" ? 5 : 0);
}
export const voicesFor = (lang: string) => (canSpeak() ? speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang)).sort((a, b) => voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name)) : []);

/** Like `speak`, with the chosen voice, speed and pitch (not every Windows voice honours pitch). */
export async function speakWith(md: string, p: VoicePrefs): Promise<void> {
  stopSpeaking();
  const mine = generation, text = speakable(md);
  if (!text) return;
  if (piper && p.engine !== "windows" && p.lang === "es" && (await piper.ready().catch(() => false))) {
    if (mine !== generation) return;
    try { await piper.speak(text, p.rate); return; } catch (e) { console.warn("Piper falló; se usa la voz de Windows:", e); } // automatic fallback
    if (mine !== generation) return;
  }
  if (!canSpeak()) return;
  const u = new SpeechSynthesisUtterance(text), vs = voicesFor(p.lang);
  u.voice = vs.find((v) => v.name === p.voice) ?? vs[0] ?? null;
  u.lang = u.voice?.lang ?? VOICE_LANGS.find((l) => l.id === p.lang)?.tag ?? "es-ES";
  u.rate = Math.min(2, Math.max(0.5, p.rate)); u.pitch = Math.min(2, Math.max(0, p.pitch));
  return new Promise((done) => { u.onend = u.onerror = () => done(); speechSynthesis.speak(u); });
}

/** Sound tags whisper writes instead of words, in brackets, parentheses or asterisks. Anything else (e.g. `array[0]`, `(foo)`) is kept. */
const SOUND_TAG = "(?:blank[_ ]?audio|silence|silencio|m[uú]sica|music|risas?|laughter|laughs?|aplausos?|applause|ruido|noise|inaudible|sonido|sound)";
const TAGS = [new RegExp(`\\[\\s*${SOUND_TAG}[^\\]]*\\]`, "gi"), new RegExp(`\\(\\s*${SOUND_TAG}[^)]*\\)`, "gi"), new RegExp(`\\*\\s*${SOUND_TAG}[^*]*\\*`, "gi")];

/** Whisper's text made safe to type: known sound tags removed, and no control characters (a newline or escape would act as a key in the terminal). */
export function cleanDictation(raw: string): string {
  let t = raw;
  for (const r of TAGS) t = t.replace(r, " ");
  return t.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Microphone errors in plain Spanish. */
export function micError(e: unknown): string {
  const n = e instanceof DOMException ? e.name : "";
  if (n === "NotAllowedError" || n === "SecurityError") return "Micrófono bloqueado. Windows: Configuración → Privacidad y seguridad → Micrófono (activa el acceso y «Permitir que las aplicaciones de escritorio accedan»). Si ya pulsaste «Bloquear» en Zinc, el bloqueo queda guardado en el visor y hay que restablecerlo";
  if (n === "NotFoundError" || n === "OverconstrainedError") return "No hay micrófono";
  if (n === "NotReadableError") return "El micrófono está ocupado por otra aplicación";
  return `No se pudo abrir el micrófono: ${e instanceof Error ? e.message : String(e)}`;
}

/** Sentences grouped into pieces of at most `max` characters (a long sentence is cut at spaces). */
export function chunks(text: string, max = 300): string[] {
  const out: string[] = [];
  let cur = "";
  const push = (s: string) => { if (cur && (cur + " " + s).length > max) { out.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s; };
  for (const sentence of text.match(/[\s\S]+?(?:[.!?…]+(?=\s|$)|$)/g) ?? []) { // a full stop only ends a sentence before a space or the end: «3.5» stays whole
    let s = sentence.trim();
    while (s.length > max) { const i = s.lastIndexOf(" ", max); const cut = i > 0 ? i : max; push(s.slice(0, cut).trim()); s = s.slice(cut).trim(); }
    if (s) push(s);
  }
  if (cur) out.push(cur);
  return out.slice(0, 60); // about 18 000 characters: far more than any answer is worth reading aloud
}

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ñ ]+/g, " ").replace(/\s+/g, " ").trim();
const HALLUCINATIONS = [/gracias por (ver|mirar|vuestra atencion|su atencion)/, /subtitulos?\b/, /suscribete|suscribanse|no olvides (suscribirte|dar)/, /amara\.?org/, /^(muchas )?gracias$/, /^(hasta (luego|la proxima)|adios)$/, /^musica$/];

/** One-word answers that are real requests, so they are never dropped for being short. */
const SHORT_OK = new Set(["si", "no", "vale", "ok", "hazlo", "cancela", "cancelalo", "para", "repite", "repitelo", "sigue", "continua", "adelante", "claro", "venga", "detente", "callate", "otra", "siguiente", "anterior"]);

/** Whisper invents text on noise and silence («Gracias por ver el vídeo», «Subtítulos por…»): true when a transcription is that or too short to be a request. */
export function isNoise(text: string, minWords = 2): boolean {
  const p = plain(text);
  const why = HALLUCINATIONS.some((r) => r.test(p)) ? "frase típica de whisper" : p.split(" ").filter(Boolean).length < minWords && !SHORT_OK.has(p) ? "muy corto" : "";
  if (why) console.debug("descartado:", why, text);
  return !!why;
}

/** The microphone heard the assistant's own voice: the text is (almost) a piece of its last answer. */
export function isEcho(text: string, reply: string): boolean {
  const t = plain(text), r = plain(reply);
  const words = t.split(" ");
  if (!t || !r || words.length < 3) return false;
  const rw = new Set(r.split(" "));
  const why = ` ${r} `.includes(` ${t} `) ? "eco (trozo de la respuesta)" : words.length >= 4 && words.filter((w) => rw.has(w)).length / words.length >= 0.8 ? "eco (casi todas las palabras)" : "";
  if (why) console.debug("descartado:", why, text);
  return !!why;
}

