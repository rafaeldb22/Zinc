// Provider adapters. Each speaks its official REST API through the backend proxy (`ai_request` /
// `ai_stream`), which adds the API key from Windows Credential Manager.
import type { Platform } from "../core/platform";
import { ProviderError, type AIProvider, type ChatRequest, type ChatResult, type ModelInfo, type ProviderId } from "./types";

type Http = Pick<Platform, "aiRequest" | "aiStream">;

function fail(provider: ProviderId, status: number, body: string): never {
  let msg = body.slice(0, 400);
  try { const j = JSON.parse(body); msg = j.error?.message ?? j.error ?? j.message ?? msg; } catch { /* raw text */ }
  const retryable = status === 429 || status >= 500 || status === 0;
  throw new ProviderError(`${provider} HTTP ${status}: ${typeof msg === "string" ? msg : JSON.stringify(msg)}`, provider, status, retryable);
}

export const OLLAMA_DOWN = "Ollama no está en marcha: ábrelo o ejecuta `ollama serve`. También puedes elegir otro servicio en Ajustes > IA.";

/** A refused connection to Ollama means it is not running: say what to do instead of the raw transport error. */
export function friendly(provider: ProviderId, e: unknown): string {
  const m = String(e);
  if (provider === "ollama" && !/HTTP \d+/.test(m) && /error sending request|connection refused|refused|connect|os error 10061|tcp/i.test(m))
    return OLLAMA_DOWN;
  return m;
}

async function call(http: Http, provider: ProviderId, method: "GET" | "POST", path: string, body?: unknown, base_url?: string) {
  let r;
  try { r = await http.aiRequest({ provider, method, path, body, base_url }); }
  catch (e) { throw new ProviderError(friendly(provider, e), provider, null, !/clave API/.test(String(e))); }
  if (r.status >= 400) fail(provider, r.status, r.body);
  return JSON.parse(r.body);
}

/** Splits a byte stream into complete lines, keeping the partial tail between chunks. */
export function lineSplitter(onLine: (line: string) => void) {
  let buf = "";
  return {
    push(chunk: string) { buf += chunk; const lines = buf.split(/\r?\n/); buf = lines.pop() ?? ""; for (const l of lines) onLine(l); },
    end() { if (buf) onLine(buf); buf = ""; },
  };
}

async function sse(http: Http, provider: ProviderId, path: string, body: unknown, onData: (json: any) => void, base_url?: string) {
  let streamError: unknown = null; // errors thrown inside the channel callback can't reach the awaiter
  const split = lineSplitter((line) => {
    const data = line.startsWith("data:") ? line.slice(5).trim() : line.trim().startsWith("{") ? line.trim() : "";
    if (!data || data === "[DONE]") return;
    let json;
    try { json = JSON.parse(data); } catch { return; /* keep-alive or partial */ }
    try { onData(json); } catch (e) { streamError ??= e; }
  });
  try { await http.aiStream({ provider, method: "POST", path, body, base_url }, (c) => split.push(c)); }
  catch (e) {
    const m = String(e).match(/HTTP (\d+)/);
    const status = m ? Number(m[1]) : null;
    throw new ProviderError(friendly(provider, e), provider, status, status === null || status === 429 || status >= 500);
  }
  split.end();
  if (streamError) throw streamError;
}

// ---------------- Gemini ----------------
export function gemini(http: Http): AIProvider {
  const body = (r: ChatRequest) => ({
    contents: r.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    ...(r.system ? { systemInstruction: { parts: [{ text: r.system }] } } : {}),
    generationConfig: { maxOutputTokens: r.maxTokens ?? 2048, temperature: r.temperature ?? 0.4, ...(r.json ? { responseMimeType: "application/json" } : {}) },
  });
  const model = (m: string) => (m.startsWith("models/") ? m : `models/${m}`);
  const text = (j: any) => (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
  return {
    id: "gemini",
    async listModels(): Promise<ModelInfo[]> {
      const out: ModelInfo[] = [];
      let token = "";
      do {
        const j = await call(http, "gemini", "GET", `/v1beta/models?pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
        for (const m of j.models ?? []) {
          const methods: string[] = m.supportedGenerationMethods ?? [];
          if (methods.includes("generateContent") || methods.includes("embedContent")) {
            out.push({ id: String(m.name).replace(/^models\//, ""), label: m.displayName ?? m.name, embedding: methods.includes("embedContent") && !methods.includes("generateContent") });
          }
        }
        token = j.nextPageToken ?? "";
      } while (token);
      return out;
    },
    async chat(r) {
      const j = await call(http, "gemini", "POST", `/v1beta/${model(r.model)}:generateContent`, body(r));
      return { text: text(j), inputTokens: j.usageMetadata?.promptTokenCount ?? null, outputTokens: j.usageMetadata?.candidatesTokenCount ?? null };
    },
    async stream(r, onDelta) {
      let out = "", usage: any = null;
      await sse(http, "gemini", `/v1beta/${model(r.model)}:streamGenerateContent?alt=sse`, body(r), (j) => {
        const t = text(j); if (t) { out += t; onDelta(t); }
        if (j.usageMetadata) usage = j.usageMetadata;
      });
      return { text: out, inputTokens: usage?.promptTokenCount ?? null, outputTokens: usage?.candidatesTokenCount ?? null };
    },
    async embed(m, texts) {
      const j = await call(http, "gemini", "POST", `/v1beta/${model(m)}:batchEmbedContents`, {
        requests: texts.map((t) => ({ model: model(m), content: { parts: [{ text: t }] } })),
      });
      return (j.embeddings ?? []).map((e: any) => e.values as number[]);
    },
  };
}

// ---------------- Anthropic ----------------
export function anthropic(http: Http): AIProvider {
  const body = (r: ChatRequest, stream: boolean) => ({
    model: r.model, max_tokens: r.maxTokens ?? 2048, temperature: r.temperature ?? 0.4, stream,
    ...(r.system ? { system: r.system } : {}),
    messages: r.messages.map((m) => ({ role: m.role, content: m.content })),
  });
  return {
    id: "anthropic",
    async listModels() {
      const out: ModelInfo[] = [];
      let after = "";
      for (let page = 0; page < 10; page++) {
        const j = await call(http, "anthropic", "GET", `/v1/models?limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ""}`);
        for (const m of j.data ?? []) out.push({ id: m.id, label: m.display_name ?? m.id });
        if (!j.has_more) break;
        after = j.last_id;
      }
      return out;
    },
    async chat(r) {
      const j = await call(http, "anthropic", "POST", "/v1/messages", body(r, false));
      return { text: (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join(""), inputTokens: j.usage?.input_tokens ?? null, outputTokens: j.usage?.output_tokens ?? null };
    },
    async stream(r, onDelta) {
      let out = "", input: number | null = null, output: number | null = null;
      await sse(http, "anthropic", "/v1/messages", body(r, true), (j) => {
        if (j.type === "content_block_delta" && j.delta?.type === "text_delta") { out += j.delta.text; onDelta(j.delta.text); }
        if (j.type === "message_start") input = j.message?.usage?.input_tokens ?? null;
        if (j.type === "message_delta") output = j.usage?.output_tokens ?? output;
        if (j.type === "error") throw new ProviderError(j.error?.message ?? "error", "anthropic", null, true);
      });
      return { text: out, inputTokens: input, outputTokens: output };
    },
  };
}

// ---------------- OpenAI ----------------
export function openai(http: Http): AIProvider {
  const body = (r: ChatRequest, stream: boolean) => ({
    model: r.model, stream, max_completion_tokens: r.maxTokens ?? 2048,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
    ...(r.json ? { response_format: { type: "json_object" } } : {}),
    messages: [...(r.system ? [{ role: "system", content: r.system }] : []), ...r.messages],
  });
  return {
    id: "openai",
    async listModels() {
      const j = await call(http, "openai", "GET", "/v1/models");
      return (j.data ?? []).map((m: any) => ({ id: m.id, label: m.id, embedding: String(m.id).includes("embedding") }))
        .sort((a: ModelInfo, b: ModelInfo) => a.id.localeCompare(b.id));
    },
    async chat(r) {
      const j = await call(http, "openai", "POST", "/v1/chat/completions", body(r, false));
      return { text: j.choices?.[0]?.message?.content ?? "", inputTokens: j.usage?.prompt_tokens ?? null, outputTokens: j.usage?.completion_tokens ?? null };
    },
    async stream(r, onDelta) {
      let out = "", usage: any = null;
      await sse(http, "openai", "/v1/chat/completions", body(r, true), (j) => {
        const t = j.choices?.[0]?.delta?.content; if (t) { out += t; onDelta(t); }
        if (j.usage) usage = j.usage;
      });
      return { text: out, inputTokens: usage?.prompt_tokens ?? null, outputTokens: usage?.completion_tokens ?? null };
    },
    async embed(model, texts) {
      const j = await call(http, "openai", "POST", "/v1/embeddings", { model, input: texts });
      return (j.data ?? []).sort((a: any, b: any) => a.index - b.index).map((d: any) => d.embedding as number[]);
    },
  };
}

// ---------------- Ollama (local) ----------------
export function ollama(http: Http, baseUrl?: string): AIProvider {
  const body = (r: ChatRequest, stream: boolean) => ({
    model: r.model, stream, ...(r.json ? { format: "json" } : {}),
    options: { temperature: r.temperature ?? 0.4, num_predict: r.maxTokens ?? 2048 },
    messages: [...(r.system ? [{ role: "system", content: r.system }] : []), ...r.messages],
  });
  return {
    id: "ollama",
    async listModels() {
      const j = await call(http, "ollama", "GET", "/api/tags", undefined, baseUrl);
      return (j.models ?? []).map((m: any) => ({ id: m.name, label: m.name, embedding: /embed/i.test(m.name) }));
    },
    async chat(r) {
      const j = await call(http, "ollama", "POST", "/api/chat", body(r, false), baseUrl);
      return { text: j.message?.content ?? "", inputTokens: j.prompt_eval_count ?? null, outputTokens: j.eval_count ?? null };
    },
    async stream(r, onDelta) {
      let out = "", input: number | null = null, output: number | null = null;
      await sse(http, "ollama", "/api/chat", body(r, true), (j) => {
        const t = j.message?.content; if (t) { out += t; onDelta(t); }
        if (j.done) { input = j.prompt_eval_count ?? null; output = j.eval_count ?? null; }
      }, baseUrl);
      return { text: out, inputTokens: input, outputTokens: output };
    },
    async embed(model, texts) {
      const j = await call(http, "ollama", "POST", "/api/embed", { model, input: texts }, baseUrl);
      return j.embeddings ?? [];
    },
  };
}

export function makeProvider(http: Http, id: ProviderId, baseUrl?: string): AIProvider {
  switch (id) {
    case "gemini": return gemini(http);
    case "anthropic": return anthropic(http);
    case "openai": return openai(http);
    case "ollama": return ollama(http, baseUrl);
  }
}

export type { ChatResult };
