import { describe, expect, it } from "vitest";
import { buildGraph, matchGroup, shapeLayout, DEFAULT_GRAPH_SETTINGS, shortLabel, hiddenLabels, comfortRatio } from "../src/ui/graphModel";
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
