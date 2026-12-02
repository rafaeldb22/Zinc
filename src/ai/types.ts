export type ProviderId = "gemini" | "anthropic" | "openai" | "ollama";
export const PROVIDER_NAME: Record<ProviderId, string> = { gemini: "Google Gemini", anthropic: "Anthropic Claude", openai: "OpenAI", ollama: "Ollama (local)" };
export const EXTERNAL_PROVIDERS: ProviderId[] = ["gemini", "anthropic", "openai"];
export const isLocalProvider = (p: ProviderId) => p === "ollama";

export type AiTask =
  | "classify" | "tags" | "concepts" | "summary_simple"   // cheap, high volume
  | "chat" | "analysis" | "reasoning" | "planning"        // conversational / complex
  | "multimodal" | "embedding";
export const TASK_LABEL: Record<AiTask, string> = {
  classify: "Clasificación de documentos", tags: "Generación de etiquetas", concepts: "Extracción de conceptos", summary_simple: "Resúmenes sencillos",
  chat: "Conversación", analysis: "Análisis complejo", reasoning: "Razonamiento profundo", planning: "Planificación estratégica",
  multimodal: "Análisis multimodal", embedding: "Embeddings",
};
export const CHEAP_TASKS: AiTask[] = ["classify", "tags", "concepts", "summary_simple"];

export interface ChatMessage { role: "user" | "assistant"; content: string }
export interface ChatRequest { model: string; system?: string; messages: ChatMessage[]; maxTokens?: number; temperature?: number; json?: boolean }
export interface ChatResult { text: string; inputTokens: number | null; outputTokens: number | null }

export interface ModelInfo { id: string; label: string; embedding?: boolean }

/** Common abstraction over providers. HTTP goes through the Rust proxy, which owns the keys. */
export interface AIProvider {
  id: ProviderId;
  listModels(): Promise<ModelInfo[]>;
  chat(req: ChatRequest): Promise<ChatResult>;
  stream(req: ChatRequest, onDelta: (t: string) => void): Promise<ChatResult>;
  embed?(model: string, texts: string[]): Promise<number[][]>;
}

export class ProviderError extends Error {
  constructor(message: string, public provider: ProviderId, public status: number | null, public retryable: boolean, public retryAfterMs: number | null = null) {
    super(message);
  }
}

export type AiMode = "free" | "balanced" | "quality" | "private";
export const MODE_LABEL: Record<AiMode, string> = { free: "Gratuito estricto", balanced: "Equilibrado", quality: "Máxima calidad", private: "Privado (solo local)" };

export interface ProviderConfig {
  enabled: boolean;
  defaultModel?: string;
  models: string[];          // cached from listModels(); never hardcoded
  /** Gemini only: user confirms they use the free tier, so calls are costed at 0. */
  freeTier?: boolean;
  baseUrl?: string;          // Ollama only (must be localhost)
  priority: number;          // lower = preferred among equals
}

export interface AiConfig {
  mode: AiMode;
  providers: Record<ProviderId, ProviderConfig>;
  taskModels: Partial<Record<AiTask, { provider: ProviderId; model: string }>>;
  embeddings: { provider: ProviderId | "none"; model?: string };
  allowConfidentialExternal: boolean;
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  mode: "free",
  providers: {
    gemini: { enabled: false, models: [], freeTier: true, priority: 1 },
    anthropic: { enabled: false, models: [], priority: 2 },
    openai: { enabled: false, models: [], priority: 3 },
    ollama: { enabled: false, models: [], baseUrl: "http://localhost:11434", priority: 0 },
  },
  taskModels: {},
  embeddings: { provider: "none" },
  allowConfidentialExternal: false,
};

/** USD per 1M tokens, entered by the user (prices change; nothing is hardcoded). Key: "provider/model". */
export type Pricing = Record<string, { input: number; output: number }>;

export interface BudgetConfig {
  dailyUsd: number; weeklyUsd: number; monthlyUsd: number;
  maxRequestsPerDay: number;
  perProviderMonthlyUsd: Partial<Record<ProviderId, number>>;
  confirmAboveUsd: number;
  warnAt: number[];
}
/** Paid budget starts at zero: no paid call can happen until the user configures it. */
export const DEFAULT_BUDGET: BudgetConfig = {
  dailyUsd: 0, weeklyUsd: 0, monthlyUsd: 0, maxRequestsPerDay: 300, perProviderMonthlyUsd: {}, confirmAboveUsd: 0.05, warnAt: [0.5, 0.8, 1],
};
