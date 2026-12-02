// Composition root: the one place that wires the production database and native platform.
import type { Db } from "./core/db/types";
import type { Platform } from "./core/platform";
import { tauriDb } from "./core/db/tauri";
import { tauriPlatform } from "./core/platform";
import { migrate } from "./core/db/migrations";
import { ensureDefaultAutomations, startScheduler } from "./automations/engine";
import { getSetting } from "./core/services/settings";
import { createVault, ensureAgentFiles } from "./core/vault";
import { listen } from "@tauri-apps/api/event";

export const app: { db: Db; platform: Platform } = { db: tauriDb, platform: tauriPlatform };

let stopScheduler: (() => void) | null = null;
let stopWatch: (() => void) | null = null;

export async function boot(): Promise<{ firstRun: boolean }> {
  await migrate(app.db);
  await ensureDefaultAutomations(app.db);
  await app.platform.setResident(await getSetting(app.db, "automations.resident", false)).catch(() => {});
  stopScheduler?.();
  stopScheduler = startScheduler(app.db, app.platform);
  const vault = createVault(app.db, app.platform);
  await ensureAgentFiles(app.platform);
  await vault.fullSync();
  // Batch watcher bursts (Claude Code or Syncthing often touch several files at once).
  stopWatch?.();
  let pending = new Set<string>(), timer: ReturnType<typeof setTimeout> | undefined;
  stopWatch = await listen<string[]>("vault-changed", (e) => {
    e.payload.forEach((p) => pending.add(p));
    clearTimeout(timer);
    timer = setTimeout(() => { const batch = [...pending]; pending = new Set(); void vault.syncPaths(batch); }, 300);
  });
  const done = await getSetting(app.db, "onboarding.done", false);
  return { firstRun: !done };
}
