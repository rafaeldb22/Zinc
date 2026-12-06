import { describe, expect, it } from "vitest";
import { buildGraph, matchGroup, shapeLayout, DEFAULT_GRAPH_SETTINGS, shortLabel, hiddenLabels, comfortRatio, separateNodes, minGap, universeGroupOf, universeLayout, easeToward, UNIVERSE_SHAPES, UNIVERSE_PALETTE, inLabelView, MAX_LABEL_RADIUS } from "../src/ui/graphModel";
import Graph from "graphology";
import type { GraphData, GraphNode } from "../src/core/services/graph";

const node = (id: string, label: string, type: GraphNode["type"] = "note", extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, label, type, folder: "", projectId: null, createdAt: "", views: 0, x: null, y: null, pinned: false, ...extra });
const edge = (s: string, t: string, status = "accepted") => ({ id: `${s}-${t}`, source: s, target: t, kind: "link", origin: "manual", status, confidence: 1, justification: null, createdAt: null });

const data: GraphData = {
  nodes: [node("doc:a", "Álgebra", "note", { folder: "Uni/Mates", x: 5, y: 6, pinned: true }), node("doc:b", "Grafos"), node("doc:c", "Suelta"), node("tag:t", "#mates", "tag"), node("doc:d", "Lejana")],
  edges: [edge("doc:a", "doc:b"), edge("doc:a", "tag:t"), edge("doc:b", "doc:d"), edge("doc:c", "doc:d", "suggested")],
};

describe("graph model", () => {
  it("filters tags, orphans, suggested links and search", () => {
    const g = buildGraph({ data, settings: DEFAULT_GRAPH_SETTINGS });
    expect(g.hasNode("tag:t")).toBe(false);
    expect(g.hasEdge("doc:c", "doc:d")).toBe(false);
    expect(g.getNodeAttribute("doc:a", "x")).toBe(5);
    expect(g.getNodeAttribute("doc:a", "fixed")).toBe(true);
    expect(buildGraph({ data, settings: { ...DEFAULT_GRAPH_SETTINGS, orphans: false } }).hasNode("doc:c")).toBe(false);
    expect(buildGraph({ data, settings: { ...DEFAULT_GRAPH_SETTINGS, suggested: true, tags: true } }).size).toBe(4);
    expect(buildGraph({ data, settings: { ...DEFAULT_GRAPH_SETTINGS, search: "álg" } }).order).toBe(1);
  });
  it("builds a local graph with depth", () => {
    expect(buildGraph({ data, settings: { ...DEFAULT_GRAPH_SETTINGS, depth: 1 }, center: "doc:a" }).nodes().sort()).toEqual(["doc:a", "doc:b"]);
    expect(buildGraph({ data, settings: { ...DEFAULT_GRAPH_SETTINGS, depth: 2 }, center: "doc:a" }).order).toBe(3);
  });
  it("matches group queries", () => {
    const n = { label: "Álgebra lineal", folder: "Uni/Mates", type: "note", tags: ["mates"], project: "Zinc" };
    expect(matchGroup("tag:mates", n)).toBe(true);
    expect(matchGroup("path:uni", n)).toBe(true);
    expect(matchGroup("path:un", n)).toBe(false);
    expect(matchGroup("type:file", n)).toBe(false);
    expect(matchGroup("project:zinc", n)).toBe(true);
    expect(matchGroup("lineal", n)).toBe(true);
    const g = buildGraph({ data, settings: { ...DEFAULT_GRAPH_SETTINGS, colorBy: "groups", groups: [{ query: "path:Uni", color: "#ff0000" }] } });
    expect(g.getNodeAttribute("doc:a", "color")).toBe("#ff0000");
    expect(g.getNodeAttribute("doc:b", "color")).not.toBe("#ff0000");
  });
  it("handles 10k nodes quickly", () => {
    const nodes = Array.from({ length: 10000 }, (_, i) => node(`doc:${i}`, `N${i}`));
    const edges = Array.from({ length: 20000 }, (_, i) => edge(`doc:${i % 10000}`, `doc:${(i * 7919 + 1) % 10000}`));
    const t = performance.now();
    const g = buildGraph({ data: { nodes, edges }, settings: { ...DEFAULT_GRAPH_SETTINGS, colorBy: "community" } });
    expect(g.order).toBe(10000);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});

describe("graph shapes", () => {
  const g = new Graph({ type: "undirected" });
  for (let i = 0; i < 40; i++) g.addNode(`n${i}`, { label: `N${i}`, color: i % 3 ? "#aaa" : "#bbb", x: 0, y: 0 });
  for (let i = 1; i < 40; i++) g.addEdge("n0", `n${i}`);
  it("places every node, on distinct points", () => {
    for (const s of ["circle", "rings", "spiral", "grid", "clusters", "tree"] as const) {
      const p = shapeLayout(g, s);
      expect(p.size).toBe(40);
      expect(new Set([...p.values()].map((v) => `${v.x.toFixed(3)},${v.y.toFixed(3)}`)).size).toBe(40);
    }
  });
  it("circle puts everything on one radius; rings and spiral put the hub in the middle", () => {
    for (const v of shapeLayout(g, "circle").values()) expect(Math.hypot(v.x, v.y)).toBeCloseTo(100);
    expect(shapeLayout(g, "rings").get("n0")).toEqual({ x: 0, y: 0 });
    const sp = shapeLayout(g, "spiral"), r0 = Math.hypot(sp.get("n0")!.x, sp.get("n0")!.y);
    for (const [k, v] of sp) if (k !== "n0") expect(Math.hypot(v.x, v.y)).toBeGreaterThan(r0);
  });
  it("tree puts higher levels above lower ones", () => {
    const t = new Graph({ type: "undirected" });
    t.addNode("c", { level: "central", x: 0, y: 0 }); t.addNode("p", { level: "principal", x: 0, y: 0 }); t.addNode("d", { level: "detalle", x: 0, y: 0 }); t.addNode("x", { x: 0, y: 0 });
    const p = shapeLayout(t, "tree");
    expect(p.get("c")!.y).toBeLessThan(p.get("p")!.y);
    expect(p.get("p")!.y).toBeLessThan(p.get("d")!.y);
    expect(p.get("d")!.y).toBeLessThan(p.get("x")!.y);
  });
});

describe("graph levels, names and spacing", () => {
  it("draws higher levels bigger and shows the short name", () => {
    const g = buildGraph({ data: { nodes: [node("doc:c", "Centro", "note", { level: "central" }), node("doc:d", "Hoja", "note", { level: "detalle" }), node("project:p", "Proyecto", "project")], edges: [] }, settings: DEFAULT_GRAPH_SETTINGS });
    expect(g.getNodeAttribute("doc:c", "size")).toBeGreaterThan(g.getNodeAttribute("project:p", "size"));
    expect(g.getNodeAttribute("project:p", "size")).toBeGreaterThan(g.getNodeAttribute("doc:d", "size"));
    const long = buildGraph({ data: { nodes: [node("doc:l", "Que la IA local de Ollama trabaje organizando cosas por los grupos")], edges: [] }, settings: DEFAULT_GRAPH_SETTINGS });
    expect((long.getNodeAttribute("doc:l", "label") as string).length).toBeLessThanOrEqual(27);
    expect(long.getNodeAttribute("doc:l", "title")).toContain("Ollama");
  });
  it("cuts long titles at a word", () => {
    expect(shortLabel("Zinc")).toBe("Zinc");
    expect(shortLabel("Que la IA local de Ollama trabaje organizando")).toBe("Que la IA local de Ollama…");
  });
  it("hides a label that overlaps a bigger node's label or another node", () => {
    const big = { key: "a", x: 100, y: 100, size: 10, width: 80, label: true };
    const near = { key: "b", x: 105, y: 104, size: 5, width: 80, label: true };
    const far = { key: "c", x: 400, y: 400, size: 5, width: 80, label: true };
    const underLabel = { key: "d", x: 150, y: 100, size: 4, width: 20, label: true }; // its disc sits under a's label
    const h = hiddenLabels([big, near, far, underLabel]);
    expect(h.has("a")).toBe(true); // a's label covers d's node
    expect(h.has("c")).toBe(false);
    expect(hiddenLabels([big, far])).toEqual(new Set());
  });
  it("zooms in on big graphs only", () => {
    expect(comfortRatio(10, 1000, 800)).toBe(1);
    expect(comfortRatio(2000, 1000, 800)).toBeLessThan(0.5);
  });
});

describe("minimum node separation", () => {
  const dist = (g: Graph, a: string, b: string) => Math.hypot(g.getNodeAttribute(a, "x") - g.getNodeAttribute(b, "x"), g.getNodeAttribute(a, "y") - g.getNodeAttribute(b, "y"));
  // Worst pair as a fraction of the required gap, measured in screen pixels (positions rescaled to a 700 px viewport).
  const worstRatio = (g: Graph, viewport = 700) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    g.forEachNode((_k, a) => { x0 = Math.min(x0, a.x); x1 = Math.max(x1, a.x); y0 = Math.min(y0, a.y); y1 = Math.max(y1, a.y); });
    const upp = Math.max(x1 - x0, y1 - y0, 100) / (viewport - 120), gap = minGap(g.order), ks = g.nodes();
    let worst = Infinity;
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      worst = Math.min(worst, dist(g, ks[i]!, ks[j]!) / upp / (gap * (g.getNodeAttribute(ks[i]!, "size") + g.getNodeAttribute(ks[j]!, "size"))));
    }
    return worst;
  };
  const noOverlap = (g: Graph, viewport = 700) => worstRatio(g, viewport) >= 0.99;

  it("separates two nodes saved at the same spot", () => {
    const g = buildGraph({ data: { nodes: [node("a", "A", "note", { x: 3, y: 3 }), node("b", "B", "note", { x: 3, y: 3 })], edges: [] }, settings: DEFAULT_GRAPH_SETTINGS });
    expect(noOverlap(g)).toBe(true);
  });

  it("leaves no overlaps in a 2000-node graph full of duplicate positions", () => {
    const nodes = Array.from({ length: 2000 }, (_, i) => node(`n${i}`, `N${i}`, "note", { x: (i % 40) * 3, y: Math.floor((i % 400) / 40) * 3 }));
    // Dense: 2000 circles of ~10 px only fit a screen this big, so the test measures a 4000 px view.
    const g = buildGraph({ data: { nodes, edges: [] }, settings: DEFAULT_GRAPH_SETTINGS, viewportPx: 4000 });
    expect(worstRatio(g, 4000)).toBeGreaterThanOrEqual(0.95);
  });

  it("does not move nodes that already have room", () => {
    const g = new Graph();
    g.addNode("a", { x: 0, y: 0, size: 5 }); g.addNode("b", { x: 100, y: 0, size: 5 }); g.addNode("c", { x: 0, y: 100, size: 5 });
    separateNodes(g);
    expect([g.getNodeAttribute("a", "x"), g.getNodeAttribute("b", "x"), g.getNodeAttribute("c", "y")]).toEqual([0, 100, 100]);
  });

  it("keeps pinned nodes in place and moves the other one", () => {
    const g = new Graph();
    g.addNode("p", { x: 1, y: 1, size: 5, fixed: true }); g.addNode("q", { x: 1, y: 1, size: 5 }); g.addNode("r", { x: 2, y: 1, size: 5 });
    separateNodes(g);
    expect([g.getNodeAttribute("p", "x"), g.getNodeAttribute("p", "y")]).toEqual([1, 1]);
    expect(noOverlap(g)).toBe(true);
  });

  it("keeps the gap in screen pixels when positions span thousands of units", () => {
    const nodes = Array.from({ length: 300 }, (_, i) => node(`n${i}`, `N${i}`, "note", { x: ((i * 37) % 41) * 37 - 750, y: ((i * 53) % 41) * 37 - 750 }));
    const g = buildGraph({ data: { nodes, edges: [] }, settings: DEFAULT_GRAPH_SETTINGS, viewportPx: 700 });
    expect(g.nodes().some((k) => Math.abs(g.getNodeAttribute(k, "x")) > 700)).toBe(true); // still thousands of units wide
    expect(worstRatio(g)).toBeGreaterThanOrEqual(0.97); // 3 % slack: the extent can still grow a little after the last pass
  });

  it("separates 2000 nodes piled on one point quickly", () => {
    const nodes = Array.from({ length: 2000 }, (_, i) => node(`n${i}`, `N${i}`, "note", { x: 0, y: 0 }));
    const t = performance.now();
    const g = buildGraph({ data: { nodes, edges: [] }, settings: DEFAULT_GRAPH_SETTINGS });
    expect(performance.now() - t).toBeLessThan(1500);
    expect(new Set(g.mapNodes((_k, a) => `${a.x},${a.y}`)).size).toBe(2000);
  });

  it("grows the gap with the node count, with a cap", () => {
    expect(minGap(1000)).toBeGreaterThan(minGap(10));
    expect(minGap(1e9)).toBe(2);
  });
});

describe("universo 3D", () => {
  it("agrupa por carpeta de primer nivel o por proyecto", () => {
    expect(universeGroupOf({ folder: "Uni/Mates" }, "folder")).toBe("Uni");
    expect(universeGroupOf({ folder: "" }, "folder")).toBe("Sin carpeta");
    const names = new Map([["p1", "Zinc"]]);
    expect(universeGroupOf({ projectId: "p1" }, "project", names)).toBe("Zinc");
    expect(universeGroupOf({ type0: "project", label: "Xenon", projectId: "p2" }, "project", names)).toBe("Xenon");
    expect(universeGroupOf({ projectId: null }, "project", names)).toBe("Sin proyecto");
  });

  it("cada carpeta es una nube propia: todas las notas colocadas, nubes sin solaparse, determinista", () => {
    const folders = ["Notas", "Tareas", "Proyectos", "Uni/Mates", "Uni/Física", "Diario"];
    const nodes = Array.from({ length: 2000 }, (_, i) => node(`doc:${i}`, `Nota ${i}`, "note", { folder: folders[i % 7 === 0 ? 0 : i % folders.length]! }));
    const edges = Array.from({ length: 3000 }, (_, i) => edge(`doc:${i % 2000}`, `doc:${(i * 7 + 1) % 2000}`)).filter((e) => e.source !== e.target);
    const g = buildGraph({ data: { nodes, edges }, settings: DEFAULT_GRAPH_SETTINGS });
    const t0 = performance.now();
    const a = universeLayout(g, "folder");
    expect(performance.now() - t0).toBeLessThan(500);
    expect(a.groups.map((x) => x.key).sort()).toEqual(["Diario", "Notas", "Proyectos", "Tareas", "Uni"]);
    expect(a.groups[0]!.key).toBe("Notas"); // biggest first, first colour
    expect(a.groups[0]!.color).toBe(UNIVERSE_PALETTE[0]);
    expect(a.groups.reduce((s, x) => s + x.count, 0)).toBe(g.order);
    expect(a.pos.size).toBe(g.order);
    for (const [k, p] of a.pos) {
      const gr = a.groups.find((x) => x.key === a.group.get(k))!;
      expect(Math.hypot(p[0] - gr.center[0], p[1] - gr.center[1], p[2] - gr.center[2])).toBeLessThanOrEqual(gr.radius + 1e-6);
      expect(p.every(Number.isFinite)).toBe(true);
    }
    for (const x of a.groups) for (const y of a.groups) if (x !== y) expect(Math.hypot(x.center[0] - y.center[0], x.center[1] - y.center[1], x.center[2] - y.center[2])).toBeGreaterThanOrEqual(x.radius + y.radius);
    expect([...universeLayout(g, "folder").pos.get("doc:5")!]).toEqual([...a.pos.get("doc:5")!]);
  });

  it("easeToward mueve cada valor hacia su meta y solo toca el búfer que se le pasa", () => {
    const nodes = new Float32Array([0, 1]), edges = new Float32Array([0, 0, 0, 0]);
    expect(easeToward(edges, new Float32Array([1, 1, 0, 0]), 0.5)).toBe(1);
    expect([...edges]).toEqual([0.5, 0.5, 0, 0]);
    expect([...nodes]).toEqual([0, 1]);
    for (let i = 0; i < 40; i++) easeToward(edges, new Float32Array([1, 1, 0, 0]), 0.5);
    expect(edges[0]).toBeCloseTo(1, 5);
  });

  it.each(UNIVERSE_SHAPES.map((s) => s.id))("forma %s: posiciones finitas, dentro de su nube y sin pisarse", (shape) => {
    const g = buildGraph({ data: { nodes: Array.from({ length: 200 }, (_, i) => ({ ...node(`doc:${i}`, `N${i}`), folder: i % 3 ? "A" : "B", createdAt: `${2022 + (i % 4)}-0${1 + (i % 9)}-15` })), edges: [] }, settings: DEFAULT_GRAPH_SETTINGS });
    const { pos, group, groups } = universeLayout(g, "folder", new Map(), shape);
    expect(pos.size).toBe(200);
    for (const [k, p] of pos) {
      const gr = groups.find((x) => x.key === group.get(k))!;
      expect(p.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(p[0] - gr.center[0], p[1] - gr.center[1], p[2] - gr.center[2])).toBeLessThanOrEqual(gr.radius + 1e-6);
    }
    const ps = [...pos.entries()];
    let close = 0;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const [ka, a] = ps[i]!, [kb, b] = ps[j]!;
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.6 * ((g.getNodeAttribute(ka, "size") as number) + (g.getNodeAttribute(kb, "size") as number))) close++;
    }
    expect(close).toBe(0);
  });

  it("dentro de una nube las notas no se pisan y un solo grupo queda en el centro", () => {
    const g = buildGraph({ data: { nodes: Array.from({ length: 300 }, (_, i) => node(`doc:${i}`, `N${i}`)), edges: [] }, settings: DEFAULT_GRAPH_SETTINGS });
    const { pos, groups } = universeLayout(g, "folder");
    expect(groups).toHaveLength(1);
    expect(groups[0]!.center).toEqual([0, 0, 0]);
    const ps = [...pos.entries()];
    let close = 0;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const [ka, a] = ps[i]!, [kb, b] = ps[j]!;
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < (g.getNodeAttribute(ka, "size") as number) + (g.getNodeAttribute(kb, "size") as number)) close++;
    }
    expect(close).toBe(0);
  });
});

describe("etiquetas con la cámara 3D pegada a un nodo", () => {
  it("descarta lo que cae fuera de la vista y acota el radio, así hiddenLabels no se congela", () => {
    expect(inLabelView(5e6, 3e6, 1200, 800)).toBe(false);
    expect(inLabelView(-250, 400, 1200, 800)).toBe(true);
    // Un nodo casi encima de la cámara: radio enorme, centro dentro de la vista.
    const raw = [{ key: "cerca", x: 600, y: 400, size: 4e6 }, ...Array.from({ length: 500 }, (_, i) => ({ key: `n${i}`, x: (i * 37) % 1200, y: (i * 53) % 800, size: 6 })), { key: "lejos", x: -9e6, y: 2e6, size: 9e5 }];
    const items = raw.filter((r) => inLabelView(r.x, r.y, 1200, 800)).map((r) => ({ ...r, size: Math.min(MAX_LABEL_RADIUS, r.size), width: 60, label: true }));
    expect(items.some((i) => i.key === "lejos")).toBe(false);
    const t0 = performance.now();
    hiddenLabels(items);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
