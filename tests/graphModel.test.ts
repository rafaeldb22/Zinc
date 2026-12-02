import { describe, expect, it } from "vitest";
import { buildGraph, matchGroup, shapeLayout, DEFAULT_GRAPH_SETTINGS } from "../src/ui/graphModel";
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
    const n = { label: "Álgebra lineal", folder: "Uni/Mates", type: "note", tags: ["mates"], project: "TFG" };
    expect(matchGroup("tag:mates", n)).toBe(true);
    expect(matchGroup("path:uni", n)).toBe(true);
    expect(matchGroup("path:un", n)).toBe(false);
    expect(matchGroup("type:file", n)).toBe(false);
    expect(matchGroup("project:tfg", n)).toBe(true);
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
    for (const s of ["circle", "rings", "spiral"] as const) {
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
});
