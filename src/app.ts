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
import { invoke } from "@tauri-apps/api/core";
import { autoExport, configureIfPaired, ledger } from "./core/sync";
import { isImporting, whenIdle } from "./core/stateSync";

export const app: { db: Db; platform: Platform } = { db: tauriDb, platform: tauriPlatform };

let stopScheduler: (() => void) | null = null;
let stopWatch: (() => void) | null = null;
let stopDeviceSync: (() => void) | null = null;

/** Publishes this computer's data for the user's other computer: every 15 min and when Zinc closes. Never imports. */
async function startDeviceSync() {
  stopDeviceSync?.();
  // While an import is running, closing waits for it (local settings must be put back) and exports nothing.
  const quietly = () => Promise.race([isImporting() ? whenIdle() : autoExport(app.db), new Promise((r) => setTimeout(r, 6000))])
    .catch((e) => console.error("No se pudo enviar al otro equipo", e));
  const unlisten = await listen<boolean>("zinc-closing", async (e) => {
    await quietly();
    if (e.payload) await invoke("quit_app");
  });
  // Once paired, the folders (vault, library, data) are kept set up from here too, not only from Settings.
  void app.platform.vaultDir().then(configureIfPaired).catch(() => {}); // Syncthing missing: nothing to do
  const t = setInterval(() => void quietly(), 15 * 60_000);
  stopDeviceSync = () => { unlisten(); clearInterval(t); };
}

export async function boot(): Promise<{ firstRun: boolean }> {
  await startDeviceSync(); // first, so closing always works even if the rest of the boot fails
  await migrate(app.db);
  await ensureDefaultAutomations(app.db);
  await app.platform.setResident(await getSetting(app.db, "automations.resident", false)).catch(() => {});
  await app.platform.setKeepAwake(await getSetting(app.db, "terminal.keepAwake", true)).catch(() => {});
  stopScheduler?.();
  stopScheduler = startScheduler(app.db, app.platform, ledger);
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
