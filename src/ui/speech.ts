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
export const stopSpeaking = () => { if (canSpeak()) speechSynthesis.cancel(); };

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
