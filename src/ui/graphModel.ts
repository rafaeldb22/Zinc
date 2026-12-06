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
  /** 3D "Universo" view instead of the 2D graph, and how its particle clouds are grouped. */
  universe: boolean; universeBy: UniverseBy; universeShape: UniverseShape;
}
export const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  search: "", tags: false, tasks: false, events: false, orphans: true, missing: false, suggested: false,
  colorBy: "type", groups: [],
  nodeSize: 1, linkThickness: 1, textFade: 7, labels: true,
  gravity: 1, repulsion: 10, linkStrength: 1, slowDown: 2,
  depth: 1,
  shape: "organic",
  universe: false, universeBy: "folder", universeShape: "sphere",
};

// Palette in the spirit of the reference: muted yellow, purple and pink nodes on dark, teal links.
export const TYPE_COLOR: Record<NodeType, string> = {
  note: "#a68bd8", doc: "#a68bd8", idea: "#d886a8", file: "#d4b65c", link: "#7fb4c9",
  task: "#8fbf8a", project: "#e09a5f", goal: "#e0c35f", event: "#6fa8dc",
  tag: "#7cc4a4", concept: "#d886a8", person: "#c9a0dc", subject: "#e0a0a0", source: "#9aa0a6", missing: "#5d5d66", image: "#5fb8a8",
};
export const TYPE_LABEL: Record<NodeType, string> = {
  note: "Notas", doc: "Documentos", idea: "Ideas", file: "Archivos", link: "Enlaces", task: "Tareas", project: "Proyectos",
  goal: "Objetivos", event: "Eventos", tag: "Etiquetas", concept: "Conceptos", person: "Personas", subject: "Asignaturas",
  source: "Fuentes", missing: "Sin crear", image: "Imágenes",
};
// Graph levels from the vault's `nivel:` header: higher levels are drawn bigger. Projects count as `principal`.
export const LEVEL_SIZE: Record<string, number> = { central: 2.4, principal: 1.7, subtema: 1.2, detalle: 0.85 };
export const levelOf = (n: { level?: string | null; type: string }) => n.level && LEVEL_SIZE[n.level] ? n.level : n.type === "project" ? "principal" : null;

/** Short label for the graph: long titles are cut at a word boundary so names read at a glance. */
export function shortLabel(title: string, max = 26): string {
  const t = title.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.5 ? cut.slice(0, sp) : t.slice(0, max)).replace(/[\s,.;:·-]+$/, "") + "…";
}

export interface LabelBox { key: string; x: number; y: number; size: number; width: number; label: boolean }
/**
 * Labels that would overlap another label or another node, in viewport pixels. Items come in priority order
 * (biggest first); a label is shown only when its box is free, so crowded names appear as you zoom in.
 * Sigma draws a label to the right of its node, vertically centred.
 */
export function hiddenLabels(items: LabelBox[], height = 14, pad = 3): Set<string> {
  const CELL = 64;
  const grid = new Map<string, { x1: number; y1: number; x2: number; y2: number; key: string }[]>();
  const cells = (b: { x1: number; y1: number; x2: number; y2: number }) => {
    const out: string[] = [];
    for (let i = Math.floor(b.x1 / CELL); i <= Math.floor(b.x2 / CELL); i++) for (let j = Math.floor(b.y1 / CELL); j <= Math.floor(b.y2 / CELL); j++) out.push(`${i},${j}`);
    return out;
  };
  const put = (b: { x1: number; y1: number; x2: number; y2: number; key: string }) => { for (const c of cells(b)) (grid.get(c) ?? grid.set(c, []).get(c)!).push(b); };
  for (const n of items) put({ x1: n.x - n.size, y1: n.y - n.size, x2: n.x + n.size, y2: n.y + n.size, key: n.key });
  const hidden = new Set<string>();
  for (const n of items) {
    if (!n.label) continue;
    const b = { x1: n.x + n.size + pad, y1: n.y - height / 2, x2: n.x + n.size + pad + n.width, y2: n.y + height / 2, key: n.key };
    const hit = cells(b).some((c) => grid.get(c)?.some((o) => o.key !== n.key && o.x1 < b.x2 && o.x2 > b.x1 && o.y1 < b.y2 && o.y2 > b.y1));
    if (hit) hidden.add(n.key); else put(b);
  }
  return hidden;
}

/**
 * Label candidates must be on screen (with room for a label that starts left of the view) and have a bounded
 * radius: hiddenLabels walks every grid cell a box covers, so a node right in front of a 3D camera (millions of
 * px) would freeze it.
 */
export const MAX_LABEL_RADIUS = 200;
export const inLabelView = (x: number, y: number, width: number, height: number) => x >= -300 && y >= -50 && x <= width + 50 && y <= height + 50;

/**
 * Initial camera ratio so nodes keep a comfortable spacing: sigma fits the whole graph on screen, which squeezes
 * big graphs together. With many nodes the view starts zoomed in (the shape is "bigger"); small graphs fit as usual.
 */
export function comfortRatio(nodes: number, width: number, height: number, spacing = 56): number {
  if (nodes < 2 || width <= 0 || height <= 0) return 1;
  return Math.min(1, Math.max(0.05, Math.min(width, height) / Math.sqrt(nodes) / spacing));
}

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

export interface BuildInput { data: GraphData; settings: GraphSettings; tagsByRef?: Map<string, string[]>; projectNames?: Map<string, string>; center?: string | null; viewportPx?: number }

/** Builds the graphology graph that sigma renders. Filters that change the topology are applied here. */
export function buildGraph({ data, settings: s, tagsByRef = new Map(), projectNames = new Map(), center, viewportPx }: BuildInput): Graph {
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
    if (search && !n.label.toLowerCase().includes(search) && !(n.title ?? "").toLowerCase().includes(search) && n.id !== center) continue;
    // Unknown positions start on a small random disc; ForceAtlas2 spreads them.
    const a = Math.random() * Math.PI * 2, r = Math.random() * 100;
    const level = levelOf(n);
    g.addNode(n.id, {
      label: shortLabel(n.label), title: n.title ?? n.label, level, createdAt: n.createdAt, type0: n.type, folder: n.folder, projectId: n.projectId,
      x: n.x ?? Math.cos(a) * r, y: n.y ?? Math.sin(a) * r, fixed: n.pinned, pinned: n.pinned, hadPosition: n.x !== null,
      size: (5 + Math.sqrt(degree) * 2.5) * s.nodeSize * (level ? LEVEL_SIZE[level]! : 1) * (n.id === center ? 1.6 : 1),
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
  separateNodes(g, (k) => g.getNodeAttribute(k, "hadPosition") === true, viewportPx);
  return g;
}

/** Minimum centre distance, as a multiple of the two radii: a little wider in bigger graphs, capped at 2. */
export const minGap = (nodes: number) => 1.2 + Math.min(0.8, Math.log10(Math.max(nodes, 1)) / 5);

/**
 * Moves overlapping circles just enough to keep distance >= minGap * (r1 + r2), without a full layout. Radii are
 * node `size`s in screen pixels (sigma's itemSizesReference "screen") while positions are graph units, so the
 * requirement is converted with unitsPerPx = extent / (viewportPx - 2 * STAGE_PAD); the extent grows as nodes
 * spread, so passes repeat until one moves nothing (at most MAX_PASSES). Only nodes in `only` are considered.
 * Pinned (`fixed`) nodes and nodes that already have room never move; each overlapping node slides along a
 * golden-angle spiral to the nearest free spot. shortcut: two pinned nodes that overlap stay overlapped (the
 * user put them there); upgrade if pinned nodes must also give way. Returns how many nodes found no spot
 * (spiral cap reached); it also warns, so a crowded graph is never silently left overlapping.
 */
const STAGE_PAD = 60, MAX_PASSES = 3, SPIRAL_CAP = 50000;
export function separateNodes(g: Graph, only: (key: string) => boolean = () => true, viewportPx = 700): number {
  type It = { k: string; x: number; y: number; r: number; fixed: boolean };
  const it: It[] = [];
  g.forEachNode((k, a) => { if (only(k)) it.push({ k, x: a.x as number, y: a.y as number, r: (a.size as number) || 1, fixed: !!a.fixed }); });
  if (it.length < 2) return 0;
  const gap = minGap(it.length), GOLDEN = Math.PI * (3 - Math.sqrt(5));
  let maxR = 0, sumR = 0;
  for (const i of it) { maxR = Math.max(maxR, i.r); sumR += i.r; }
  const px = Math.max(1, (viewportPx > 0 ? viewportPx : 700) - 2 * STAGE_PAD);
  let failed = 0;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    // Sigma frames the whole graph, so the extent counts every node, not only those being separated.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    g.forEachNode((_k, a) => { const x = a.x as number, y = a.y as number; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
    const upp = Math.max(x1 - x0, y1 - y0, 100) / px; // 100: floor so a graph piled on one point still gets a sane scale
    const cell = 2 * maxR * gap * upp, step = 1.5 * gap * (sumR / it.length) * upp; // sunflower spacing ~1.77 steps, a bit above the minimum 2 * gap * r
    const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    const grid = new Map<string, It[]>(), all = new Map<string, It[]>();
    const put = (i: It, m = grid) => { const c = key(i.x, i.y); (m.get(c) ?? m.set(c, []).get(c)!).push(i); };
    const clashes = (a: It, x: number, y: number, m = grid) => {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const b of m.get(`${cx + dx},${cy + dy}`) ?? []) {
        if (b !== a && Math.hypot(b.x - x, b.y - y) < gap * (a.r + b.r) * upp - 1e-9) return true;
      }
      return false;
    };
    for (const i of it) put(i, all);
    const moving = it.filter((i) => !i.fixed && clashes(i, i.x, i.y, all));
    if (!moving.length) break;
    const movingSet = new Set(moving);
    for (const i of it) if (!movingSet.has(i)) put(i); // fixed and roomy nodes are placed first, untouched
    const resume = new Map<string, number>(); // per origin cell: where the spiral last succeeded, so crowds do not restart at 0
    failed = 0;
    for (const a of moving) {
      const { x, y } = a, c = key(x, y);
      let k = resume.get(c) ?? 0;
      for (; k < SPIRAL_CAP && clashes(a, a.x, a.y); k++) { const r = step * Math.sqrt(k + 1), t = k * GOLDEN; a.x = x + Math.cos(t) * r; a.y = y + Math.sin(t) * r; }
      if (k >= SPIRAL_CAP) { failed++; a.x = x; a.y = y; } else resume.set(c, k);
      put(a);
      g.mergeNodeAttributes(a.k, { x: a.x, y: a.y });
    }
  }
  if (failed) console.warn(`separateNodes: ${failed} nodos sin hueco libre`);
  return failed;
}

export type GraphShape = "organic" | "circle" | "rings" | "spiral" | "grid" | "clusters" | "tree";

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
  } else if (shape === "grid") {
    // Square grid, colour groups kept together, hubs first.
    const col = (k: string) => String(g.getNodeAttribute(k, "color") ?? "");
    const order = [...byDegree].sort((a, b) => col(a).localeCompare(col(b)));
    const side = Math.ceil(Math.sqrt(order.length)), STEP = 16, half = ((side - 1) * STEP) / 2;
    order.forEach((k, i) => out.set(k, { x: (i % side) * STEP - half, y: Math.floor(i / side) * STEP - half }));
  } else if (shape === "clusters") {
    // One small sunflower per colour group ("galaxies"), the groups spread around a circle.
    const groups = new Map<string, string[]>();
    for (const k of byDegree) { const c = String(g.getNodeAttribute(k, "color") ?? ""); (groups.get(c) ?? groups.set(c, []).get(c)!).push(k); }
    const list = [...groups.values()].sort((a, b) => b.length - a.length);
    const radius = (n: number) => 10 * Math.sqrt(n) + 12;
    const ring = list.reduce((sum, ks) => sum + 2 * radius(ks.length), 0);
    const R = list.length > 1 ? Math.max(ring / (2 * Math.PI), radius(list[0]!.length) * 1.2) : 0;
    let acc = 0;
    for (const ks of list) {
      const t = ((acc + radius(ks.length)) / ring) * Math.PI * 2 - Math.PI / 2;
      acc += 2 * radius(ks.length);
      const cx = Math.cos(t) * R, cy = Math.sin(t) * R;
      for (const [k, v] of sunflower(ks)) out.set(k, { x: cx + v.x, y: cy + v.y });
    }
  } else if (shape === "tree") {
    // Levels top-down: central, principal, subtema, detalle, then everything else; long rows wrap.
    const DEPTH: Record<string, number> = { central: 0, principal: 1, subtema: 2, detalle: 3 };
    const rows: string[][] = [[], [], [], [], []];
    for (const k of byDegree) rows[DEPTH[String(g.getNodeAttribute(k, "level"))] ?? 4]!.push(k);
    const STEP = 16, ROW = 40, WRAP = 40;
    let y = 0;
    for (const row of rows) {
      if (!row.length) continue;
      for (let i = 0; i < row.length; i += WRAP) {
        const chunk = row.slice(i, i + WRAP), half = ((chunk.length - 1) * STEP) / 2;
        chunk.forEach((k, j) => out.set(k, { x: j * STEP - half, y }));
        y += i + WRAP < row.length ? STEP * 1.2 : ROW;
      }
    }
  } else {
    for (const [k, v] of sunflower(byDegree)) out.set(k, v);
  }
  return out;
}

// "Universo" 3D view: every folder (or project) is a cloud of particles of its own luminous pastel colour.
export const UNIVERSE_PALETTE = ["#ff9ec7", "#ffb38a", "#ffd27a", "#d4f08a", "#9ee8a8", "#8ce8d0", "#8adcf5", "#8fb8ff", "#a8a4ff", "#c9a2ff", "#f29ef0"];
export type UniverseBy = "folder" | "project";
export interface UniverseGroup { key: string; color: string; count: number; center: [number, number, number]; radius: number }
export type Vec3 = [number, number, number];
/** How the universe is arranged: how each cloud is shaped (sphere, galaxy, cube) or the whole thing by creation date (spiral, year rings). */
export type UniverseShape = "sphere" | "galaxy" | "cube" | "spiral" | "rings";
export const UNIVERSE_SHAPES: { id: UniverseShape; label: string }[] = [
  { id: "sphere", label: "Planeta" }, { id: "galaxy", label: "Galaxia" }, { id: "cube", label: "Cubo" },
  { id: "spiral", label: "Espiral temporal" }, { id: "rings", label: "Anillos de año" },
];

/** Volume-preserving reshaping of a ball-shaped cloud (rho = distance of the node from the middle, rmax = cloud radius). */
function reshape([x, y, z]: Vec3, shape: UniverseShape, rmax: number): Vec3 {
  if (shape === "galaxy") { // flat disc with spiral arms: squash y by k, widen x/z by a little more than 1/sqrt(k) so nodes keep apart, twist more the further out
    const k = 0.3, s = 1.3 / Math.sqrt(k), a = (1.6 * Math.hypot(x, y, z)) / (rmax || 1), c = Math.cos(a), n = Math.sin(a);
    return [(x * c - z * n) * s, y * k, (x * n + z * c) * s];
  }
  if (shape === "cube") { const f = (0.806 * Math.hypot(x, y, z)) / (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) || 1); return [x * f, y * f, z * f]; }
  return [x, y, z];
}

/**
 * Whole-universe shapes by creation date (keys without a date go last): a helix tube that grows with time, or one
 * flat ring per year (angle = order within the year). Nodes sit in a small disc across the tube so they do not overlap.
 */
export function timeLayout(g: Graph, shape: "spiral" | "rings"): Map<string, Vec3> {
  const created = (k: string) => String(g.getNodeAttribute(k, "createdAt") ?? "");
  const keys = g.nodes().sort((a, b) => (created(a) || "~").localeCompare(created(b) || "~") || a.localeCompare(b));
  const N = keys.length, out = new Map<string, Vec3>();
  if (!N) return out;
  const GOLDEN = Math.PI * (3 - Math.sqrt(5)), PER = 5;
  const spacing = (2.6 * keys.reduce((s, k) => s + ((g.getNodeAttribute(k, "size") as number) || 1), 0)) / N;
  const cross = (j: number): [number, number] => { const r = spacing * 0.9 * Math.sqrt(((j % PER) + 0.5) / PER), a = j * GOLDEN; return [Math.cos(a) * r, Math.sin(a) * r]; };
  if (shape === "spiral") {
    const L = (N / PER) * spacing, turns = Math.min(7, Math.max(2, N / 80)), R = Math.max(3 * spacing, L / (2 * Math.PI * turns) / 1.2), H = L * 0.5;
    keys.forEach((k, i) => {
      const t = Math.floor(i / PER) / Math.max(1, N / PER), a = t * turns * 2 * Math.PI, [dr, dy] = cross(i);
      out.set(k, [Math.cos(a) * (R + dr), (t - 0.5) * H + dy, Math.sin(a) * (R + dr)]);
    });
    return out;
  }
  const years = new Map<string, string[]>();
  for (const k of keys) { const y = created(k).slice(0, 4) || "—"; (years.get(y) ?? years.set(y, []).get(y)!).push(k); }
  let prev = 0, yi = 0;
  const ny = years.size;
  for (const ks of years.values()) {
    const R = Math.max(((ks.length / PER) * spacing) / (2 * Math.PI), prev + 3 * spacing, 4 * spacing);
    ks.forEach((k, i) => { const a = (i / ks.length) * 2 * Math.PI, [dr, dy] = cross(i); out.set(k, [Math.cos(a) * (R + dr), (yi - (ny - 1) / 2) * spacing * 0.8 + dy, Math.sin(a) * (R + dr)]); });
    prev = R; yi++;
  }
  return out;
}

/** Group of a node: its top-level folder, or the name of its project. */
export function universeGroupOf(a: { folder?: string; projectId?: string | null; type0?: string; label?: string }, by: UniverseBy, projectNames: Map<string, string> = new Map()): string {
  if (by === "project") return (a.projectId && projectNames.get(a.projectId)) || (a.type0 === "project" ? String(a.label ?? "") : "") || "Sin proyecto";
  return (a.folder ?? "").split("/").find(Boolean) ?? "Sin carpeta";
}

/**
 * 3D positions: one ball per group (biggest nodes in the middle, low-discrepancy spread outwards, spacing from
 * node sizes and minGap like the 2D view); group centres on a Fibonacci sphere, wide enough that no clouds overlap.
 */
export function universeLayout(g: Graph, by: UniverseBy, projectNames: Map<string, string> = new Map(), shape: UniverseShape = "sphere"): { pos: Map<string, Vec3>; group: Map<string, string>; groups: UniverseGroup[] } {
  const members = new Map<string, string[]>(), group = new Map<string, string>();
  g.forEachNode((k, a) => { const key = universeGroupOf(a, by, projectNames); group.set(k, key); (members.get(key) ?? members.set(key, []).get(key)!).push(k); });
  const size = (k: string) => (g.getNodeAttribute(k, "size") as number) || 1;
  const PHI = (Math.sqrt(5) - 1) / 2, GOLDEN = Math.PI * (3 - Math.sqrt(5));
  const local = new Map<string, Vec3>();
  const groups: UniverseGroup[] = [...members.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([key, ks], gi) => {
    ks.sort((a, b) => size(b) - size(a) || a.localeCompare(b));
    // Concentric shells: each one is spaced from the last by the sizes of their biggest nodes, and holds as many
    // nodes as fit on it with a Fibonacci sphere (nearest chord ~3.09 r / sqrt(N), kept >= 2 * gap * size).
    const gap = minGap(ks.length);
    let radius = 0, r = 0, prev = 0, shell = 0;
    for (let i = 0; i < ks.length; shell++) {
      const m = size(ks[i]!);
      r = i ? r + gap * (prev + m) : 0;
      const take = ks.slice(i, i + (i ? Math.max(1, Math.floor(9 * (r / (2 * gap * m)) ** 2)) : 1));
      take.forEach((k, j) => {
        const z = 1 - (2 * (j + 0.5)) / take.length, rho = Math.sqrt(1 - z * z), t = j * GOLDEN + shell * PHI * 2 * Math.PI;
        local.set(k, [Math.cos(t) * rho * r, Math.sin(t) * rho * r, z * r]);
      });
      radius = r + m; prev = m; i += take.length;
    }
    if (shape !== "sphere") { const r0 = radius; radius = 0; for (const k of ks) { const p = reshape(local.get(k)!, shape, r0); local.set(k, p); radius = Math.max(radius, Math.hypot(...p) + size(k)); } }
    return { key, color: UNIVERSE_PALETTE[gi % UNIVERSE_PALETTE.length]!, count: ks.length, center: [0, 0, 0] as Vec3, radius };
  });
  if (shape === "spiral" || shape === "rings") return timeLayoutResult(g, shape, group, groups);
  // Unit directions on a Fibonacci sphere, then the smallest radius that keeps every pair of clouds apart (+15 %).
  const n = groups.length;
  const dir = groups.map((_, i): Vec3 => { const z = 1 - (2 * (i + 0.5)) / n, rho = Math.sqrt(1 - z * z), t = i * GOLDEN; return [Math.cos(t) * rho, Math.sin(t) * rho, z]; });
  let R = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) R = Math.max(R, (1.15 * (groups[i]!.radius + groups[j]!.radius)) / Math.hypot(dir[i]![0] - dir[j]![0], dir[i]![1] - dir[j]![1], dir[i]![2] - dir[j]![2]));
  groups.forEach((gr, i) => { gr.center = n > 1 ? [dir[i]![0] * R, dir[i]![1] * R, dir[i]![2] * R] : [0, 0, 0]; });
  const byKey = new Map(groups.map((gr) => [gr.key, gr]));
  const pos = new Map<string, Vec3>();
  for (const [k, p] of local) { const c = byKey.get(group.get(k)!)!.center; pos.set(k, [c[0] + p[0], c[1] + p[1], c[2] + p[2]]); }
  return { pos, group, groups };
}

/** Moves every value of `cur` a fraction `k` of the way to `target` (in place); returns the largest distance there was before moving. */
export function easeToward(cur: Float32Array, target: Float32Array, k: number): number {
  let diff = 0;
  for (let j = 0; j < cur.length; j++) { const d = target[j]! - cur[j]!; cur[j] = cur[j]! + d * k; diff = Math.max(diff, Math.abs(d)); }
  return diff;
}

/** Time shapes: positions from the dates; each group's centre and radius come from where its nodes ended up. */
function timeLayoutResult(g: Graph, shape: "spiral" | "rings", group: Map<string, string>, groups: UniverseGroup[]) {
  const pos = timeLayout(g, shape), sum = new Map<string, Vec3>(groups.map((gr) => [gr.key, [0, 0, 0]]));
  for (const [k, p] of pos) { const s = sum.get(group.get(k)!)!; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
  for (const gr of groups) { const s = sum.get(gr.key)!; gr.center = [s[0] / gr.count, s[1] / gr.count, s[2] / gr.count]; gr.radius = 0; }
  const byKey = new Map(groups.map((gr) => [gr.key, gr]));
  for (const [k, p] of pos) { const gr = byKey.get(group.get(k)!)!; gr.radius = Math.max(gr.radius, Math.hypot(p[0] - gr.center[0], p[1] - gr.center[1], p[2] - gr.center[2]) + ((g.getNodeAttribute(k, "size") as number) || 1)); }
  return { pos, group, groups };
}

/** Golden-angle spiral: first key in the middle, the rest evenly spread outwards. */
function sunflower(keys: string[]): Map<string, { x: number; y: number }> {
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));
  return new Map(keys.map((k, i) => { const r = 10 * Math.sqrt(i + 0.5), t = i * GOLDEN; return [k, { x: Math.cos(t) * r, y: Math.sin(t) * r }]; }));
}
