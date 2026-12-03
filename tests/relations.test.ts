import { describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { addRelation, setRelationStatus, suggestRelation, relationsOf } from "../src/core/services/relations";
import { createDoc } from "../src/core/services/documents";
import { loadGraph, neighbourhood } from "../src/core/services/graph";

describe("relations & graph", () => {
  it("does not regenerate a rejected relation without new evidence", async () => {
    const db = await freshDb();
    const s = { src: "doc:a", dst: "doc:b", kind: "semantic" as const, confidence: 0.8, justification: "similares", evidenceHash: "h1" };
    expect(await suggestRelation(db, s)).toBe("created");
    const [r] = await relationsOf(db, "doc:a");
    await setRelationStatus(db, r!.id, "rejected");
    expect(await suggestRelation(db, s)).toBe("skipped");
    expect(await suggestRelation(db, { ...s, src: "doc:b", dst: "doc:a" })).toBe("skipped");
    expect(await suggestRelation(db, { ...s, evidenceHash: "h2" })).toBe("updated");
    expect((await relationsOf(db, "doc:a"))[0]!.status).toBe("suggested");
  });

  it("never downgrades a manual relation", async () => {
    const db = await freshDb();
    await addRelation(db, "doc:a", "doc:b", "semantic");
    expect(await suggestRelation(db, { src: "doc:a", dst: "doc:b", kind: "semantic", confidence: 0.3, justification: "", evidenceHash: "x" })).toBe("skipped");
  });

  it("shows ![[image]] embeds as image nodes, never as missing notes", async () => {
    const db = await freshDb();
    await createDoc(db, { title: "Viaje", content: "![[playa.png]] y ![[Otra nota]]" });
    const g = await loadGraph(db);
    expect(g.nodes.map((n) => `${n.type}:${n.label}`).sort()).toEqual(["image:playa.png", "note:Viaje"]);
    expect(g.edges.map((e) => e.target)).toEqual(["image:playa.png"]);
    expect((await loadGraph(db, { missing: true })).nodes.map((n) => n.label)).toContain("Otra nota");
  });

  it("builds the graph from SQLite with ghosts and neighbourhoods", async () => {
    const db = await freshDb();
    const a = await createDoc(db, { title: "A", content: "[[B]] [[Fantasma]]" });
    await createDoc(db, { title: "B", content: "[[C]]" });
    await createDoc(db, { title: "C" });
    const g = await loadGraph(db, { missing: true });
    expect(g.nodes.map((n) => n.label).sort()).toEqual(["A", "B", "C", "Fantasma"]);
    expect(g.edges).toHaveLength(3);
    const local = neighbourhood(g, `doc:${a.id}`, 1);
    expect(local.nodes.map((n) => n.label).sort()).toEqual(["A", "B", "Fantasma"]);
    expect((await loadGraph(db)).nodes).toHaveLength(3);
  });
});
