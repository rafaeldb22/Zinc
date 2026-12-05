// Subscription limits of Claude Code / Codex (5-hour and weekly windows), shared by Inicio's «Uso de IA» and the terminal footer.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useData } from "./hooks";

export type Tool = "claude" | "codex";
export type Win = { used: number; resets: number } | null;
export type Limits = { claude: Record<string, { used_percentage?: number; resets_at?: number }> | null; codex: Record<string, { used_percent?: number; resets_at?: number } | null> | null };

const win = (used?: number, resets?: number): Win => (typeof used === "number" ? { used, resets: resets ?? 0 } : null);

/** The 5-hour and weekly windows of one agent; null when there is no data for it. */
export function limitWindows(d: Limits | undefined, tool: Tool): { five: Win; week: Win } {
  if (tool === "claude") { const c = d?.claude; return { five: win(c?.five_hour?.used_percentage, c?.five_hour?.resets_at), week: win(c?.seven_day?.used_percentage, c?.seven_day?.resets_at) }; }
  const x = d?.codex;
  return { five: win(x?.primary?.used_percent, x?.primary?.resets_at), week: win(x?.secondary?.used_percent, x?.secondary?.resets_at) };
}

/** Percent used now: a window whose reset time has passed is back to 0. */
export const usedNow = (w: Win, now = Date.now() / 1000) => (w && w.resets > now ? Math.round(w.used) : 0);

/** Reads ai_limits (useData loads on mount) and re-reads every minute and on window focus while mounted. */
export function useAiLimits() {
  const r = useData(() => invoke<Limits>("ai_limits"), []);
  const { reload } = r;
  useEffect(() => {
    const t = setInterval(reload, 60_000); window.addEventListener("focus", reload);
    return () => { clearInterval(t); window.removeEventListener("focus", reload); };
  }, [reload]);
  return r.data;
}
