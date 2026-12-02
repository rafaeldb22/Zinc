export type ThemePref = "dark" | "light" | "system";
const mq = () => window.matchMedia("(prefers-color-scheme: light)");

export function currentTheme(): ThemePref {
  try { return (localStorage.getItem("zinc.theme") as ThemePref) || "dark"; } catch { return "dark"; }
}
function apply(p: ThemePref) {
  const t = p === "system" ? (mq().matches ? "light" : "dark") : p;
  document.documentElement.dataset.theme = t;
  window.dispatchEvent(new CustomEvent("zinc-theme", { detail: t }));
}
export function setTheme(p: ThemePref) {
  try { localStorage.setItem("zinc.theme", p); } catch { /* ignore */ }
  apply(p);
}
export function initTheme() {
  apply(currentTheme());
  mq().addEventListener("change", () => { if (currentTheme() === "system") apply("system"); });
}
/** Reads a CSS token at runtime (for canvas/WebGL renderers that can't use CSS). */
export const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--z-${name}`).trim();
