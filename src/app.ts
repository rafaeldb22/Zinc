// Composition root: the one place that wires the production database and native platform.
import type { Db } from "./core/db/types";
import type { Platform } from "./core/platform";
import { tauriDb } from "./core/db/tauri";
import { tauriPlatform } from "./core/platform";
import { migrate } from "./core/db/migrations";
import { ensureDefaultAutomations, startScheduler } from "./automations/engine";
import { getSetting } from "./core/services/settings";

export const app: { db: Db; platform: Platform } = { db: tauriDb, platform: tauriPlatform };

let stopScheduler: (() => void) | null = null;

export async function boot(): Promise<{ firstRun: boolean }> {
  await migrate(app.db);
  await ensureDefaultAutomations(app.db);
  await app.platform.setResident(await getSetting(app.db, "automations.resident", false)).catch(() => {});
  stopScheduler?.();
  stopScheduler = startScheduler(app.db, app.platform);
  const done = await getSetting(app.db, "onboarding.done", false);
  return { firstRun: !done };
}
