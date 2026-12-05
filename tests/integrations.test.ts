import { describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { fakePlatform } from "./fakePlatform";
import { saveIntegration, getIntegration, scan, syncIntegration, importItems, unlinkItem, originOf, removeIntegration } from "../src/integrations/connectors";
import { listDocs } from "../src/core/services/documents";
import { nextRun, ensureDefaultAutomations, listAutomations, updateAutomation, tick } from "../src/automations/engine";
import { findTaskCandidates, morningSummary } from "../src/automations/handlers";
import { createTask } from "../src/core/services/tasks";
import { createEvent } from "../src/core/services/events";
import { listInbox } from "../src/core/services/personal";
import { exportJson, exportTasksCsv } from "../src/core/backup";
import { createDoc } from "../src/core/services/documents";

const ROOT = "C:/Intercambio";

describe("FolderConnector", () => {
  it("imports, detects changes, avoids duplicates, keeps origin, supports unlink", async () => {
    const db = await freshDb();
    const files: Record<string, string> = {
      [`${ROOT}/prog/bucles.md`]: "for i in range(10)",
      [`${ROOT}/digital/puertas.md`]: "AND OR NOT",
    };
    const p = fakePlatform(files);
    const id = await saveIntegration(db, "local_folder", "Apuntes", { root: ROOT, recursive: true, autoImport: true, folder: "Apuntes" });
    const integ = (await getIntegration(db, id))!;
    const r1 = await syncIntegration(db, p, integ);
    expect(r1).toMatchObject({ added: 2, errors: 0 });
    const docs = await listDocs(db);
    expect(docs.map((d) => d.title).sort()).toEqual(["bucles", "puertas"]);
    const bucles = docs.find((d) => d.title === "bucles")!;
    expect(bucles.folder).toBe("Apuntes");
    expect(bucles.source).toBe("local_folder");
    expect((await originOf(db, bucles.id))!.external_id).toBe("prog/bucles.md");

    // Unchanged → skipped; changed → updated in place (same document id)
    expect(await syncIntegration(db, p, integ)).toMatchObject({ added: 0, updated: 0 });
    files[`${ROOT}/prog/bucles.md`] = "while True: pass";
    p.scanDir = async (root) => Object.keys(files).filter((k) => k.startsWith(root + "/")).map((abs) => ({ abs, rel: abs.slice(root.length + 1), size: 1, mtime: abs.endsWith("bucles.md") ? 2 : 1 }));
    expect(await syncIntegration(db, p, integ)).toMatchObject({ updated: 1 });
    const [updated] = await db.query<{ content: string; id: string }>("SELECT id, content FROM documents WHERE title = 'bucles'");
    expect(updated!.id).toBe(bucles.id);
    expect(updated!.content).toBe("while True: pass");

    // Unlink: Zinc copy stays, future changes are ignored
    await unlinkItem(db, id, "prog/bucles.md");
    files[`${ROOT}/prog/bucles.md`] = "otra versión";
    p.scanDir = async (root) => Object.keys(files).filter((k) => k.startsWith(root + "/")).map((abs) => ({ abs, rel: abs.slice(root.length + 1), size: 1, mtime: 3 }));
    const r4 = await syncIntegration(db, p, integ);
    expect(r4).toMatchObject({ updated: 0, added: 0 }); // bucles unlinked; puertas has a new mtime but the same hash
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

  it("rejects paths that escape the folder at import time", async () => {
    const db = await freshDb();
    const p = fakePlatform({ [`${ROOT}/x.md`]: "x" });
    const id = await saveIntegration(db, "local_folder", "O", { root: ROOT, recursive: true, autoImport: true, folder: "" });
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

  it("ensureDefaultAutomations aguanta dos arranques a la vez (StrictMode en dev)", async () => {
    const db = await freshDb();
    await Promise.all([ensureDefaultAutomations(db), ensureDefaultAutomations(db)]);
    expect((await listAutomations(db)).length).toBe(9);
  });

  it("runs due automations, skips stale missed runs at startup, records history", async () => {
    const db = await freshDb();
    const p = fakePlatform();
    await ensureDefaultAutomations(db);
    await ensureDefaultAutomations(db);
    const autos = await listAutomations(db);
    expect(autos.length).toBe(9);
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

  it("al abrir, recupera una vez la diaria de hoy; las «solo de noche» pasadas se saltan", async () => {
    const db = await freshDb();
    const p = fakePlatform();
    await ensureDefaultAutomations(db);
    const autos = await listAutomations(db);
    const morning = autos.find((a) => a.kind === "morning_summary")!; // 08:00
    const evening = autos.find((a) => a.kind === "evening_summary")!; // 21:30, solo de noche de serie
    expect(JSON.parse(evening.schedule).night).toBe(true);
    await updateAutomation(db, morning.id, { enabled: true });
    await updateAutomation(db, evening.id, { enabled: true });
    const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
    const due = (id: string, when: Date) => db.execute("UPDATE automations SET next_run_at = ? WHERE id = ?", [when.toISOString(), id]);
    const runs = async (id: string) => db.query<{ status: string; scheduled_for: string }>("SELECT status, scheduled_for FROM automation_runs WHERE automation_id = ? ORDER BY started_at", [id]);
    const next = async (id: string) => (await db.query<{ next_run_at: string }>("SELECT next_run_at FROM automations WHERE id = ?", [id]))[0]!.next_run_at;

    // Cerrado tres días: a las 22:00 se ejecuta una sola vez, la de hoy; la nocturna (21:30) ya pasó y se salta.
    await due(morning.id, at(2, 8)); await due(evening.id, at(4, 21, 30));
    await tick(db, p, at(5, 22), true);
    expect(await runs(morning.id)).toEqual([{ status: "ok", scheduled_for: at(5, 8).toISOString() }]);
    expect((await runs(evening.id)).map((r) => r.status)).toEqual(["skipped"]);
    expect(await next(evening.id)).toBe(at(6, 21, 30).toISOString());

    // Ya se ejecutó hoy: no se repite aunque vuelva a constar como pendiente.
    await db.execute("UPDATE automation_runs SET started_at = ? WHERE status = 'ok'", [at(5, 22).toISOString()]); // independiente del reloj real
    await due(morning.id, at(5, 8));
    await tick(db, p, at(5, 23), true);
    expect((await runs(morning.id)).map((r) => r.status).sort()).toEqual(["ok", "skipped"]);

    await db.execute("DELETE FROM automation_runs");
    // Se saltó hoy (cerrado a las 08:00) y se ejecuta al abrir a las 10:00.
    await due(morning.id, at(5, 8));
    await tick(db, p, at(5, 10), true);
    expect((await runs(morning.id)).map((r) => r.status)).toEqual(["ok"]);
    // La nocturna de hoy aún no ha llegado: no se adelanta y queda para su hora.
    await due(evening.id, at(4, 21, 30));
    await tick(db, p, at(5, 9), true);
    expect((await runs(evening.id)).map((r) => r.status)).toEqual(["skipped"]);
    expect(await next(evening.id)).toBe(at(5, 21, 30).toISOString());
  });

  it("marca «solo de noche» el resumen nocturno de bases antiguas una vez y sin pisar cambios", async () => {
    const db = await freshDb();
    await ensureDefaultAutomations(db);
    const old = JSON.stringify({ type: "daily", time: "21:30" });
    const reset = async () => {
      await db.execute("UPDATE automations SET schedule = ? WHERE kind = 'evening_summary'", [old]);
      return db.execute("DELETE FROM settings WHERE key = 'migrated.evening_night'");
    };
    const evening = async () => JSON.parse((await db.query<{ schedule: string }>("SELECT schedule FROM automations WHERE kind = 'evening_summary'"))[0]!.schedule);
    await reset();
    await ensureDefaultAutomations(db);
    expect((await evening()).night).toBe(true);
    await db.execute("UPDATE automations SET schedule = ? WHERE kind = 'evening_summary'", [old]); // el usuario lo desmarca
    await ensureDefaultAutomations(db);
    expect((await evening()).night).toBeUndefined();
    await reset();
    await db.execute("UPDATE automations SET schedule = ? WHERE kind = 'evening_summary'", [JSON.stringify({ type: "daily", time: "22:00" })]);
    await ensureDefaultAutomations(db);
    expect(await evening()).toEqual({ type: "daily", time: "22:00" });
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
