// Pure mapping of assistant tool events to step cards and orb states (no UI, no I/O).
export type OrbState = "idle" | "listening" | "thinking" | "speaking";
export const ORB_LABEL: Record<OrbState, string> = { idle: "Escríbeme", listening: "Escuchando", thinking: "Pensando", speaking: "Hablando" };
/** `voice` is reserved for the local voice phase; text-only answers are idle or thinking. */
export const orbState = (i: { busy: boolean; voice?: "listening" | "speaking" }): OrbState => i.voice ?? (i.busy ? "thinking" : "idle");

export type StepIcon = "search" | "file" | "list" | "calendar" | "target" | "graph" | "journal" | "create" | "memory" | "tool";
export interface StepEvent { id: string; tool: string; args: Record<string, unknown>; state: "running" | "done" | "error"; result?: string; ms?: number }
export interface StepCard { id: string; icon: StepIcon; title: string; detail: string; state: StepEvent["state"]; ms?: number; links: { ref?: string; title: string }[]; /** Notes found by a search, with an excerpt (for the notes card of the Voz view). */ hits: { ref?: string; title: string; excerpt: string }[] }

const META: Record<string, { icon: StepIcon; run: string; done: string }> = {
  search_documents: { icon: "search", run: "Buscando en tus notas", done: "Búsqueda en tus notas" },
  get_document: { icon: "file", run: "Abriendo documento", done: "Documento leído" },
  list_tasks: { icon: "list", run: "Consultando tareas", done: "Tareas consultadas" },
  list_projects: { icon: "list", run: "Consultando proyectos", done: "Proyectos consultados" },
  get_calendar: { icon: "calendar", run: "Mirando el calendario", done: "Calendario consultado" },
  list_goals: { icon: "target", run: "Consultando objetivos", done: "Objetivos consultados" },
  graph_neighbors: { icon: "graph", run: "Recorriendo el grafo", done: "Vecinos en el grafo" },
  get_journal: { icon: "journal", run: "Leyendo el diario", done: "Diario leído" },
  propose_task: { icon: "create", run: "Preparando tarea", done: "Propuesta: crear tarea" },
  propose_event: { icon: "calendar", run: "Preparando evento", done: "Propuesta: crear evento" },
  draft_note: { icon: "file", run: "Redactando nota", done: "Propuesta: crear nota" },
  propose_project_update: { icon: "create", run: "Preparando cambio", done: "Propuesta: actualizar proyecto" },
  suggest_connection: { icon: "graph", run: "Preparando relación", done: "Propuesta: relacionar notas" },
  remember: { icon: "memory", run: "Preparando recuerdo", done: "Propuesta: guardar en memoria" },
};

const count = (r: string) => { try { const v = JSON.parse(r); return Array.isArray(v) ? v : null; } catch { return null; } };
const plural = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;

export function describeStep(e: StepEvent): StepCard {
  const m = META[e.tool] ?? { icon: "tool" as const, run: e.tool, done: e.tool };
  const a = e.args, arg = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
  const base = { id: e.id, icon: m.icon, state: e.state, ms: e.ms, links: [] as StepCard["links"], hits: [] as StepCard["hits"] };
  if (e.state === "running") return { ...base, title: m.run, detail: arg("query") || arg("title") || arg("project") || "" };
  if (e.state === "error") return { ...base, title: m.done, detail: e.result ?? "Falló" };
  const r = e.result ?? "", rows = count(r);
  switch (e.tool) {
    case "search_documents": {
      const hits = (rows ?? []) as { ref?: string; titulo?: string; fragmento?: string }[];
      return { ...base, hits: hits.filter((h) => h.titulo).slice(0, 5).map((h) => ({ ref: h.ref, title: h.titulo!, excerpt: (h.fragmento ?? "").replace(/<[^>]*>|\[\[|\]\]/g, "").replace(/\s+/g, " ").trim() })), title: m.done, detail: `«${arg("query")}» · ${plural(hits.length, "resultado", "resultados")}`, links: hits.slice(0, 5).filter((h) => h.titulo).map((h) => ({ ref: h.ref, title: h.titulo! })) };
    }
    case "get_document": return { ...base, title: m.done, detail: arg("title"), links: /^No existe|restringido/.test(r) ? [] : [{ title: arg("title") }] };
    case "list_tasks": case "list_projects": case "list_goals": case "get_calendar":
      return { ...base, title: m.done, detail: rows ? plural(rows.length, "elemento", "elementos") : "Sin datos" };
    case "graph_neighbors": return { ...base, title: m.done, detail: `${arg("title")} · ${rows ? plural(rows.length, "vecino", "vecinos") : "sin datos"}`, links: [{ title: arg("title") }] };
    case "get_journal": return { ...base, title: m.done, detail: `${arg("date")} · ${/^Sin entrada|restringido/.test(r) ? "sin contenido" : "leído"}` };
    default: return { ...base, title: m.done, detail: arg("title") || arg("project") || arg("content").slice(0, 80) || arg("a") };
  }
}

/** Folds a stream of events into ordered cards (one per id, updated in place). */
export function foldSteps(cards: StepCard[], e: StepEvent): StepCard[] {
  const c = describeStep(e), i = cards.findIndex((x) => x.id === e.id);
  return i < 0 ? [...cards, c] : cards.map((x, j) => (j === i ? c : x));
}

/** Tools shown in a circle around the orb; a tool call lights the one it belongs to. */
export const RING = [
  { id: "notes", label: "Notas", icon: "file", tools: ["search_documents", "get_document", "draft_note"] },
  { id: "tasks", label: "Tareas", icon: "list", tools: ["list_tasks", "propose_task"] },
  { id: "projects", label: "Proyectos", icon: "tool", tools: ["list_projects", "propose_project_update"] },
  { id: "calendar", label: "Calendario", icon: "calendar", tools: ["get_calendar", "propose_event"] },
  { id: "goals", label: "Objetivos", icon: "target", tools: ["list_goals"] },
  { id: "graph", label: "Grafo", icon: "graph", tools: ["graph_neighbors", "suggest_connection"] },
  { id: "journal", label: "Diario", icon: "journal", tools: ["get_journal"] },
  { id: "memory", label: "Memoria", icon: "memory", tools: ["remember"] },
] as const satisfies readonly { id: string; label: string; icon: StepIcon; tools: readonly string[] }[];
export const ringOf = (tool: string): string | null => RING.find((r) => (r.tools as readonly string[]).includes(tool))?.id ?? null;
