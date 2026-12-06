import { describe, expect, it } from "vitest";
import { folderColor, topFolders, FOLDER_COLORS } from "../src/ui/folderColor";

describe("folders", () => {
  it("gives a folder and its subfolders the same colour, from the palette", () => {
    expect(folderColor("Universidad")).toBe(folderColor("Universidad/Álgebra"));
    expect(FOLDER_COLORS).toContain(folderColor("Casa"));
  });
  it("adds subfolders to their top-level folder and sorts by name", () => {
    expect(topFolders([{ folder: "Zinc", n: 2 }, { folder: "Casa/Cocina", n: 3 }, { folder: "Casa", n: 1 }, { folder: "", n: 9 }]))
      .toEqual([{ name: "Casa", n: 4 }, { name: "Zinc", n: 2 }]);
  });
});

import { shapeDots } from "../src/ui/shapeThumb";
describe("shapeDots", () => {
  it("sketches every shape inside the thumbnail box, deterministically", () => {
    for (const s of ["sphere", "galaxy", "cube", "spiral", "rings"] as const) {
      const a = shapeDots(s);
      expect(a).toHaveLength(70);
      expect(a.every((d) => d.x >= 0 && d.x <= 56 && d.y >= 0 && d.y <= 36)).toBe(true);
      expect(shapeDots(s)).toEqual(a);
    }
  });
});

import { freshDb } from "./nodeDb";
import { createDoc, folderFilter, listDocs } from "../src/core/services/documents";

describe("folder filter", () => {
  const list = async (db: Awaited<ReturnType<typeof freshDb>>, f: string) => {
    const q = folderFilter(f);
    return (await db.query<{ title: string }>(`SELECT title FROM documents WHERE kind IN ('note','idea') AND archived = 0 AND ${q.sql} ORDER BY title`, q.params)).map((r) => r.title);
  };
  it("matches the folder and its subfolders exactly: no wildcards, case-sensitive", async () => {
    const db = await freshDb();
    for (const [title, folder] of [["a", "Casa"], ["b", "Casa/Cocina"], ["c", "CASA"], ["d", "Ca%"], ["e", "Ca%/x"], ["f", "Ca_a"], ["g", "Casanova"], ["h", "Otra"]] as const) await createDoc(db, { title, folder });
    expect(await list(db, "Casa")).toEqual(["a", "b"]);
    expect(await list(db, "Ca%")).toEqual(["d", "e"]);
    expect(await list(db, "Ca_a")).toEqual(["f"]);
    expect(await list(db, "CASA")).toEqual(["c"]);
    // the library uses the same predicate
    expect((await listDocs(db, { folder: "Ca%" })).map((d) => d.title).sort()).toEqual(["d", "e"]);
    expect((await listDocs(db, { folder: "Casa" })).map((d) => d.title).sort()).toEqual(["a", "b"]);
    expect((await listDocs(db, { folder: "ca_a" })).map((d) => d.title)).toEqual([]);
  });
  it("the sidebar counter equals the list it opens", async () => {
    const db = await freshDb();
    await createDoc(db, { title: "n1", folder: "Casa" }); await createDoc(db, { title: "n2", folder: "Casa/Cocina" });
    await createDoc(db, { title: "i1", folder: "Casa", kind: "idea" }); await createDoc(db, { title: "j1", folder: "Casa", kind: "link" });
    const rows = await db.query<{ folder: string; n: number }>("SELECT folder, count(*) AS n FROM documents WHERE folder <> '' AND archived = 0 AND kind IN ('note','idea') GROUP BY folder");
    const casa = topFolders(rows).find((f) => f.name === "Casa")!;
    expect(casa.n).toBe((await list(db, "Casa")).length);
  });
});
