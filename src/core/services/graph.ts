import type { Db } from "../db/types";

export type NodeType = "doc" | "note" | "file" | "idea" | "link" | "task" | "project" | "goal" | "event" | "tag" | "concept" | "person" | "subject" | "source" | "missing" | "image";

export interface GraphNode {
  id: string; label: string; type: NodeType; folder: string; projectId: string | null;
  createdAt: string; views: number; x: number | null; y: number | null; pinned: boolean;
  /** Full name (label may be the short `corto:` one) and graph level from the note's `nivel:` header. */
  title?: string; level?: string | null;
}
export interface GraphEdge {
  id: string; source: string; target: string; kind: string; origin: string; status: string;
  confidence: number | null; justification: string | null; createdAt: string | null;
}
export interface GraphData { nodes: GraphNode[]; edges: GraphEdge[] }

export interface GraphQuery { tasks?: boolean; events?: boolean; tags?: boolean; suggested?: boolean; missing?: boolean }

/** Whole knowledge graph from SQLite (filters that only change visibility are applied in the view). */
export async function loadGraph(db: Db, q: GraphQuery = {}): Promise<GraphData> {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const pos = new Map((await db.query<{ ref: string; x: number; y: number; pinned: number }>("SELECT * FROM graph_positions")).map((p) => [p.ref, p]));
  const add = (id: string, label: string, type: NodeType, extra: Partial<GraphNode> = {}) => {
    const p = pos.get(id);
    nodes.push({ id, label, type, folder: "", projectId: null, createdAt: "", views: 0, x: p?.x ?? null, y: p?.y ?? null, pinned: !!p?.pinned, ...extra });
  };

  for (const d of await db.query<{ id: string; title: string; kind: string; folder: string; project_id: string | null; created_at: string; views: number; properties: string }>(
    "SELECT id, title, kind, folder, project_id, created_at, views, properties FROM documents WHERE archived = 0")) {
    let props: Record<string, unknown> = {};
    try { props = JSON.parse(d.properties || "{}") as Record<string, unknown>; } catch { /* malformed header: no level/short name */ }
    const short = typeof props.corto === "string" && props.corto.trim() ? props.corto.trim() : null;
    add(`doc:${d.id}`, short ?? d.title, (["note", "file", "idea", "link"].includes(d.kind) ? d.kind : "doc") as NodeType,
      { folder: d.folder, projectId: d.project_id, createdAt: d.created_at, views: d.views, title: d.title, level: typeof props.nivel === "string" ? props.nivel : null });
    if (d.project_id) edges.push(derived(`doc:${d.id}`, `project:${d.project_id}`, "project"));
  }
  for (const p of await db.query<{ id: string; name: string; created_at: string }>("SELECT id, name, created_at FROM projects WHERE status <> 'archived'")) {
    add(`project:${p.id}`, p.name, "project", { projectId: p.id, createdAt: p.created_at });
  }
  for (const g of await db.query<{ id: string; title: string; created_at: string }>("SELECT id, title, created_at FROM goals WHERE status = 'active'")) {
    add(`goal:${g.id}`, g.title, "goal", { createdAt: g.created_at });
  }
  for (const e of await db.query<{ id: string; type: NodeType; name: string; created_at: string }>("SELECT id, type, name, created_at FROM entities")) {
    add(`entity:${e.id}`, e.name, e.type, { createdAt: e.created_at });
  }
  if (q.tasks) {
    for (const t of await db.query<{ id: string; title: string; project_id: string | null; created_at: string }>(
      "SELECT id, title, project_id, created_at FROM tasks WHERE status NOT IN ('done','cancelled') AND parent_id IS NULL")) {
      add(`task:${t.id}`, t.title, "task", { projectId: t.project_id, createdAt: t.created_at });
      if (t.project_id) edges.push(derived(`task:${t.id}`, `project:${t.project_id}`, "project"));
    }
  }
  if (q.events) {
    for (const e of await db.query<{ id: string; title: string; project_id: string | null; start_at: string }>(
      "SELECT id, title, project_id, start_at FROM events WHERE recurrence IS NOT NULL OR start_at >= date('now','-30 days')")) {
      add(`event:${e.id}`, e.title, "event", { projectId: e.project_id, createdAt: e.start_at });
      if (e.project_id) edges.push(derived(`event:${e.id}`, `project:${e.project_id}`, "project"));
    }
  }
  if (q.tags) {
    for (const t of await db.query<{ id: string; name: string; created_at: string }>("SELECT id, name, created_at FROM tags")) add(`tag:${t.id}`, `#${t.name}`, "tag", { createdAt: t.created_at });
    for (const g of await db.query<{ tag_id: string; ref: string; origin: string }>("SELECT tag_id, ref, origin FROM taggings")) {
      edges.push({ ...derived(g.ref, `tag:${g.tag_id}`, "category"), origin: g.origin === "ai" ? "ai" : "manual" });
    }
  }

  const statuses = q.suggested ? "('accepted','suggested')" : "('accepted')";
  for (const r of await db.query<{ id: string; src: string; dst: string; kind: string; origin: string; status: string; confidence: number | null; justification: string | null; created_at: string }>(
    `SELECT id, src, dst, kind, origin, status, confidence, justification, created_at FROM relations WHERE status IN ${statuses}`)) {
    edges.push({ id: r.id, source: r.src, target: r.dst, kind: r.kind, origin: r.origin, status: r.status, confidence: r.confidence, justification: r.justification, createdAt: r.created_at });
  }

  // Ghost nodes for unresolved [[links]], like Obsidian's "existing files only" toggle.
  const ids = new Set(nodes.map((n) => n.id));
  for (const e of edges) {
    if (q.missing && e.target.startsWith("missing:") && !ids.has(e.target)) { add(e.target, e.target.slice(8), "missing"); ids.add(e.target); }
    // Images embedded with ![[foto.png]] are files in the vault, so they always show.
    if (e.target.startsWith("image:") && !ids.has(e.target)) { add(e.target, e.target.slice(6), "image"); ids.add(e.target); }
  }
  return { nodes, edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}

function derived(source: string, target: string, kind: string): GraphEdge {
  return { id: `${source}>${target}`, source, target, kind, origin: "system", status: "accepted", confidence: 1, justification: null, createdAt: null };
}

export async function savePositions(db: Db, positions: { ref: string; x: number; y: number; pinned?: boolean }[]) {
  if (!positions.length) return;
  await db.batch(positions.map((p) => ({
    sql: "INSERT INTO graph_positions(ref, x, y, pinned) VALUES (?, ?, ?, ?) ON CONFLICT(ref) DO UPDATE SET x = excluded.x, y = excluded.y, pinned = excluded.pinned",
    params: [p.ref, p.x, p.y, Number(p.pinned ?? false)],
  })));
}

export async function clearPositions(db: Db) {
  await db.execute("DELETE FROM graph_positions WHERE pinned = 0");
}

/** Neighbourhood of `center` up to `depth` hops (local graph). */
export function neighbourhood(data: GraphData, center: string, depth: number): GraphData {
  const adj = new Map<string, string[]>();
  for (const e of data.edges) {
    (adj.get(e.source) ?? adj.set(e.source, []).get(e.source)!).push(e.target);
    (adj.get(e.target) ?? adj.set(e.target, []).get(e.target)!).push(e.source);
  }
  const keep = new Set([center]);
  let frontier = [center];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const n of frontier) for (const m of adj.get(n) ?? []) if (!keep.has(m)) { keep.add(m); next.push(m); }
    frontier = next;
  }
  return { nodes: data.nodes.filter((n) => keep.has(n.id)), edges: data.edges.filter((e) => keep.has(e.source) && keep.has(e.target)) };
}
