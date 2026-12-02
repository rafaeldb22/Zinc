// Pure graph-view model: settings, filtering, grouping and colouring. Kept free of DOM/WebGL so it is testable.
import Graph from "graphology";
import louvain from "graphology-communities-louvain";
import type { GraphData, NodeType } from "../core/services/graph";
import { neighbourhood } from "../core/services/graph";

export interface GraphGroup { query: string; color: string }
export interface GraphSettings {
  search: string;
  tags: boolean; tasks: boolean; events: boolean; orphans: boolean; missing: boolean; suggested: boolean;
  colorBy: "type" | "community" | "groups";
  groups: GraphGroup[];
  nodeSize: number; linkThickness: number; textFade: number; labels: boolean;
  gravity: number; repulsion: number; linkStrength: number; slowDown: number;
  depth: number;
  shape: GraphShape;
}
export const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  search: "", tags: false, tasks: false, events: false, orphans: true, missing: false, suggested: false,
  colorBy: "type", groups: [],
  nodeSize: 1, linkThickness: 1, textFade: 7, labels: true,
  gravity: 1, repulsion: 10, linkStrength: 1, slowDown: 2,
  depth: 1,
  shape: "organic",
};

// Palette in the spirit of the reference: muted yellow, purple and pink nodes on dark, teal links.
export const TYPE_COLOR: Record<NodeType, string> = {
  note: "#a68bd8", doc: "#a68bd8", idea: "#d886a8", file: "#d4b65c", link: "#7fb4c9",
  task: "#8fbf8a", project: "#e09a5f", goal: "#e0c35f", event: "#6fa8dc",
  tag: "#7cc4a4", concept: "#d886a8", person: "#c9a0dc", subject: "#e0a0a0", source: "#9aa0a6", missing: "#5d5d66",
};
export const TYPE_LABEL: Record<NodeType, string> = {
  note: "Notas", doc: "Documentos", idea: "Ideas", file: "Archivos", link: "Enlaces", task: "Tareas", project: "Proyectos",
  goal: "Objetivos", event: "Eventos", tag: "Etiquetas", concept: "Conceptos", person: "Personas", subject: "Asignaturas",
  source: "Fuentes", missing: "Sin crear",
};
const COMMUNITY_COLORS = ["#a68bd8", "#d4b65c", "#d886a8", "#7cc4a4", "#6fa8dc", "#e09a5f", "#c9a0dc", "#8fbf8a", "#e0a0a0", "#7fb4c9"];

/**
 * Group queries (Obsidian-like): `tag:x`, `path:folder`, `type:note`, `project:<name>` or plain text in the title.
 * First matching group wins.
 */
export function matchGroup(q: string, n: { label: string; folder: string; type: string; tags: string[]; project: string }): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return false;
  const [k, ...rest] = s.split(":");
  const v = rest.join(":").trim();
  if (rest.length) {
    if (k === "tag") return n.tags.some((t) => t.toLowerCase() === v.replace(/^#/, ""));
    if (k === "path") return n.folder.toLowerCase() === v || n.folder.toLowerCase().startsWith(`${v}/`);
    if (k === "type") return n.type === v;
    if (k === "project") return n.project.toLowerCase().includes(v);
  }
  return n.label.toLowerCase().includes(s);
}

export interface BuildInput { data: GraphData; settings: GraphSettings; tagsByRef?: Map<string, string[]>; projectNames?: Map<string, string>; center?: string | null }

/** Builds the graphology graph that sigma renders. Filters that change the topology are applied here. */
export function buildGraph({ data, settings: s, tagsByRef = new Map(), projectNames = new Map(), center }: BuildInput): Graph {
  let d = data;
  if (center && d.nodes.some((n) => n.id === center)) d = neighbourhood(d, center, s.depth);
  const keepType = (t: NodeType) => (t !== "tag" || s.tags) && (t !== "task" || s.tasks) && (t !== "event" || s.events) && (t !== "missing" || s.missing);
  const nodes = d.nodes.filter((n) => keepType(n.type));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = d.edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target && (s.suggested || e.status === "accepted"));
  const deg = new Map<string, number>();
  for (const e of edges) { deg.set(e.source, (deg.get(e.source) ?? 0) + 1); deg.set(e.target, (deg.get(e.target) ?? 0) + 1); }

  const g = new Graph({ type: "undirected", multi: false, allowSelfLoops: false });
  const search = s.search.trim().toLowerCase();
  for (const n of nodes) {
    const degree = deg.get(n.id) ?? 0;
    if (!s.orphans && degree === 0 && n.id !== center) continue;
    if (search && !n.label.toLowerCase().includes(search) && n.id !== center) continue;
    // Unknown positions start on a small random disc; ForceAtlas2 spreads them.
    const a = Math.random() * Math.PI * 2, r = Math.random() * 100;
    g.addNode(n.id, {
      label: n.label, type0: n.type, folder: n.folder, projectId: n.projectId,
      x: n.x ?? Math.cos(a) * r, y: n.y ?? Math.sin(a) * r, fixed: n.pinned, pinned: n.pinned, hadPosition: n.x !== null,
      size: (5 + Math.sqrt(degree) * 2.5) * s.nodeSize * (n.id === center ? 1.6 : 1),
      color: TYPE_COLOR[n.type] ?? "#888", degree,
    });
  }
  for (const e of edges) {
    if (!g.hasNode(e.source) || !g.hasNode(e.target) || g.hasEdge(e.source, e.target)) continue;
    g.addEdge(e.source, e.target, { kind: e.kind, status: e.status, origin: e.origin, size: 0.6 * s.linkThickness * (e.status === "suggested" ? 0.7 : 1) });
  }

  if (s.colorBy === "community" && g.order > 1 && g.size > 0) {
    const comm = louvain(g, { resolution: 1 });
    g.forEachNode((k) => g.setNodeAttribute(k, "color", COMMUNITY_COLORS[(comm[k] ?? 0) % COMMUNITY_COLORS.length]!));
  } else if (s.colorBy === "groups" && s.groups.length) {
    g.forEachNode((k, a) => {
      const info = { label: a.label as string, folder: a.folder as string, type: a.type0 as string, tags: tagsByRef.get(k) ?? [], project: projectNames.get((a.projectId as string) ?? "") ?? "" };
      const grp = s.groups.find((gr) => matchGroup(gr.query, info));
      g.setNodeAttribute(k, "color", grp ? grp.color : "#6b6b74");
    });
  }
  return g;
}

export type GraphShape = "organic" | "circle" | "rings" | "spiral";

/**
 * Target positions for the geometric shapes (sigma rescales to fit, so units are arbitrary).
 * circle: one ring, nodes grouped by colour with a gap between groups. rings: hubs in the middle, concentric
 * rings outward by number of links. spiral: sunflower (golden angle) pattern, hubs in the centre.
 */
export function shapeLayout(g: Graph, shape: Exclude<GraphShape, "organic">): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const byDegree = g.nodes().sort((a, b) => g.degree(b) - g.degree(a) || String(g.getNodeAttribute(a, "label")).localeCompare(String(g.getNodeAttribute(b, "label"))));
  if (shape === "circle") {
    const col = (k: string) => String(g.getNodeAttribute(k, "color") ?? "");
    const order = [...byDegree].sort((a, b) => col(a).localeCompare(col(b)));
    const GAP = 2; // empty slots between colour groups
    let slot = 0;
    const slots = order.map((k, i) => { if (i && col(k) !== col(order[i - 1]!)) slot += GAP; return slot++; });
    const total = Math.max(1, slot + (new Set(order.map(col)).size > 1 ? GAP : 0));
    order.forEach((k, i) => { const t = (slots[i]! / total) * Math.PI * 2 - Math.PI / 2; out.set(k, { x: Math.cos(t) * 100, y: Math.sin(t) * 100 }); });
  } else if (shape === "rings") {
    const SPACING = 14, GAP = 22;
    let i = 0, ring = 0;
    while (i < byDegree.length) {
      const r = ring * GAP;
      const cap = ring === 0 ? 1 : Math.max(6, Math.floor((2 * Math.PI * r) / SPACING));
      const take = byDegree.slice(i, i + cap);
      take.forEach((k, j) => { const t = (j / take.length) * Math.PI * 2 + ring * 0.6; out.set(k, { x: Math.cos(t) * r, y: Math.sin(t) * r }); });
      i += take.length; ring++;
    }
  } else {
    const GOLDEN = Math.PI * (3 - Math.sqrt(5));
    byDegree.forEach((k, i) => { const r = 10 * Math.sqrt(i + 0.5), t = i * GOLDEN; out.set(k, { x: Math.cos(t) * r, y: Math.sin(t) * r }); });
  }
  return out;
}
