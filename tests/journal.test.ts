import { describe, expect, it } from "vitest";
import { freshDb, nodeDb } from "./nodeDb";
import { migrate } from "../src/core/db/migrations";
import { EMOTIONS, getJournal, journalRange, journalStreak, moodSeries, saveEmotions, saveJournal, saveJournalDraft, saveMood, streak, topEmotions } from "../src/core/services/personal";
import { createEvent, dayEventInput, deleteEvent, occurrencesBetween } from "../src/core/services/events";
import { rebuildSearchIndex, search } from "../src/core/services/search";
import { fingerprint } from "../src/core/stateSync";

describe("streak", () => {
  it("counts consecutive days ending today, or yesterday while today is empty", () => {
    expect(streak(["2026-12-03", "2026-12-04", "2026-12-05"], "2026-12-05")).toBe(3);
    expect(streak(["2026-12-03", "2026-12-04"], "2026-12-05")).toBe(2);
    expect(streak([], "2026-12-05")).toBe(0);
  });
  it("a skipped day breaks it", () => {
    expect(streak(["2026-12-01", "2026-12-02", "2026-12-04", "2026-12-05"], "2026-12-05")).toBe(2);
    expect(streak(["2026-12-01", "2026-12-02", "2026-12-05"], "2026-12-05")).toBe(1);
    expect(streak(["2026-12-01", "2026-12-02"], "2026-12-05")).toBe(0); // two days empty
  });
  it("crosses month, year and DST changes by calendar day", () => {
    expect(streak(["2026-12-30", "2026-12-31", "2027-01-01"], "2027-01-01")).toBe(3);
    expect(streak(["2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30"], "2026-03-30")).toBe(4); // Europe DST
    expect(streak(["2026-10-24", "2026-10-25", "2026-10-26"], "2026-10-26")).toBe(3);
    expect(streak(["2028-02-28", "2028-02-29", "2028-03-01"], "2028-03-01")).toBe(3); // leap year
  });
});

describe("journal mood", () => {
  it("stores the mood, keeps the text, validates the range and counts a mood-only day", async () => {
    const db = await freshDb();
    await saveMood(db, "2026-12-05", 4);
    await saveJournal(db, "2026-12-05", "hola");
    expect(await getJournal(db, "2026-12-05")).toMatchObject({ mood: 4, content: "hola" });
    await expect(saveMood(db, "2026-12-05", 6)).rejects.toThrow();
    await expect(saveMood(db, "2026-12-05", 2.5)).rejects.toThrow();
    await saveMood(db, "2026-12-04", 2); // no text
    await saveJournalDraft(db, "2026-12-03", "borrador IA"); // AI draft alone does not count
    expect(await journalStreak(db, "2026-12-05")).toBe(2);
    await saveMood(db, "2026-12-04", null);
    expect(await journalStreak(db, "2026-12-05")).toBe(1);
  });
  it("mood is user data for sync", async () => {
    const db = await freshDb();
    const a = await fingerprint(db);
    await saveMood(db, "2026-12-05", 3);
    expect(await fingerprint(db)).not.toBe(a);
  });
});

describe("migration v4", () => {
  it("upgrades a v3 database keeping entries, mood null, range checked", async () => {
    const db = nodeDb();
    await migrate(db);
    for (const c of ["mood", "mood_pm", "content_pm", "emotions"]) await db.execute(`ALTER TABLE journal_entries DROP COLUMN ${c}`);
    await db.execute("PRAGMA user_version = 3");
    await db.execute("INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES ('2026-01-01','viejo','n','n')");
    expect(await migrate(db)).toMatchObject({ from: 3, to: 4 });
    expect(await db.query("SELECT content, mood FROM journal_entries")).toEqual([{ content: "viejo", mood: null }]);
    expect(await db.query("SELECT mood_pm, content_pm, emotions FROM journal_entries")).toEqual([{ mood_pm: null, content_pm: "", emotions: "[]" }]);
    await expect(db.execute("UPDATE journal_entries SET mood = 9")).rejects.toThrow();
  });
});

describe("morning and afternoon, emotions, 30 days", () => {
  it("keeps the two parts apart and indexes both texts", async () => {
    const db = await freshDb();
    await saveJournal(db, "2026-12-05", "por la mañana", "am");
    await saveJournal(db, "2026-12-05", "zanahoria por la tarde", "pm");
    await saveMood(db, "2026-12-05", 2, "am");
    await saveMood(db, "2026-12-05", 5, "pm");
    expect(await getJournal(db, "2026-12-05")).toMatchObject({ content: "por la mañana", content_pm: "zanahoria por la tarde", mood: 2, mood_pm: 5 });
    expect(JSON.stringify(await search(db, "zanahoria"))).toContain("journal:2026-12-05");
    await expect(saveMood(db, "2026-12-05", 0, "pm")).rejects.toThrow();
  });
  it("emotions: fixed set, no duplicates, counts as an entry", async () => {
    const db = await freshDb();
    await saveEmotions(db, "2026-12-05", ["triste", "tranquilo", "triste", "inventada"]);
    expect((await getJournal(db, "2026-12-05"))!.emotions).toBe(JSON.stringify(["tranquilo", "triste"]));
    expect(await journalStreak(db, "2026-12-05")).toBe(1);
  });
  it("series of 30 days (mean of both parts, null when empty) and most felt", async () => {
    const db = await freshDb();
    await saveMood(db, "2026-12-05", 2); await saveMood(db, "2026-12-05", 4, "pm");
    await saveMood(db, "2026-11-06", 5); // 29 days before: inside
    await saveMood(db, "2026-11-05", 1); // 30 days before: outside
    await saveEmotions(db, "2026-12-05", ["cansado", "contento"]);
    await saveEmotions(db, "2026-12-04", ["cansado"]);
    await saveEmotions(db, "2026-12-03", ["contento", "agradecido", "cansado"]);
    const rows = await journalRange(db, "2026-11-06", "2026-12-05");
    const s = moodSeries(rows, "2026-12-05");
    expect(s).toHaveLength(30);
    expect(s[0]).toEqual({ date: "2026-11-06", mood: 5 });
    expect(s[29]).toEqual({ date: "2026-12-05", mood: 3 });
    expect(s[28]!.mood).toBeNull();
    expect(topEmotions(rows)).toEqual([{ emotion: "cansado", count: 3 }, { emotion: "contento", count: 2 }, { emotion: "agradecido", count: 1 }]);
    expect(topEmotions(rows, 1)).toHaveLength(1);
    expect(EMOTIONS).toContain("cansado");
  });
});

describe("events from the day panel", () => {
  it("creates all-day and timed local events, lists them that day, deletes them", async () => {
    const db = await freshDb();
    const a = await createEvent(db, dayEventInput("2026-12-08", "Entrega", null, "#fcd34d"));
    const t = await createEvent(db, dayEventInput("2026-12-08", "Clase", "09:30", null));
    expect([a.source, a.all_day, a.end_at, a.color]).toEqual(["local", 1, "2026-12-09", "#fcd34d"]);
    expect(new Date(t.end_at).getTime() - new Date(t.start_at).getTime()).toBe(3600_000);
    const occ = await occurrencesBetween(db, new Date(2026, 11, 8), new Date(2026, 11, 9));
    expect(occ.map((o) => o.event.title).sort()).toEqual(["Clase", "Entrega"]);
    expect(() => dayEventInput("2026-12-08", "x", "9:30", null)).toThrow();
    await expect(createEvent(db, dayEventInput("2026-12-08", "  ", null, null))).rejects.toThrow();
    await deleteEvent(db, a.id);
    expect(await occurrencesBetween(db, new Date(2026, 11, 8), new Date(2026, 11, 9))).toHaveLength(1);
  });
});

describe("review fixes", () => {
  it("migrating v3 to v4 does not change the sync fingerprint; real changes still do", async () => {
    const db = nodeDb();
    await migrate(db);
    for (const c of ["mood", "mood_pm", "content_pm", "emotions"]) await db.execute(`ALTER TABLE journal_entries DROP COLUMN ${c}`);
    await db.execute("PRAGMA user_version = 3");
    await db.execute("INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES ('2026-01-01','viejo','n','n')");
    const before = await fingerprint(db);
    await migrate(db);
    expect(await fingerprint(db)).toBe(before);
    await saveMood(db, "2026-01-01", 3);
    expect(await fingerprint(db)).not.toBe(before);
  });
  it("rebuilding the search index keeps the afternoon text", async () => {
    const db = await freshDb();
    await saveJournal(db, "2026-12-05", "mañana", "am");
    await saveJournal(db, "2026-12-05", "pepinillo", "pm");
    await rebuildSearchIndex(db);
    expect(JSON.stringify(await search(db, "pepinillo"))).toContain("journal:2026-12-05");
    expect(JSON.stringify(await search(db, "mañana"))).toContain("journal:2026-12-05");
  });
  it("rejects invalid, empty or impossible times; only local events can be deleted", async () => {
    for (const t of ["99:99", "", "9:30", "ab:cd"]) expect(() => dayEventInput("2026-12-08", "x", t, null)).toThrow("Hora inválida");
    const db = await freshDb();
    await db.execute("INSERT INTO events(id,title,start_at,end_at,source,created_at,updated_at) VALUES ('x','Ext','2026-12-08','2026-12-09','ics','n','n')");
    await expect(deleteEvent(db, "x")).rejects.toThrow(/solo lectura/);
  });
});
