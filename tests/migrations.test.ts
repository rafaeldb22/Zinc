import { describe, expect, it } from "vitest";
import { nodeDb } from "./nodeDb";
import { migrate, SCHEMA_VERSION } from "../src/core/db/migrations";

describe("migrations", () => {
  it("applies all migrations once and is idempotent", async () => {
    const db = nodeDb();
    expect(await migrate(db)).toEqual({ from: 0, to: SCHEMA_VERSION });
    expect(await migrate(db)).toEqual({ from: SCHEMA_VERSION, to: SCHEMA_VERSION });
    const tables = await db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'");
    expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(["documents", "tasks", "relations", "ai_usage", "search_index"]));
  });
  it("refuses a database from the future", async () => {
    const db = nodeDb();
    await db.execute(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    await expect(migrate(db)).rejects.toThrow(/más reciente/);
  });
  it("rolls back a failing batch", async () => {
    const db = nodeDb();
    await migrate(db);
    await expect(db.batch([
      { sql: "INSERT INTO settings VALUES ('a','1','now')" },
      { sql: "INSERT INTO settings VALUES ('a','2','now')" },
    ])).rejects.toThrow();
    expect(await db.query("SELECT * FROM settings")).toHaveLength(0);
  });
});

describe("migration v2", () => {
  it("marks pre-existing assistant replies as restricted (fail closed)", async () => {
    const { MIGRATIONS } = await import("../src/core/db/migrations");
    const db = nodeDb();
    await db.batch([{ sql: MIGRATIONS[0]! }, { sql: "PRAGMA user_version = 1" }]);
    await db.execute("INSERT INTO conversations(id, title, created_at, updated_at) VALUES ('c','c','x','x')");
    await db.execute("INSERT INTO messages(id, conversation_id, role, content, created_at) VALUES ('a','c','assistant','r','x'), ('u','c','user','q','x')");
    await migrate(db);
    const rows = await db.query<{ id: string; restricted: number }>("SELECT id, restricted FROM messages ORDER BY id");
    expect(rows).toEqual([{ id: "a", restricted: 1 }, { id: "u", restricted: 0 }]);
  });
});
