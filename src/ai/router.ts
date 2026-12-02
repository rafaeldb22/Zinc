// AIRouter: deterministic provider/model selection. No model is ever asked to choose a model.
import { CHEAP_TASKS, PROVIDER_NAME, type AiConfig, type AiTask, type ProviderId } from "./types";

export interface Candidate { provider: ProviderId; model: string; reason: string }
export interface RouteInput {
  task: AiTask;
  config: AiConfig;
  /** Context includes local-only / confidential material → only local providers qualify. */
  requiresLocal?: boolean;
  /** Manual choice from the conversation's model selector. */
  prefer?: { provider: ProviderId; model: string };
  /** Providers currently cooling down after rate limits / failures. */
  unavailable?: Set<ProviderId>;
  /** Providers with a stored key (or local reachability). */
  available: Set<ProviderId>;
}

/** Default preference per task, mirroring the initial table in the spec; fully overridable in settings. */
const TASK_PREFERENCE: Record<AiTask, ProviderId[]> = {
  classify: ["gemini", "ollama", "openai", "anthropic"],
  tags: ["gemini", "ollama", "openai", "anthropic"],
  concepts: ["gemini", "ollama", "openai", "anthropic"],
  summary_simple: ["gemini", "ollama", "openai", "anthropic"],
  chat: ["gemini", "anthropic", "openai", "ollama"],
  analysis: ["anthropic", "openai", "gemini", "ollama"],
  reasoning: ["anthropic", "openai", "gemini", "ollama"],
  planning: ["anthropic", "openai", "gemini", "ollama"],
  multimodal: ["gemini", "openai", "anthropic", "ollama"],
  embedding: ["ollama", "gemini", "openai"],
};

const CHEAP_MODEL = /(^|[-_.:/])(flash|haiku|mini|nano|lite|small|\d+b)([-_.:]|$)/i;
const NON_CHAT = /embed|tts|whisper|dall|image|audio|realtime|moderation|transcribe|search|computer|aqa|imagen|veo/i;

/** Picks a model for a provider without hardcoding names: configured > default > heuristic over the cached list. */
export function pickModel(config: AiConfig, provider: ProviderId, task: AiTask): string | null {
  const tm = config.taskModels[task];
  if (tm && tm.provider === provider) return tm.model;
  const pc = config.providers[provider];
  if (pc.defaultModel && !CHEAP_TASKS.includes(task)) return pc.defaultModel;
  const chatModels = pc.models.filter((m) => !NON_CHAT.test(m));
  if (CHEAP_TASKS.includes(task)) return chatModels.find((m) => CHEAP_MODEL.test(m)) ?? pc.defaultModel ?? chatModels[0] ?? null;
  return pc.defaultModel ?? chatModels[0] ?? null;
}

export function isFreeProvider(config: AiConfig, p: ProviderId) {
  return p === "ollama" || (p === "gemini" && !!config.providers.gemini.freeTier);
}

/** Which providers a mode allows at all (budget checks come later, per call). */
export function allowedByMode(config: AiConfig, p: ProviderId): boolean {
  switch (config.mode) {
    case "private": return p === "ollama";
    case "free": return isFreeProvider(config, p);
    case "balanced": return true;
    case "quality": return true;
  }
}

export function route(i: RouteInput): Candidate[] {
  const { config, task } = i;
  const ok = (p: ProviderId) =>
    config.providers[p].enabled && i.available.has(p) && !i.unavailable?.has(p) && allowedByMode(config, p) && (!i.requiresLocal || p === "ollama");
  const out: Candidate[] = [];
  const push = (c: Candidate) => { if (!out.some((o) => o.provider === c.provider && o.model === c.model)) out.push(c); };

  if (i.prefer && ok(i.prefer.provider)) push({ ...i.prefer, reason: "Modelo elegido manualmente" });
  const tm = config.taskModels[task];
  if (tm && ok(tm.provider)) push({ ...tm, reason: `Modelo configurado para «${task}»` });

  let order = [...TASK_PREFERENCE[task]];
  if (config.mode === "balanced" || (config.mode === "quality" && CHEAP_TASKS.includes(task))) {
    // Local and free first; paid providers remain as budget-gated fallbacks.
    order.sort((a, b) => Number(!isFreeProvider(config, a)) - Number(!isFreeProvider(config, b)));
  }
  order = order.filter(ok).sort((a, b) => order.indexOf(a) - order.indexOf(b) || config.providers[a].priority - config.providers[b].priority);
  for (const p of order) {
    const model = pickModel(config, p, task);
    if (model) push({ provider: p, model, reason: `${PROVIDER_NAME[p]}: preferido para esta tarea en modo ${config.mode}${isFreeProvider(config, p) ? " (sin coste)" : ""}` });
  }
  if (i.requiresLocal && !out.length) return [];
  return out;
}
