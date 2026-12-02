import { describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { createTask, listTasks, setDependency, taskHistory, updateTask } from "../src/core/services/tasks";
import { createEvent, exportIcs, findConflicts, importIcs, occurrencesBetween, parseIcs, updateEvent } from "../src/core/services/events";
import { nextOccurrence } from "../src/core/services/recurrence";
import { goalProgress, saveGoal } from "../src/core/services/goals";
import { activeMemories, saveMemory } from "../src/core/services/personal";

describe("tasks", () => {
  it("creates, edits with history, filters by view", async () => {
    const db = await freshDb();
    await expect(createTask(db, { title: "  " })).rejects.toThrow();
    const t = await createTask(db, { title: "Entregar práctica", due_date: "2026-12-01", priority: 1 });
    await createTask(db, { title: "Leer tema", due_date: "2026-12-10" });
    expect((await listTasks(db, { view: "overdue", today: "2026-12-02" })).map((x) => x.title)).toEqual(["Entregar práctica"]);
    expect((await listTasks(db, { view: "upcoming", today: "2026-12-02" })).map((x) => x.title)).toEqual(["Leer tema"]);
    const done = await updateTask(db, t.id, { status: "done" });
    expect(done.completed_at).not.toBeNull();
    expect((await taskHistory(db, t.id)).length).toBe(2);
    expect(await listTasks(db, { view: "completed" })).toHaveLength(1);
  });

  it("spawns the next occurrence of a recurring task", async () => {
    const db = await freshDb();
    const t = await createTask(db, { title: "Gimnasio", due_date: "2026-12-07", recurrence: "FREQ=WEEKLY" });
    await updateTask(db, t.id, { status: "done" });
    const open = await listTasks(db, { view: "open" });
    expect(open.map((x) => x.due_date)).toEqual(["2026-12-14"]);
  });

  it("rejects dependency cycles", async () => {
    const db = await freshDb();
    const a = await createTask(db, { title: "A" }), b = await createTask(db, { title: "B" }), c = await createTask(db, { title: "C" });
    await setDependency(db, a.id, b.id, true);
    await setDependency(db, b.id, c.id, true);
    await expect(setDependency(db, c.id, a.id, true)).rejects.toThrow(/ciclo/);
  });
});

describe("calendar", () => {
  it("computes next occurrence for monthly rules", () => {
    expect(nextOccurrence("FREQ=MONTHLY", "2026-01-31")).toBe("2026-03-31");
    expect(nextOccurrence("FREQ=DAILY", "2026-12-31")).toBe("2027-01-01");
    expect(nextOccurrence("garbage", "2026-01-01")).toBeNull();
  });

  it("expands recurring events and detects conflicts", async () => {
    const db = await freshDb();
    const s = new Date(2026, 11, 7, 9, 0), e = new Date(2026, 11, 7, 10, 0);
    await createEvent(db, { title: "Clase", start_at: s.toISOString(), end_at: e.toISOString(), recurrence: "FREQ=WEEKLY;COUNT=4" });
    await createEvent(db, { title: "Tutoría", start_at: new Date(2026, 11, 14, 9, 30).toISOString(), end_at: new Date(2026, 11, 14, 10, 30).toISOString() });
    await createEvent(db, { title: "Festivo", start_at: "2026-12-14", end_at: "2026-12-15", all_day: 1 });
    const occ = await occurrencesBetween(db, new Date(2026, 11, 1), new Date(2027, 0, 31));
    expect(occ.filter((o) => o.event.title === "Clase")).toHaveLength(4);
    const conflicts = findConflicts(occ);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.map((o) => o.event.title).sort()).toEqual(["Clase", "Tutoría"]);
    // wall-clock stays at 09:00 for every occurrence
    expect(new Set(occ.filter((o) => o.event.title === "Clase").map((o) => o.start.getHours()))).toEqual(new Set([9]));
  });

  it("round-trips ICS and protects read-only external events", async () => {
    const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x1\r\nDTSTART:20261210T090000Z\r\nDTEND:20261210T100000Z\r\nSUMMARY:Examen\\, Digital\r\nDESCRIPTION:Aula 3\\nTraer DNI\r\n  y calculadora\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:x2\r\nDTSTART;VALUE=DATE:20261224\r\nSUMMARY:Nochebuena\r\nEND:VEVENT\r\nEND:VCALENDAR";
    const parsed = parseIcs(ics);
    expect(parsed[0]).toMatchObject({ title: "Examen, Digital", description: "Aula 3\nTraer DNI y calculadora", start_at: "2026-12-10T09:00:00.000Z" });
    expect(parsed[1]).toMatchObject({ all_day: 1, start_at: "2026-12-24", end_at: "2026-12-25" });
    const db = await freshDb();
    expect(await importIcs(db, ics, "google", true)).toEqual({ added: 2, updated: 0 });
    expect(await importIcs(db, ics, "google", true)).toEqual({ added: 0, updated: 2 });
    const [ev] = await db.query<{ id: string }>("SELECT id FROM events WHERE external_id = 'x1'");
    await expect(updateEvent(db, ev!.id, { title: "x" })).rejects.toThrow(/solo lectura/);
    const out = exportIcs(await db.query("SELECT * FROM events ORDER BY start_at"));
    expect(parseIcs(out).map((e) => e.title)).toEqual(["Examen, Digital", "Nochebuena"]);
  });
});

describe("goals & memory", () => {
  it("reports progress only from verifiable data", async () => {
    const db = await freshDb();
    const q = await saveGoal(db, { title: "Leer 12 libros", kind: "quantitative", target_value: 12, current_value: 3 });
    expect(goalProgress(q, [])).toBe(0.25);
    const ql = await saveGoal(db, { title: "Aprender Rust" });
    expect(goalProgress(ql, [])).toBeNull();
  });

  it("AI memories start as proposals; superseded and expired memories are not retrieved", async () => {
    const db = await freshDb();
    const old = await saveMemory(db, { category: "personal", content: "Vivo en Sevilla" });
    await saveMemory(db, { category: "personal", content: "Vivo en Madrid", supersedes: old });
    await saveMemory(db, { category: "temporary", content: "Esta semana tengo exámenes", expires_at: "2020-01-01T00:00:00Z" });
    await saveMemory(db, { category: "inferred", content: "Le gusta Rust" }, "ai");
    expect((await activeMemories(db)).map((m) => m.content)).toEqual(["Vivo en Madrid"]);
  });
});

describe("event reminders", () => {
  it("notifies once when the reminder time arrives", async () => {
    const { eventReminders } = await import("../src/automations/engine");
    const { createEvent } = await import("../src/core/services/events");
    const { listNotifications } = await import("../src/core/services/personal");
    const db = await freshDb();
    const start = new Date("2026-12-02T10:00:00Z");
    await createEvent(db, { title: "Tutoría", start_at: start.toISOString(), end_at: new Date(start.getTime() + 3600_000).toISOString(), reminder_min: 30 });
    await eventReminders(db, new Date("2026-12-02T09:00:00Z")); // too early
    expect(await listNotifications(db)).toHaveLength(0);
    await eventReminders(db, new Date("2026-12-02T09:31:00Z"));
    await eventReminders(db, new Date("2026-12-02T09:32:00Z"));
    const n = await listNotifications(db);
    expect(n).toHaveLength(1);
    expect(n[0]!.title).toContain("Tutoría");
  });
});

describe("dashboard layout", () => {
  it("normalizes and persists", async () => {
    const d = await import("../src/core/services/dashboards");
    const avail = [{ id: "a", size: 1 as const }, { id: "b", size: 2 as const }, { id: "c", size: 1 as const, visible: false }];
    expect(d.normalizeLayout(null, avail)).toEqual([{ id: "a", size: 1, visible: true }, { id: "b", size: 2, visible: true }, { id: "c", size: 1, visible: false }]);
    expect(d.normalizeLayout([{ id: "b", size: 1, visible: false }, { id: "gone", size: 1, visible: true }], avail).map((w) => w.id)).toEqual(["b", "a", "c"]);
    const db = await freshDb();
    expect(await d.loadLayout(db)).toBeNull();
    await d.saveLayout(db, [{ id: "a", size: 2, visible: true }]);
    await d.saveLayout(db, [{ id: "b", size: 1, visible: true }]);
    expect(await d.loadLayout(db)).toEqual([{ id: "b", size: 1, visible: true }]);
  });
});
