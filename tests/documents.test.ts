import { describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { fakePlatform } from "./fakePlatform";
import { backlinks, chunkText, createDoc, deleteDoc, extractWikiLinks, updateDoc, versions } from "../src/core/services/documents";
import { importFile } from "../src/core/processing";
import { search, rebuildSearchIndex, ftsQuery } from "../src/core/services/search";
import { tagsOf } from "../src/core/services/tags";
import { relationsOf } from "../src/core/services/relations";

describe("documents", () => {
  it("parses wiki links", () => {
    expect(extractWikiLinks("ver [[Álgebra]] y [[Física|fis]] y [[Álgebra#tema 2]]")).toEqual(["Álgebra", "Física"]);
  });

  it("chunks long text with bounded size", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Párrafo ${i} `.repeat(20)).join("\n\n");
    const chunks = chunkText(text, 1200, 150);
    expect(chunks.length).toBeGreaterThan(5);
    expect(Math.max(...chunks.map((c) => c.length))).toBeLessThanOrEqual(1200 + 150 + 2);
  });

  it("creates notes with links, backlinks, inline tags, versions and search", async () => {
    const db = await freshDb();
    const a = await createDoc(db, { title: "Programación", content: "Bucles y #python. Relacionado con [[Matemáticas]]" });
    expect((await relationsOf(db, `doc:${a.id}`))[0]!.dst).toBe("missing:Matemáticas");
    const b = await createDoc(db, { title: "Matemáticas", content: "Álgebra lineal" });
    expect((await backlinks(db, b.id)).map((d) => d.title)).toEqual(["Programación"]);
    expect((await tagsOf(db, `doc:${a.id}`)).map((t) => t.name)).toEqual(["python"]);
    await updateDoc(db, a.id, { content: "Recursividad" });
    expect(await versions(db, a.id)).toHaveLength(1);
    expect((await search(db, "algebra"))[0]!.title).toBe("Matemáticas");
    expect((await search(db, "recursiv"))[0]!.title).toBe("Programación");
    expect(await rebuildSearchIndex(db)).toBe(2);
    expect(await search(db, "recursiv")).toHaveLength(1);
  });

  it("keeps note titles unique", async () => {
    const db = await freshDb();
    await createDoc(db, { title: "Idea" });
    expect((await createDoc(db, { title: "idea" })).title).toBe("idea (2)");
  });

  it("sanitizes FTS input", async () => {
    const db = await freshDb();
    expect(ftsQuery('a" OR 1=1 --')).toBe('"a"* "OR"* "1"* "1"*');
    await expect(search(db, 'NEAR( "x')).resolves.toEqual([]);
  });
});

describe("import pipeline", () => {
  it("imports, extracts, dedupes by hash and detects mentions", async () => {
    const db = await freshDb();
    const body = "# Tema 1\nLa Programación funcional usa funciones puras.";
    const p = fakePlatform({ "C:/a/apuntes.md": body, "C:/b/copia.md": body });
    await createDoc(db, { title: "Programación", content: "x" });
    const r1 = await importFile(db, p, "C:/a/apuntes.md");
    expect(r1.duplicate).toBe(false);
    expect(r1.doc.status).toBe("ready");
    expect(r1.doc.content).toContain("funciones puras");
    expect(JSON.parse(r1.doc.properties).extracted.heading).toBe("Tema 1");
    const r2 = await importFile(db, p, "C:/b/copia.md");
    expect(r2.duplicate).toBe(true);
    expect(r2.doc.id).toBe(r1.doc.id);
    const rels = await relationsOf(db, `doc:${r1.doc.id}`);
    expect(rels.some((r) => r.kind === "reference" && r.status === "suggested")).toBe(true);
    expect(await db.query("SELECT * FROM chunks WHERE document_id = ?", [r1.doc.id])).toHaveLength(1);
  });

  it("marks unsupported formats as errors without losing the original", async () => {
    const db = await freshDb();
    const p = fakePlatform({ "C:/x/file.xyz": "data" });
    await expect(importFile(db, p, "C:/x/file.xyz")).rejects.toThrow(/no soportado/);
    const [d] = await db.query<{ status: string; stored_path: string }>("SELECT status, stored_path FROM documents");
    expect(d!.status).toBe("error");
    expect(p.stored.has(d!.stored_path)).toBe(true);
  });

  it("delete returns the blob only when unreferenced", async () => {
    const db = await freshDb();
    const p = fakePlatform({ "C:/a/n.txt": "hola" });
    const { doc } = await importFile(db, p, "C:/a/n.txt");
    expect(await deleteDoc(db, doc.id)).toBe(doc.stored_path);
  });
});

describe("collections", () => {
  it("adds, counts and deletes", async () => {
    const t = await import("../src/core/services/tags");
    const db = await freshDb();
    const c = await t.createCollection(db, "Lecturas");
    await t.addToCollection(db, c, "doc:a"); await t.addToCollection(db, c, "doc:a"); await t.addToCollection(db, c, "doc:b");
    expect((await t.listCollections(db))[0]).toMatchObject({ name: "Lecturas", count: 2 });
    await t.deleteCollection(db, c);
    expect(await t.listCollections(db)).toEqual([]);
    await expect(t.createCollection(db, " ")).rejects.toThrow();
  });
});
