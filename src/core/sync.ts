// LAN sync of the vault through the bundled Syncthing (see src-tauri/src/sync.rs).
// Only the vault folder is shared, with every paired device; Internet discovery and relays are off,
// so devices find each other on the same network only (like SyncTrayzor with local discovery).
import { invoke } from "@tauri-apps/api/core";
import { homeDir, join } from "@tauri-apps/api/path";
import type { Db } from "./db/types";
import type { Ledger, LedgerRun } from "../automations/engine";
import { exportIfChanged, importPeer, keepMine, markSynced, plan, tauriStateStore, type Manifest, type StateStore } from "./stateSync";

export const FOLDER_ID = "zinc-vault";
export const FILES_FOLDER = "zinc-files";
export const STATE_FOLDER = "zinc-state";
/**
 * Optional: Claude Code and Codex conversations, so a chat started on one computer can be resumed on the
 * other. Only the conversation folders: credentials (`.credentials.json`, `auth.json`), settings and Codex's
 * SQLite index stay on each machine (a live SQLite file must never be synced).
 */
export const CHAT_FOLDERS = [
  { id: "zinc-claude-chats", label: "Chats de Claude Code", rel: [".claude", "projects"] },
  { id: "zinc-codex-chats", label: "Chats de Codex", rel: [".codex", "sessions"] },
] as const;
/**
 * Optional: the development setup, so a second computer can build and release Zinc without hand-copying. The Tauri
 * signing key (`.tauri`, never in git: losing it stops every installed copy from updating) and the user's Claude
 * skills, agents and commands. Only between paired devices, over Syncthing's encrypted LAN link. Code goes by git;
 * toolchains (Rust, Node) and logins stay per machine.
 */
export const DEV_FOLDERS = [
  { id: "zinc-dev-claves", label: "Claves de firma (Tauri)", rel: [".tauri"] },
  { id: "zinc-dev-skills", label: "Skills de Claude", rel: [".claude", "skills"] },
  { id: "zinc-dev-agents", label: "Agentes de Claude", rel: [".claude", "agents"] },
  { id: "zinc-dev-commands", label: "Comandos de Claude", rel: [".claude", "commands"] },
] as const;
type Group = readonly { id: string; label: string; rel: readonly string[] }[];
const api = <T,>(method: string, path: string, body?: unknown) => invoke<T>("sync_api", { method, path, body: body ?? null });

export interface Device { id: string; name: string; connected: boolean; address: string | null }
export interface SyncStatus { myId: string; devices: Device[]; pending: { id: string; name: string; address: string }[]; state: string; needFiles: number }

/** Syncthing device IDs: 8 groups of 7 base32 characters. */
export const isDeviceId = (s: string) => /^[A-Z2-7]{7}(-[A-Z2-7]{7}){7}$/.test(s.trim().toUpperCase());

async function waitReady(timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try { await api("GET", "/rest/system/ping"); return; } catch (e) {
      if (Date.now() > end) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/** Idempotent: LAN-only options and the vault folder shared with all configured devices. */
export async function configureSync(vaultDir: string) {
  await waitReady();
  const { myID } = await api<{ myID: string }>("GET", "/rest/system/status");
  await api("PATCH", "/rest/config/options", {
    globalAnnounceEnabled: false, relaysEnabled: false, natEnabled: false, localAnnounceEnabled: true,
    urAccepted: -1, crashReportingEnabled: false, autoUpgradeIntervalH: 0, startBrowser: false,
  });
  const devices = await api<{ deviceID: string }[]>("GET", "/rest/config/devices");
  const folders = await api<{ id: string }[]>("GET", "/rest/config/folders");
  // Syncthing creates a "Default Folder" (~/Sync) on first run; Zinc only shares the vault.
  if (folders.some((f) => f.id === "default")) await api("DELETE", "/rest/config/folders/default");
  const shareWith = [...new Set([myID, ...devices.map((d) => d.deviceID)])].map((deviceID) => ({ deviceID }));
  await putFolder(FOLDER_ID, "Zinc", vaultDir, shareWith);
  // The rest of «todo Zinc»: the library (content-addressed, so never in conflict) and the database snapshots.
  const dirs = await invoke<{ state: string; files: string }>("state_dirs");
  await putFolder(FILES_FOLDER, "Zinc · biblioteca", dirs.files, shareWith);
  await putFolder(STATE_FOLDER, "Zinc · datos", dirs.state, shareWith, false); // pre-restore copies already keep the replaced DB
  // Chat folders, when enabled, follow the same device list.
  for (const f of [...CHAT_FOLDERS, ...DEV_FOLDERS]) if (folders.some((x) => x.id === f.id)) await putFolder(f.id, f.label, await join(await homeDir(), ...f.rel), shareWith);
  return myID;
}

/** At start-up: the full setup only once this computer is paired (otherwise Settings and addDevice do it). */
export async function configureIfPaired(vaultDir: string) {
  await waitReady();
  const { myID } = await api<{ myID: string }>("GET", "/rest/system/status");
  const devices = await api<{ deviceID: string }[]>("GET", "/rest/config/devices");
  if (devices.some((d) => d.deviceID !== myID)) await configureSync(vaultDir);
}

function putFolder(id: string, label: string, path: string, devices: { deviceID: string }[], keepVersions = true) {
  return api("PUT", `/rest/config/folders/${id}`, {
    id, label, path, type: "sendreceive", fsWatcherEnabled: true, rescanIntervalS: 3600, devices,
    versioning: keepVersions ? { type: "trashcan", params: { cleanoutDays: "14" } } : { type: "" }, // deleted/overwritten files are kept 14 days
  });
}

/**
 * Each device writes the folder where its AI terminal works into a hidden file of the vault (synced, never
 * indexed as a note). Claude groups chats by folder path, so a chat only continues on a device with the same path.
 */
const FOLDERS_FILE = ".zinc/carpetas-de-trabajo.md";
export interface WorkFolder { id: string; name: string; folder: string }

/** Pure: devices whose working folder differs from `mine` (paths compared case-insensitively, as on Windows). */
export function folderMismatches(all: Record<string, { name: string; folder: string }>, myId: string, mine: string): WorkFolder[] {
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  return Object.entries(all).filter(([id, d]) => id !== myId && norm(d.folder) !== norm(mine)).map(([id, d]) => ({ id, ...d }));
}

/** Records this device's folder and returns the other devices that have reported one (and which of them differ). */
export async function shareWorkFolder(folder: string): Promise<{ others: number; mismatches: WorkFolder[] }> {
  const { myID } = await api<{ myID: string }>("GET", "/rest/system/status");
  const devices = await api<{ deviceID: string; name: string }[]>("GET", "/rest/config/devices");
  let all: Record<string, { name: string; folder: string }> = {};
  try { all = JSON.parse(await invoke<string>("vault_read", { rel: FOLDERS_FILE })) as typeof all; } catch { /* first device to write it */ }
  const name = devices.find((d) => d.deviceID === myID)?.name || "Este equipo";
  if (all[myID]?.folder !== folder || all[myID]?.name !== name) {
    all[myID] = { name, folder };
    await invoke("vault_write", { rel: FOLDERS_FILE, content: JSON.stringify(all, null, 2) });
  }
  return { others: Object.keys(all).filter((id) => id !== myID).length, mismatches: folderMismatches(all, myID, folder) };
}

export async function groupSyncEnabled(group: Group = CHAT_FOLDERS): Promise<boolean> {
  const folders = await api<{ id: string }[]>("GET", "/rest/config/folders");
  return group.every((f) => folders.some((x) => x.id === f.id));
}
export const chatSyncEnabled = () => groupSyncEnabled(CHAT_FOLDERS);

/** Turns a folder group on or off. Off only stops syncing: the files on each computer are kept. */
export async function setGroupSync(vaultDir: string, on: boolean, group: Group = CHAT_FOLDERS) {
  if (on) {
    const { myID } = await api<{ myID: string }>("GET", "/rest/system/status");
    for (const f of group) await putFolder(f.id, f.label, await join(await homeDir(), ...f.rel), [{ deviceID: myID }]);
    await configureSync(vaultDir); // adds the paired devices
  } else {
    for (const f of group) await api("DELETE", `/rest/config/folders/${f.id}`).catch(() => {});
  }
}
export const setChatSync = (vaultDir: string, on: boolean) => setGroupSync(vaultDir, on, CHAT_FOLDERS);

export async function syncStatus(): Promise<SyncStatus> {
  const { myID } = await api<{ myID: string }>("GET", "/rest/system/status");
  const [devices, conns, pending, db] = await Promise.all([
    api<{ deviceID: string; name: string }[]>("GET", "/rest/config/devices"),
    api<{ connections: Record<string, { connected: boolean; address: string }> }>("GET", "/rest/system/connections"),
    api<Record<string, { name: string; address: string }>>("GET", "/rest/cluster/pending/devices"),
    api<{ state: string; needFiles: number }>("GET", `/rest/db/status?folder=${FOLDER_ID}`).catch(() => ({ state: "unknown", needFiles: 0 })),
  ]);
  return {
    myId: myID,
    devices: devices.filter((d) => d.deviceID !== myID).map((d) => ({
      id: d.deviceID, name: d.name || d.deviceID.slice(0, 7), connected: !!conns.connections[d.deviceID]?.connected,
      address: conns.connections[d.deviceID]?.address || null,
    })),
    pending: Object.entries(pending ?? {}).map(([id, p]) => ({ id, name: p.name, address: p.address })),
    state: db.state, needFiles: db.needFiles,
  };
}

export async function addDevice(vaultDir: string, id: string, name: string) {
  const deviceID = id.trim().toUpperCase();
  if (!isDeviceId(deviceID)) throw new Error("El ID del dispositivo no es válido (8 grupos de 7 caracteres)");
  await api("PUT", `/rest/config/devices/${deviceID}`, { deviceID, name: name.trim(), addresses: ["dynamic"], autoAcceptFolders: false }); // only the vault, shared explicitly below
  await configureSync(vaultDir);
}

export async function removeDevice(vaultDir: string, id: string) {
  await api("DELETE", `/rest/config/devices/${id}`);
  await configureSync(vaultDir);
}

// ---------- «Sincronizar ahora»: the database and the library (see core/stateSync.ts) ----------

/** Asks Syncthing to look for changes now instead of waiting for its watcher. */
export async function scanFolders(folders: string[]) {
  for (const f of folders) await api("POST", `/rest/db/scan?folder=${f}`).catch(() => {}); // a folder not configured yet is skipped
}

/**
 * Waits until Syncthing has nothing left to receive in `folders`. Importing with the vault half-arrived
 * would make the boot scan drop rows whose .md has not come yet (and their milestones, tags, positions).
 */
export async function waitIdle(folders: string[], timeoutMs = 60_000, onProgress?: (need: number) => void, pollMs = 1000) {
  const end = Date.now() + timeoutMs;
  let idleReads = 0;
  for (;;) {
    const st = await Promise.all(folders.map((f) => api<{ state: string; needFiles: number }>("GET", `/rest/db/status?folder=${f}`)));
    const need = st.reduce((n, s) => n + s.needFiles, 0);
    // Two idle reads in a row: a scan requested just before may not have started yet on the first one.
    if (need === 0 && st.every((s) => s.state === "idle")) { if (++idleReads >= 2) return; } else { idleReads = 0; onProgress?.(need); }
    if (Date.now() > end) throw new Error(need ? `Aún faltan ${need} archivos por llegar del otro equipo. Vuelve a intentarlo en un momento.` : "Syncthing sigue ocupado. Vuelve a intentarlo en un momento.");
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

async function me(): Promise<{ id: string; name: string; peers: { id: string; name: string }[] }> {
  const { myID } = await api<{ myID: string }>("GET", "/rest/system/status");
  const devices = await api<{ deviceID: string; name: string }[]>("GET", "/rest/config/devices");
  return {
    id: myID, name: devices.find((d) => d.deviceID === myID)?.name || "Este equipo",
    peers: devices.filter((d) => d.deviceID !== myID).map((d) => ({ id: d.deviceID, name: d.name || d.deviceID.slice(0, 7) })),
  };
}

export type SyncResult =
  | { kind: "no-peer" } | { kind: "up-to-date" } | { kind: "exported" } | { kind: "imported"; from: string }
  | { kind: "conflict"; peer: Manifest };

/** The button. «imported» means the caller must reload the app; «conflict» asks the user (then resolveConflict). */
export async function syncNow(db: Db, onProgress?: (need: number) => void, store: StateStore = tauriStateStore): Promise<SyncResult> {
  const self = await me();
  if (!self.peers.length) return { kind: "no-peer" };
  await scanFolders([FOLDER_ID, FILES_FOLDER, STATE_FOLDER]);
  await waitIdle([FOLDER_ID, FILES_FOLDER, STATE_FOLDER], 60_000, onProgress);
  const plans = await Promise.all(self.peers.map((p) => plan(db, store, p.id)));
  const conflict = plans.find((p) => p.decision === "conflict");
  if (conflict) return { kind: "conflict", peer: conflict.peer! };
  const take = plans.find((p) => p.decision === "import");
  if (take) { await importPeer(db, store, take.peer!); return { kind: "imported", from: take.peer!.name }; }
  const sent = await exportIfChanged(db, store, self);
  if (sent) await scanFolders([STATE_FOLDER]);
  await markSynced(db);
  return { kind: sent ? "exported" : "up-to-date" };
}

/** «Este equipo» keeps its data (and publishes it); «el otro» replaces it (the caller reloads). */
export async function resolveConflict(db: Db, peer: Manifest, keep: "mine" | "theirs", store: StateStore = tauriStateStore) {
  if (keep === "theirs") return importPeer(db, store, peer);
  await keepMine(db, store, await me(), peer);
  await scanFolders([STATE_FOLDER]);
}

/** Every 15 min and on close: publish this computer's data if it changed. Never imports. Quiet when unpaired. */
export async function autoExport(db: Db, store: StateStore = tauriStateStore): Promise<boolean> {
  const self = await me();
  if (!self.peers.length) return false;
  const sent = await exportIfChanged(db, store, self);
  if (sent) await scanFolders([STATE_FOLDER]);
  return sent;
}

/** Shared automation runs, one `runs-<device>.json` per computer in the state folder: each writes its own, reads the others'. */
const readRuns = async (id: string): Promise<LedgerRun[]> => { try { return JSON.parse((await tauriStateStore.read(`runs-${id}`)) ?? "[]"); } catch { return []; } };
export const ledger: Ledger = {
  async publish(run) {
    const self = await me();
    if (!self.peers.length) return;
    const fresh = (await readRuns(self.id)).filter((r) => Date.now() - Date.parse(r.finished_at) < 3 * 86400_000 && !(r.kind === run.kind && r.scheduled_for === run.scheduled_for));
    await tauriStateStore.write(`runs-${self.id}`, JSON.stringify([...fresh, { ...run, by: self.name }]));
    await scanFolders([STATE_FOLDER]);
  },
  async peerRuns() { return (await Promise.all((await me()).peers.map((p) => readRuns(p.id)))).flat(); },
};
