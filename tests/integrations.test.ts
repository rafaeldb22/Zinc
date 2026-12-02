import { describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { fakePlatform } from "./fakePlatform";
import { parseManifest, saveIntegration, getIntegration, scan, syncIntegration, importItems, unlinkItem, originOf, removeIntegration, isSafeRel } from "../src/integrations/connectors";
import { listDocs } from "../src/core/services/documents";
import { tagsOf } from "../src/core/services/tags";
import { nextRun, ensureDefaultAutomations, listAutomations, updateAutomation, tick } from "../src/automations/engine";
import { findTaskCandidates, morningSummary } from "../src/automations/handlers";
import { createTask } from "../src/core/services/tasks";
import { createEvent } from "../src/core/services/events";
import { listInbox } from "../src/core/services/personal";
import { exportJson, exportTasksCsv } from "../src/core/backup";
import { createDoc } from "../src/core/services/documents";

const ROOT = "C:/Intercambio";
const manifest = (items: unknown[]) => JSON.stringify({ format: "zinc-exchange", version: 1, source: "oganesson", items });

describe("OganessonConnector", () => {
  it("validates untrusted manifests", () => {
    const { manifest: m, errors } = parseManifest(manifest([
      { id: "n1", path: "a.md", title: "A", tags: ["x", 3], open_uri: "notas://nota/n1" },
      { id: "n2", path: "../../secreto.txt" },
      { id: "n3", path: "C:/Windows/win.ini" },
      { id: "n1", path: "dup.md" },
      { id: "n4", path: "b.md", open_uri: "javascript:alert(1)" },
    ]));
    expect(m!.items.map((i) => i.id)).toEqual(["n1", "n4"]);
    expect(m!.items[0]!.tags).toEqual(["x"]);
    expect(m!.items[1]!.open_uri).toBeUndefined();
    expect(errors).toHaveLength(3);
    expect(parseManifest("{}").manifest).toBeNull();
    expect(isSafeRel("a/../b")).toBe(false);
  });

  it("imports only authorized items, detects changes, avoids duplicates, keeps origin, supports unlink", async () => {
    const db = await freshDb();
    const files: Record<string, string> = {
      [`${ROOT}/zinc-manifest.json`]: manifest([
        { id: "n1", path: "prog/bucles.md", title: "Bucles en Python", folder: "Programación", tags: ["python"], open_uri: "notas://nota/n1" },
        { id: "n2", path: "digital/puertas.md", title: "Puertas lógicas" },
      ]),
      [`${ROOT}/prog/bucles.md`]: "for i in range(10)",
      [`${ROOT}/digital/puertas.md`]: "AND OR NOT",
      [`${ROOT}/no-autorizado.md`]: "esto no está en el manifiesto",
    };
    const p = fakePlatform(files);
    const id = await saveIntegration(db, "oganesson", "Oganesson", { root: ROOT, recursive: true, autoImport: true, folder: "" });
    const integ = (await getIntegration(db, id))!;
    const r1 = await syncIntegration(db, p, integ);
    expect(r1).toMatchObject({ added: 2, errors: 0 });
    const docs = await listDocs(db);
    expect(docs.map((d) => d.title).sort()).toEqual(["Bucles en Python", "Puertas lógicas"]);
    const bucles = docs.find((d) => d.title === "Bucles en Python")!;
    expect(bucles.folder).toBe("Programación");
    expect(bucles.source).toBe("oganesson");
    expect(bucles.source_ref).toBe("notas://nota/n1");
    expect((await tagsOf(db, `doc:${bucles.id}`)).map((t) => t.name)).toEqual(["python"]);
    expect((await originOf(db, bucles.id))!.external_id).toBe("n1");

    // Unchanged → skipped; changed → updated in place (same document id)
    expect(await syncIntegration(db, p, integ)).toMatchObject({ added: 0, updated: 0 });
    files[`${ROOT}/prog/bucles.md`] = "while True: pass";
    p.scanDir = async (root) => Object.keys(files).filter((k) => k.startsWith(root + "/")).map((abs) => ({ abs, rel: abs.slice(root.length + 1), size: 1, mtime: abs.endsWith("bucles.md") ? 2 : 1 }));
    expect(await syncIntegration(db, p, integ)).toMatchObject({ updated: 1 });
    const [updated] = await db.query<{ content: string; id: string }>("SELECT id, content FROM documents WHERE title = 'Bucles en Python'");
    expect(updated!.id).toBe(bucles.id);
    expect(updated!.content).toBe("while True: pass");

    // Unlink: Zinc copy stays, future changes are ignored
    await unlinkItem(db, id, "n1");
    files[`${ROOT}/prog/bucles.md`] = "otra versión";
    p.scanDir = async (root) => Object.keys(files).filter((k) => k.startsWith(root + "/")).map((abs) => ({ abs, rel: abs.slice(root.length + 1), size: 1, mtime: 3 }));
    const r4 = await syncIntegration(db, p, integ);
    expect(r4).toMatchObject({ updated: 0, added: 0 }); // n1 unlinked; n2 has a new mtime but the same hash
    const [still] = await db.query<{ content: string }>("SELECT content FROM documents WHERE id = ?", [bucles.id]);
    expect(still!.content).toBe("while True: pass");
    const log = await db.query("SELECT * FROM sync_log WHERE integration_id = ?", [id]);
    expect(log.length).toBe(4);

    // Disconnect + purge removes Zinc copies only
    await removeIntegration(db, p, id, true);
    expect(await listDocs(db)).toHaveLength(0);
    expect(files[`${ROOT}/prog/bucles.md`]).toBe("otra versión");
  });

  it("review mode lists new items without importing them; manual import works", async () => {
    const db = await freshDb();
    const p = fakePlatform({ [`${ROOT}/a.md`]: "uno", [`${ROOT}/b.pdf`]: "%PDF" });
    const id = await saveIntegration(db, "local_folder", "Apuntes", { root: ROOT, recursive: true, autoImport: false, folder: "Apuntes", extensions: ["md"] });
    const integ = (await getIntegration(db, id))!;
    const r = await syncIntegration(db, p, integ);
    expect(r).toMatchObject({ added: 0, pendingReview: 1 });
    const { items } = await scan(db, p, integ);
    expect(items.map((i) => i.rel)).toEqual(["a.md"]);
    await importItems(db, p, integ, items);
    expect((await listDocs(db)).map((d) => [d.title, d.folder])).toEqual([["a", "Apuntes"]]);
  });

  it("rejects manifest paths that escape the folder at import time too", async () => {
    const db = await freshDb();
    const p = fakePlatform({ [`${ROOT}/x.md`]: "x" });
    const id = await saveIntegration(db, "oganesson", "O", { root: ROOT, recursive: true, autoImport: true, folder: "" });
    const r = await importItems(db, p, (await getIntegration(db, id))!, [{ externalId: "e", rel: "../fuera.md", abs: "", title: "", mtime: 1, state: "new", documentId: null }]);
    expect(r.errors).toBe(1);
  });
});

describe("automations", () => {
  it("computes next runs in local time", () => {
    const from = new Date(2026, 11, 2, 9, 0);
    expect(nextRun({ type: "daily", time: "08:00" }, from)).toEqual(new Date(2026, 11, 3, 8, 0));
    expect(nextRun({ type: "daily", time: "10:00" }, from)).toEqual(new Date(2026, 11, 2, 10, 0));
    expect(nextRun({ type: "weekly", day: 0, time: "18:00" }, from)).toEqual(new Date(2026, 11, 6, 18, 0)); // next Sunday
    expect(nextRun({ type: "manual" }, from)).toBeNull();
    // DST (Europe): the last Sunday of March keeps 08:00 wall time
    expect(nextRun({ type: "daily", time: "08:00" }, new Date(2026, 2, 28, 9, 0))!.getHours()).toBe(8);
  });

  it("runs due automations, skips stale missed runs at startup, records history", async () => {
    const db = await freshDb();
    const p = fakePlatform();
    await ensureDefaultAutomations(db);
    await ensureDefaultAutomations(db);
    const autos = await listAutomations(db);
    expect(autos.length).toBe(8);
    const morning = autos.find((a) => a.kind === "morning_summary")!;
    await updateAutomation(db, morning.id, { enabled: true });
    // due 1 hour ago → recovered once
    await db.execute("UPDATE automations SET next_run_at = ? WHERE id = ?", [new Date(Date.now() - 3600_000).toISOString(), morning.id]);
    await tick(db, p, new Date(), true);
    let runs = await db.query<{ status: string }>("SELECT status FROM automation_runs WHERE automation_id = ?", [morning.id]);
    expect(runs.map((r) => r.status)).toEqual(["ok"]);
    // due 2 days ago → skipped, not run
    await db.execute("UPDATE automations SET next_run_at = ? WHERE id = ?", [new Date(Date.now() - 2 * 86400_000).toISOString(), morning.id]);
    await tick(db, p, new Date(), true);
    runs = await db.query<{ status: string }>("SELECT status FROM automation_runs WHERE automation_id = ? ORDER BY started_at", [morning.id]);
    expect(runs.map((r) => r.status).sort()).toEqual(["ok", "skipped"]);
    const [a] = await db.query<{ next_run_at: string }>("SELECT next_run_at FROM automations WHERE id = ?", [morning.id]);
    expect(Date.parse(a!.next_run_at)).toBeGreaterThan(Date.now());
  });

  it("morning summary is deterministic and works without AI", async () => {
    const db = await freshDb();
    const now = new Date(2026, 11, 2, 7, 0);
    await createTask(db, { title: "Entregar práctica", due_date: "2026-12-02", priority: 0 });
    await createTask(db, { title: "Olvidada", due_date: "2026-11-20" });
    await createEvent(db, { title: "Clase de Digital", start_at: new Date(2026, 11, 2, 9).toISOString(), end_at: new Date(2026, 11, 2, 11).toISOString() });
    await createEvent(db, { title: "Tutoría", start_at: new Date(2026, 11, 2, 10).toISOString(), end_at: new Date(2026, 11, 2, 10, 30).toISOString() });
    const out = await morningSummary({ db, platform: fakePlatform(), automationId: "x", allowAi: false, aiBudgetLeft: 0, config: {}, now });
    expect(out.markdown).toContain("Clase de Digital");
    expect(out.markdown).toContain("se solapa");
    expect(out.markdown).toContain("Entregar práctica");
    expect(out.markdown).toMatch(/Atrasadas \(1\)/);
    expect(out.markdown).not.toContain("generada por IA");
  });

  it("detects task candidates and sends them to the inbox once", async () => {
    expect(findTaskCandidates("- [ ] Repasar tema 3\n- [x] Hecho\nTODO: llamar al tutor\n* [ ] ab")).toEqual(["Repasar tema 3", "llamar al tutor"]);
    const db = await freshDb();
    await createDoc(db, { title: "Plan", content: "- [ ] Estudiar grafos" });
    const { taskDetection } = await import("../src/automations/handlers");
    const ctx = { db, platform: fakePlatform(), automationId: "x", allowAi: false, aiBudgetLeft: 0, config: {} };
    await taskDetection(ctx);
    await taskDetection(ctx);
    expect((await listInbox(db)).map((i) => i.content)).toEqual(["Estudiar grafos"]);
  });
});

describe("export", () => {
  it("exports JSON without secrets and CSV safe from formula injection", async () => {
    const db = await freshDb();
    await createTask(db, { title: "=HYPERLINK(\"http://x\")", description: "a, b" });
    const json = JSON.parse(await exportJson(db));
    expect(json.format).toBe("zinc-export");
    expect(json.data.tasks).toHaveLength(1);
    expect(JSON.stringify(json)).not.toMatch(/api[_-]?key/i);
    const csv = await exportTasksCsv(db);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain('"a, b"');
  });
});

describe("automation AI privacy", () => {
  it("strips journal and restricted titles from data sent to AI", async () => {
    const { aiSafeData } = await import("../src/automations/handlers");
    const { updateDoc } = await import("../src/core/services/documents");
    const db = await freshDb();
    const d = await createDoc(db, { title: "Informe médico", content: "x" });
    await updateDoc(db, d.id, { privacy: "local_only" });
    const md = "## Revisión\n\n### Documentos recientes\n- [[Informe médico]]\n- [[Apuntes de grafos]]\n\n### Diario\n\n- 2026-12-01: hoy me sentí mal";
    let out = (await aiSafeData(db, md)).data;
    expect(out).toContain("Apuntes de grafos");
    expect(out).not.toContain("Informe médico");
    expect(out).toContain("hoy me sentí mal"); // journal defaults to "private" (allowed)
    const { setSetting } = await import("../src/core/services/settings");
    await setSetting(db, "privacy.journal", "local_only");
    out = (await aiSafeData(db, md)).data;
    expect(out).not.toContain("hoy me sentí mal");
  });
});
