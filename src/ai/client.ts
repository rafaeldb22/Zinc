// Single entry point for every AI call: route → budget gate → call → record usage → bounded
// retries → fallback to the next authorized candidate (with a visible notice).
import type { Db } from "../core/db/types";
import type { Platform } from "../core/platform";
import { getSetting } from "../core/services/settings";
import { checkBudget, currentSpend, estimateCost, estimateTokens, recordUsage } from "./budget";
import { makeProvider } from "./providers";
import { route, type Candidate } from "./router";
import {
  DEFAULT_AI_CONFIG, DEFAULT_BUDGET, PROVIDER_NAME, ProviderError,
  type AiConfig, type AiTask, type BudgetConfig, type ChatMessage, type Pricing, type ProviderId,
} from "./types";

export async function loadAiConfig(db: Db): Promise<AiConfig> {
  const c = await getSetting<Partial<AiConfig>>(db, "ai.config", {});
  return {
    ...DEFAULT_AI_CONFIG, ...c,
    providers: Object.fromEntries((Object.keys(DEFAULT_AI_CONFIG.providers) as ProviderId[]).map((p) => [p, { ...DEFAULT_AI_CONFIG.providers[p], ...c.providers?.[p] }])) as AiConfig["providers"],
  };
}
export const loadBudget = async (db: Db) => ({ ...DEFAULT_BUDGET, ...(await getSetting<Partial<BudgetConfig>>(db, "ai.budget", {})) });
export const loadPricing = (db: Db) => getSetting<Pricing>(db, "ai.pricing", {});

export interface RunOptions {
  task: AiTask;
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  json?: boolean;
  onDelta?: (t: string) => void;
  requiresLocal?: boolean;
  prefer?: { provider: ProviderId; model: string };
  automationId?: string | null;
  /** Upper bound for this single call (per-automation budgets). Free calls always fit. */
  maxCostUsd?: number;
  /** Asked before a paid call above the confirmation threshold. Missing → refuse. */
  confirm?: (info: { provider: ProviderId; model: string; usd: number }) => Promise<boolean>;
}
export interface RunResult { text: string; provider: ProviderId; model: string; notices: string[]; costUsd: number }

export class NoProviderError extends Error {}

const cooldown = new Map<ProviderId, number>();
const listeners = new Set<(s: { busy: number; provider?: ProviderId; model?: string }) => void>();
let busy = 0;
/** Activity indicator feed for the UI (busy count + provider in use). */
export const aiActivity = { on(f: (s: { busy: number; provider?: ProviderId; model?: string }) => void) { listeners.add(f); return () => listeners.delete(f); } };
const emit = (s: { provider?: ProviderId; model?: string }) => { for (const f of listeners) f({ busy, ...s }); };

/** Providers that can be used right now: stored key for remote ones, enabled flag for Ollama. */
export async function availableProviders(p: Platform, config: AiConfig): Promise<Set<ProviderId>> {
  const out = new Set<ProviderId>();
  for (const id of ["gemini", "anthropic", "openai"] as ProviderId[]) {
    if (config.providers[id].enabled && (await p.secretHas(`ai.${id}`).catch(() => false))) out.add(id);
  }
  if (config.providers.ollama.enabled) out.add("ollama");
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runAI(db: Db, platform: Platform, o: RunOptions): Promise<RunResult> {
  const [config, budget, pricing] = await Promise.all([loadAiConfig(db), loadBudget(db), loadPricing(db)]);
  const now = Date.now();
  const unavailable = new Set([...cooldown].filter(([, until]) => until > now).map(([p]) => p));
  const candidates = route({ task: o.task, config, requiresLocal: o.requiresLocal, prefer: o.prefer, unavailable, available: await availableProviders(platform, config) });
  if (!candidates.length) {
    throw new NoProviderError(o.requiresLocal
      ? "El contexto contiene información de solo procesamiento local y no hay un proveedor local (Ollama) activo."
      : config.mode === "private" ? "Modo privado: activa Ollama para usar IA local." : "No hay ningún proveedor de IA configurado y permitido por el modo actual.");
  }
  const notices: string[] = [];
  const inputText = (o.system ?? "") + o.messages.map((m) => m.content).join("\n");
  let lastErr: unknown = null;

  for (const [i, c] of candidates.entries()) {
    const refused = await gate(db, config, budget, pricing, c, estimateTokens(inputText), o);
    if (refused) { notices.push(`${PROVIDER_NAME[c.provider]} omitido: ${refused}`); continue; }
    if (i > 0 && lastErr) notices.push(`Cambio de proveedor → ${PROVIDER_NAME[c.provider]} (${c.model})`);
    const provider = makeProvider(platform, c.provider, config.providers[c.provider].baseUrl);
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = Date.now();
      busy++; emit({ provider: c.provider, model: c.model });
      try {
        const req = { model: c.model, system: o.system, messages: o.messages, maxTokens: o.maxTokens, json: o.json };
        const r = o.onDelta ? await provider.stream(req, o.onDelta) : await provider.chat(req);
        const inT = r.inputTokens ?? estimateTokens(inputText), outT = r.outputTokens ?? estimateTokens(r.text);
        const cost = estimateCost(config, pricing, c.provider, c.model, inT, outT);
        await recordUsage(db, { provider: c.provider, model: c.model, task: o.task, inputTokens: r.inputTokens, outputTokens: r.outputTokens,
          latencyMs: Date.now() - started, costUsd: cost.usd, costKnown: cost.known, result: "ok", reason: c.reason, automationId: o.automationId });
        return { text: r.text, provider: c.provider, model: c.model, notices, costUsd: cost.usd };
      } catch (e) {
        lastErr = e;
        const pe = e instanceof ProviderError ? e : null;
        await recordUsage(db, { provider: c.provider, model: c.model, task: o.task, inputTokens: null, outputTokens: null,
          latencyMs: Date.now() - started, costUsd: 0, costKnown: true, result: `error: ${String(e instanceof Error ? e.message : e).slice(0, 300)}`, reason: c.reason, automationId: o.automationId });
        if (pe?.status === 429) { cooldown.set(c.provider, Date.now() + (pe.retryAfterMs ?? 60_000)); break; }
        if (!pe?.retryable || attempt === 1 || o.onDelta) break; // never replay a half-streamed answer
        await sleep(800 * (attempt + 1));
      } finally { busy--; emit({}); }
    }
    notices.push(`${PROVIDER_NAME[c.provider]} falló: ${String(lastErr instanceof Error ? lastErr.message : lastErr).slice(0, 160)}`);
  }
  const err = new Error(notices.length ? notices.join(" · ") : String(lastErr));
  throw err;
}

async function gate(db: Db, config: AiConfig, budget: BudgetConfig, pricing: Pricing, c: Candidate, inTokens: number, o: RunOptions): Promise<string | null> {
  const est = estimateCost(config, pricing, c.provider, c.model, inTokens, Math.min(o.maxTokens ?? 2048, 2048));
  const d = checkBudget(budget, await currentSpend(db, c.provider), est, c.provider);
  if (!d.ok) return d.reason;
  if (o.maxCostUsd !== undefined && !est.free && est.usd > o.maxCostUsd) return `excede el presupuesto de esta automatización (${o.maxCostUsd.toFixed(2)} USD)`;
  if (d.confirm) {
    const yes = o.confirm ? await o.confirm({ provider: c.provider, model: c.model, usd: est.usd }) : false;
    if (!yes) return "operación de pago no confirmada";
  }
  return null;
}

/** Extracts the first JSON object/array from a model reply (tolerates code fences). */
export function parseJsonReply<T>(text: string): T | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = (fenced?.[1] ?? text).trim();
  const start = raw.search(/[[{]/);
  if (start < 0) return null;
  for (let end = raw.length; end > start; end--) {
    const ch = raw[end - 1];
    if (ch !== "}" && ch !== "]") continue;
    try { return JSON.parse(raw.slice(start, end)) as T; } catch { /* shrink */ }
  }
  return null;
}
