import type { Db } from "../core/db/types";
import { nowIso } from "../core/util";
import { isFreeProvider } from "./router";
import type { AiConfig, AiTask, BudgetConfig, Pricing, ProviderId } from "./types";

export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export interface CostEstimate { usd: number; known: boolean; free: boolean }

export function estimateCost(config: AiConfig, pricing: Pricing, provider: ProviderId, model: string, inputTokens: number, outputTokens: number): CostEstimate {
  if (isFreeProvider(config, provider)) return { usd: 0, known: true, free: true };
  const p = pricing[`${provider}/${model}`];
  if (!p) return { usd: 0, known: false, free: false };
  return { usd: (inputTokens * p.input + outputTokens * p.output) / 1_000_000, known: true, free: false };
}

export interface Spend { day: number; week: number; month: number; requestsToday: number; providerMonth: number }

export async function currentSpend(db: Db, provider: ProviderId, now = new Date()): Promise<Spend> {
  const weekStart = new Date(now); weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7)); weekStart.setHours(0, 0, 0, 0);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  const [r] = await db.query<Spend>(
    `SELECT
       coalesce(sum(CASE WHEN created_at >= ?1 THEN cost_usd END), 0) AS day,
       coalesce(sum(CASE WHEN created_at >= ?2 THEN cost_usd END), 0) AS week,
       coalesce(sum(cost_usd), 0) AS month,
       coalesce(sum(CASE WHEN created_at >= ?1 THEN 1 END), 0) AS requestsToday,
       coalesce(sum(CASE WHEN provider = ?4 THEN cost_usd END), 0) AS providerMonth
     FROM ai_usage WHERE created_at >= ?3`,
    [dayStart.toISOString(), weekStart.toISOString(), monthStart.toISOString(), provider]);
  return r!;
}

export type BudgetDecision = { ok: true; confirm: boolean; warning?: string } | { ok: false; reason: string };

/**
 * Conservative gate run before every call. Free/local calls only count against the request cap.
 * Paid calls need a known price and room in every configured budget; unknown cost is refused.
 */
export function checkBudget(b: BudgetConfig, spend: Spend, est: CostEstimate, provider: ProviderId): BudgetDecision {
  if (spend.requestsToday >= b.maxRequestsPerDay) return { ok: false, reason: `Límite diario de ${b.maxRequestsPerDay} solicitudes alcanzado` };
  if (est.free) return { ok: true, confirm: false };
  if (!est.known) return { ok: false, reason: "No se conoce el precio de este modelo; introdúcelo en Configuración → Presupuestos para permitir llamadas de pago" };
  const limits: [string, number, number][] = [
    ["diario", b.dailyUsd, spend.day], ["semanal", b.weeklyUsd, spend.week], ["mensual", b.monthlyUsd, spend.month],
  ];
  const pp = b.perProviderMonthlyUsd[provider];
  if (pp !== undefined) limits.push([`mensual de ${provider}`, pp, spend.providerMonth]);
  let warning: string | undefined;
  for (const [name, limit, spent] of limits) {
    if (spent + est.usd > limit) return { ok: false, reason: `Presupuesto ${name} insuficiente (${spent.toFixed(4)} / ${limit.toFixed(2)} USD)` };
    const ratio = limit > 0 ? (spent + est.usd) / limit : 1;
    const hit = [...b.warnAt].sort((x, y) => y - x).find((w) => ratio >= w);
    if (hit !== undefined && !warning) warning = `Has usado el ${Math.round(ratio * 100)} % del presupuesto ${name}`;
  }
  return { ok: true, confirm: est.usd >= b.confirmAboveUsd, warning };
}

export interface UsageRecord {
  provider: ProviderId; model: string; task: AiTask; inputTokens: number | null; outputTokens: number | null;
  latencyMs: number; costUsd: number; costKnown: boolean; result: string; reason: string; automationId?: string | null;
}

export async function recordUsage(db: Db, u: UsageRecord) {
  await db.execute(
    `INSERT INTO ai_usage(provider, model, task, input_tokens, output_tokens, latency_ms, cost_usd, cost_known, result, reason, automation_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [u.provider, u.model, u.task, u.inputTokens, u.outputTokens, u.latencyMs, u.costUsd, Number(u.costKnown), u.result, u.reason, u.automationId ?? null, nowIso()]);
}
