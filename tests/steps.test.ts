import { describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { describeStep, foldSteps, orbState, ringOf, type StepCard } from "../src/ai/steps";
import { ask } from "../src/ai/assistant";
import { setSetting } from "../src/core/services/settings";
import { createDoc } from "../src/core/services/documents";
import { DEFAULT_AI_CONFIG } from "../src/ai/types";
import { fakePlatform } from "./fakePlatform";

describe("orb state", () => {
  it("is thinking while busy and idle otherwise; voice overrides", () => {
    expect(orbState({ busy: false })).toBe("idle");
    expect(orbState({ busy: true })).toBe("thinking");
    expect(orbState({ busy: true, voice: "speaking" })).toBe("speaking");
    expect(orbState({ busy: false, voice: "listening" })).toBe("listening");
  });
});

describe("ring", () => {
  it("maps tools to their ring item and ignores unknown ones", () => {
    expect(ringOf("search_documents")).toBe("notes");
    expect(ringOf("propose_event")).toBe("calendar");
    expect(ringOf("nope")).toBeNull();
  });
});

describe("step cards", () => {
  it("maps search results to links and counts", () => {
    const c = describeStep({ id: "1", tool: "search_documents", args: { query: "zinc" }, state: "done", ms: 12, result: JSON.stringify([{ ref: "doc:a", titulo: "Zinc" }, { ref: "doc:b", titulo: "Plan" }]) });
    expect(c.detail).toContain("2 resultados");
    expect(c.links).toEqual([{ ref: "doc:a", title: "Zinc" }, { ref: "doc:b", title: "Plan" }]);
    expect(c.icon).toBe("search");
  });
  it("handles running, error, unknown tools and restricted documents", () => {
    expect(describeStep({ id: "1", tool: "list_tasks", args: {}, state: "running" }).title).toBe("Consultando tareas");
    expect(describeStep({ id: "1", tool: "x", args: {}, state: "error", result: "boom" })).toMatchObject({ detail: "boom", icon: "tool" });
    expect(describeStep({ id: "1", tool: "get_document", args: { title: "T" }, state: "done", result: "Documento restringido por la configuración de privacidad." }).links).toEqual([]);
    expect(describeStep({ id: "1", tool: "propose_task", args: { title: "Comprar" }, state: "done", result: "propuesta" }).title).toMatch(/Propuesta/);
  });
  it("folds events updating the same card in place", () => {
    let cards: StepCard[] = [];
    cards = foldSteps(cards, { id: "1", tool: "list_goals", args: {}, state: "running" });
    cards = foldSteps(cards, { id: "2", tool: "list_projects", args: {}, state: "running" });
    cards = foldSteps(cards, { id: "1", tool: "list_goals", args: {}, state: "done", result: "[]" });
    expect(cards.map((c) => [c.id, c.state])).toEqual([["1", "done"], ["2", "running"]]);
  });
});

describe("ask() emits step events", () => {
  it("running then done for a read tool, and error for invalid args", async () => {
    const db = await freshDb();
    await createDoc(db, { title: "Zinc plan", content: "plan de zinc" });
    await setSetting(db, "ai.config", { ...DEFAULT_AI_CONFIG, mode: "balanced", providers: { ...DEFAULT_AI_CONFIG.providers, ollama: { ...DEFAULT_AI_CONFIG.providers.ollama, enabled: false }, gemini: { enabled: true, models: ["g"], freeTier: true, priority: 1 } } });
    const replies = ['```zinc-tool\n{"tool":"search_documents","args":{"query":"zinc"}}\n```\n```zinc-tool\n{"tool":"get_journal","args":{"date":"mal"}}\n```', "listo"];
    const p = fakePlatform();
    p.secretHas = async (n) => n === "ai.gemini";
    p.aiRequest = async () => ({ status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: replies.shift() }] } }] }) });
    const ev: string[] = [];
    await ask(db, p, { history: [], question: "busca zinc", onStep: (e) => ev.push(`${e.tool}:${e.state}`) });
    expect(ev).toEqual(["search_documents:running", "search_documents:done", "get_journal:error"]);
  });
});
