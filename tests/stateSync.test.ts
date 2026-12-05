import { afterAll, afterEach, describe, expect, it } from "vitest";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { freshDb, nodeDb } from "./nodeDb";
import { fakePlatform } from "./fakePlatform";
import { migrate } from "../src/core/db/migrations";
import type { Db } from "../src/core/db/types";
import { createVault } from "../src/core/vault";
import { setVaultHook } from "../src/core/vaultHook";
import { getSetting, setSetting } from "../src/core/services/settings";
import { savePositions } from "../src/core/services/graph";
import { importIcs } from "../src/core/services/events";
import { ensureDefaultAutomations, listAutomations, tick, updateAutomation } from "../src/automations/engine";
import { PRINCIPAL_KEY } from "../src/core/stateSync";
import {
  TABLE_CLASS, decide, exportIfChanged, fingerprint, importPeer, isPrincipal, keepMine, plan, readManifest, whenIdle, type StateStore,
} from "../src/core/stateSync";

afterEach(() => setVaultHook(null));
const root = mkdtempSync(join(tmpdir(), "zinc-statesync-"));
const open: (() => void)[] = [];
afterAll(() => { open.forEach((close) => close()); rmSync(root, { recursive: true, force: true }); });

describe("table classification", () => {
  it("every table of the schema is classified, and nothing else", async () => {
    const db = await freshDb();
    const all = await db.query<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
    const virtual = all.filter((t) => /^CREATE VIRTUAL/i.test(t.sql)).map((t) => t.name);
    const shadow = new Set(virtual.flatMap((v) => ["data", "idx", "content", "docsize", "config"].map((x) => `${v}_${x}`))); // FTS5
    const tables = all.map((t) => t.name).filter((n) => !shadow.has(n)).sort();
    expect(Object.keys(TABLE_CLASS).sort()).toEqual(tables);
  });
});

describe("fingerprint", () => {
  it("ignores what the vault import, the graph layout and local settings write; counts database-only data", async () => {
    const db = await freshDb();
    const v = createVault(db, fakePlatform());
    const fp0 = await fingerprint(db);
    await v.importText("Notas/Idea.md", "hola #etiqueta [[Otra]]");
    await v.importText("Objetivos/Correr.md", "---\ntipo: objetivo\nmeta: 10\n---\nkm");
    await savePositions(db, [{ ref: "doc:x", x: 1, y: 2 }]);
    await setSetting(db, "terminal.keepAwake", false);
    await setSetting(db, "seen.algo", true);
    await setSetting(db, "reminded.evento", true);
    await importIcs(db, ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:x1", "SUMMARY:Clase", "DTSTART:20261210T100000Z", "DTEND:20261210T110000Z", "END:VEVENT", "END:VCALENDAR"].join("\r\n"));
    expect((await db.query("SELECT 1 FROM events")).length).toBe(1);
    expect(await fingerprint(db)).toBe(fp0);

    const [g] = await db.query<{ id: string }>("SELECT id FROM goals");
    await db.execute("INSERT INTO goal_milestones(id, goal_id, title) VALUES ('m1', ?, 'Primer 5k')", [g!.id]);
    const fp1 = await fingerprint(db);
    expect(fp1).not.toBe(fp0);
    await savePositions(db, [{ ref: "doc:x", x: 1, y: 2, pinned: true }]);
    const fp2 = await fingerprint(db);
    expect(fp2).not.toBe(fp1);
    await setSetting(db, "graph.settings", { labels: false });
    expect(await fingerprint(db)).not.toBe(fp2);
  });

  it("decides like a fast-forward", () => {
    expect(decide(false, false)).toBe("up-to-date");
    expect(decide(true, false)).toBe("export");
    expect(decide(false, true)).toBe("import");
    expect(decide(true, true)).toBe("conflict");
  });
});

// ---------- acceptance (a): two data folders and a shared folder standing in for Syncthing ----------

const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

/** One computer: a zinc.db file that an import can swap underneath the same Db object, like the Rust side. */
async function computer(name: string) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const dbPath = join(dir, "zinc.db");
  let cur = nodeDb(dbPath);
  const db: Db = { query: (s, p) => cur.query(s, p), execute: (s, p) => cur.execute(s, p), batch: (s) => cur.batch(s) };
  await migrate(db);
  open.push(() => cur.raw.close());
  const store: StateStore = {
    async exportDb(n) {
      const tmp = join(shared, `${n}.db.tmp`);
      rmSync(tmp, { force: true });
      cur.raw.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      const out = { sha256: sha(tmp), size: readFileSync(tmp).length };
      renameSync(tmp, join(shared, `${n}.db`));
      return out;
    },
    async importDb(n, sum, label) {
      const src = join(shared, `${n}.db`);
      if (sha(src) !== sum) throw new Error("incompleta");
      const ok = new DatabaseSync(src, { readOnly: true });
      const [check] = ok.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
      ok.close();
      if (check!.integrity_check !== "ok") throw new Error("corrupta");
      cur.raw.exec(`VACUUM INTO '${join(dir, `pre-restore-${label}.db`).replace(/'/g, "''")}'`);
      cur.raw.close();
      copyFileSync(src, dbPath);
      cur = nodeDb(dbPath);
    },
    read: async (n) => (existsSync(join(shared, `${n}.json`)) ? readFileSync(join(shared, `${n}.json`), "utf8") : null),
    write: async (n, c) => writeFileSync(join(shared, `${n}.json`), c),
  };
  return { db, store, dir, me: { id: name, name: `PC ${name}` } };
}
const shared = join(root, "shared");

describe("acceptance: two computers", () => {
  it("copies everything, keeps each computer's own settings, fast-forwards and resolves conflicts", async () => {
    mkdirSync(shared, { recursive: true });
    const A = await computer("A"), B = await computer("B");
    const now = "2026-12-05T10:00:00.000Z";

    // A: a goal with a milestone, a diary entry, a library file, a pinned node, a shared and a local setting.
    await A.db.execute("INSERT INTO goals(id, title, created_at, updated_at) VALUES ('g1', 'Correr', ?, ?)", [now, now]);
    await A.db.execute("INSERT INTO goal_milestones(id, goal_id, title) VALUES ('m1', 'g1', 'Primer 5k')");
    await A.db.execute("INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES ('2026-12-05', 'Hoy', ?, ?)", [now, now]);
    await A.db.execute("INSERT INTO documents(id, kind, title, sha256, stored_path, created_at, updated_at) VALUES ('f1', 'file', 'Manual.pdf', 'ab', 'ab/ab.pdf', ?, ?)", [now, now]);
    await A.db.execute("INSERT INTO audit_log(action, ref, created_at) VALUES ('goal.create', 'goal:g1', ?)", [now]);
    await savePositions(A.db, [{ ref: "goal:g1", x: 5, y: 6, pinned: true }]);
    await setSetting(A.db, "graph.settings", { labels: false });
    await setSetting(A.db, "terminal.keepAwake", false);
    await setSetting(B.db, "terminal.keepAwake", true);
    await setSetting(B.db, "ai.embedModels.ollama", "nomic");

    expect(await exportIfChanged(A.db, A.store, A.me)).toBe(true);
    expect(await exportIfChanged(A.db, A.store, A.me)).toBe(false); // nothing new
    expect(readdirSync(shared).some((f) => f.endsWith(".tmp"))).toBe(false);

    // First sync on B: B has only its own local settings, so it takes A's data without asking.
    const first = await plan(B.db, B.store, "A");
    expect(first.decision).toBe("import");
    await importPeer(B.db, B.store, first.peer!);
    expect(await B.db.query("SELECT id, title FROM goal_milestones")).toEqual([{ id: "m1", title: "Primer 5k" }]);
    expect(await B.db.query("SELECT stored_path FROM documents WHERE id = 'f1'")).toEqual([{ stored_path: "ab/ab.pdf" }]);
    expect(await B.db.query("SELECT ref, x FROM graph_positions")).toEqual([{ ref: "goal:g1", x: 5 }]);
    expect((await B.db.query("SELECT ref FROM audit_log")).length).toBe(1); // activity travels
    expect(await getSetting(B.db, "graph.settings", null)).toEqual({ labels: false });
    expect(await getSetting(B.db, "terminal.keepAwake", null)).toBe(true); // B's own
    expect(await getSetting(B.db, "ai.embedModels.ollama", null)).toBe("nomic");
    expect(await isPrincipal(B.db)).toBe(false);
    expect(await isPrincipal(A.db)).toBe(true);
    expect(readdirSync(B.dir).some((f) => f.startsWith("pre-restore-"))).toBe(true);
    expect((await plan(B.db, B.store, "A")).decision).toBe("up-to-date");

    // B changes something → exports; A has no news → fast-forward.
    await B.db.execute("UPDATE journal_entries SET content = 'Hoy, desde el portátil'");
    expect((await plan(B.db, B.store, "A")).decision).toBe("export");
    await exportIfChanged(B.db, B.store, B.me);
    const ff = await plan(A.db, A.store, "B");
    expect(ff.decision).toBe("import");
    await importPeer(A.db, A.store, ff.peer!);
    expect(await A.db.query("SELECT content FROM journal_entries")).toEqual([{ content: "Hoy, desde el portátil" }]);
    expect(await getSetting(A.db, "terminal.keepAwake", null)).toBe(false); // A's own
    expect(await isPrincipal(A.db)).toBe(true);

    // Both change → conflict; A keeps its own, then B (unchanged since) fast-forwards to it.
    await A.db.execute("UPDATE goal_milestones SET done = 1");
    await B.db.execute("UPDATE journal_entries SET content = 'Otra cosa'");
    await exportIfChanged(B.db, B.store, B.me);
    const c = await plan(A.db, A.store, "B");
    expect(c.decision).toBe("conflict");
    await keepMine(A.db, A.store, A.me, c.peer!);
    expect((await plan(A.db, A.store, "B")).decision).toBe("up-to-date");
    const back = await plan(B.db, B.store, "A");
    expect(back.decision).toBe("import");
    await importPeer(B.db, B.store, back.peer!);
    expect(await B.db.query("SELECT done FROM goal_milestones")).toEqual([{ done: 1 }]);
    expect(await B.db.query("SELECT content FROM journal_entries")).toEqual([{ content: "Hoy, desde el portátil" }]);
  });

  it("refuses a snapshot from a newer Zinc", async () => {
    const C = await computer("C");
    await expect(importPeer(C.db, C.store, { format: "zinc-state", device: "X", name: "Nuevo", gen: 1, exportedAt: "", schemaVersion: 999, sha256: "", size: 0 }))
      .rejects.toThrow(/más reciente/);
  });
});

describe("first sync of a fresh install", () => {
  it("imports without asking when this computer has no data of its own, asks when it has", async () => {
    mkdirSync(shared, { recursive: true });
    const P = await computer("P"), Q = await computer("Q"), R = await computer("R");
    await P.db.execute("INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES ('2026-12-01', 'x', '', '')");
    await exportIfChanged(P.db, P.store, P.me);
    // Q: just installed; built-in automations (off), a note that came through the vault, its own local settings.
    await ensureDefaultAutomations(Q.db);
    await createVault(Q.db, fakePlatform()).importText("Notas/Idea.md", "hola");
    await setSetting(Q.db, "terminal.keepAwake", false);
    expect((await plan(Q.db, Q.store, "P")).decision).toBe("import");
    // R: has a diary entry of its own.
    await R.db.execute("INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES ('2026-12-02', 'mío', '', '')");
    expect((await plan(R.db, R.store, "P")).decision).toBe("conflict");
  });
});

describe("overlapping operations (timer, close, button)", () => {
  const gen = async (db: Db) => (await getSetting<{ gen: number }>(db, "sync.state", { gen: 0 })).gen;
  it("two exports at once never repeat a generation", async () => {
    mkdirSync(shared, { recursive: true });
    const S = await computer("S");
    await Promise.all([exportIfChanged(S.db, S.store, S.me, true), exportIfChanged(S.db, S.store, S.me, true)]);
    expect(await gen(S.db)).toBe(2);
    expect((await readManifest(S.store, "S"))!.gen).toBe(2);
  });
  it("an export started during an import does not lose the import's bookkeeping, nor the import the export's generation", async () => {
    const T = await computer("T"), U = await computer("U");
    await T.db.execute("INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES ('2026-12-03', 't', '', '')");
    await exportIfChanged(T.db, T.store, T.me);
    const peer = (await readManifest(U.store, "T"))!;
    await Promise.all([importPeer(U.db, U.store, peer), exportIfChanged(U.db, U.store, U.me, true)]);
    const st = await getSetting<{ gen: number; imported: Record<string, number> }>(U.db, "sync.state", { gen: 0, imported: {} });
    expect(st.imported.T).toBe(peer.gen);
    expect(st.gen).toBe(1);
    expect((await readManifest(U.store, "U"))!.gen).toBe(1);
  });
  it("waiting for idle (what closing does) returns only once the import has put the local settings back", async () => {
    const V = await computer("V"), W = await computer("W");
    await V.db.execute("INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES ('2026-12-04', 'v', '', '')");
    await exportIfChanged(V.db, V.store, V.me);
    await setSetting(W.db, "terminal.keepAwake", false);
    void importPeer(W.db, W.store, (await readManifest(W.store, "V"))!);
    await whenIdle();
    expect(await getSetting(W.db, "terminal.keepAwake", null)).toBe(false);
    expect(await W.db.query("SELECT content FROM journal_entries")).toEqual([{ content: "v" }]);
  });
});

describe("principal computer", () => {
  it("only the principal computer runs automations", async () => {
    const db = await freshDb();
    await ensureDefaultAutomations(db);
    const morning = (await listAutomations(db)).find((a) => a.kind === "morning_summary")!;
    await updateAutomation(db, morning.id, { enabled: true });
    const due = new Date(Date.now() - 60_000).toISOString();
    await db.execute("UPDATE automations SET next_run_at = ? WHERE id = ?", [due, morning.id]);
    await setSetting(db, PRINCIPAL_KEY, false);
    await tick(db, fakePlatform());
    expect(await db.query("SELECT 1 FROM automation_runs")).toEqual([]);
    await setSetting(db, PRINCIPAL_KEY, true);
    await tick(db, fakePlatform());
    expect((await db.query("SELECT 1 FROM automation_runs")).length).toBe(1);
  });
});
