import { describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { fakePlatform } from "./fakePlatform";
import { ensureDefaultAutomations, listAutomations, tick, updateAutomation, GRACE_MS, type Ledger, type LedgerRun } from "../src/automations/engine";
import { PRINCIPAL_KEY } from "../src/core/stateSync";
import { setSetting } from "../src/core/services/settings";

const SLOT = new Date(2026, 11, 7, 8, 0);
async function setup(principal: boolean, peer: LedgerRun[] = []) {
  const db = await freshDb();
  await ensureDefaultAutomations(db);
  const m = (await listAutomations(db)).find((a) => a.kind === "morning_summary")!;
  await updateAutomation(db, m.id, { enabled: true });
  await db.execute("UPDATE automations SET next_run_at = ? WHERE id = ?", [SLOT.toISOString(), m.id]);
  await setSetting(db, PRINCIPAL_KEY, principal);
  const published: Omit<LedgerRun, "by">[] = [];
  const ledger: Ledger = { publish: async (r) => void published.push(r), peerRuns: async () => peer };
  const runs = () => db.query<{ status: string; output: string }>("SELECT status, output FROM automation_runs WHERE automation_id = ?", [m.id]);
  return { db, ledger, published, runs };
}
const at = (min: number) => new Date(SLOT.getTime() + min * 60_000);

describe("automatizaciones entre dos equipos", () => {
  it("el principal ejecuta a su hora y lo publica", async () => {
    const t = await setup(true);
    await tick(t.db, fakePlatform(), at(0), false, t.ledger);
    expect((await t.runs()).map((r) => r.status)).toEqual(["ok"]);
    expect(t.published.map((r) => r.scheduled_for)).toEqual([SLOT.toISOString()]);
  });
  it("el otro espera 10 min y después lo ejecuta él", async () => {
    const t = await setup(false);
    await tick(t.db, fakePlatform(), at(5), false, t.ledger);
    expect(await t.runs()).toEqual([]);
    await tick(t.db, fakePlatform(), new Date(SLOT.getTime() + GRACE_MS), false, t.ledger);
    expect((await t.runs()).map((r) => r.status)).toEqual(["ok"]);
    expect(t.published.length).toBe(1);
  });
  it("si el principal ya lo hizo, el otro muestra su resultado y su aviso sin repetirlo", async () => {
    const t = await setup(false, [{ kind: "morning_summary", scheduled_for: SLOT.toISOString(), finished_at: at(1).toISOString(), by: "Torre", output: "Buenos días", notify: { title: "Resumen matutino" } }]);
    await tick(t.db, fakePlatform(), at(2), false, t.ledger);
    const runs = await t.runs();
    expect(runs.map((r) => r.status)).toEqual(["ok"]);
    expect(runs[0]!.output).toContain("Ejecutada en «Torre»");
    expect(t.published).toEqual([]);
    expect((await t.db.query("SELECT 1 FROM notifications WHERE title = 'Resumen matutino'")).length).toBe(1);
    await tick(t.db, fakePlatform(), at(40), false, t.ledger); // ya avanzó a mañana: no se repite
    expect((await t.runs()).length).toBe(1);
  });
});
