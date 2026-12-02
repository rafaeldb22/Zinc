// LAN sync of the vault through the bundled Syncthing (see src-tauri/src/sync.rs).
// Only the vault folder is shared, with every paired device; Internet discovery and relays are off,
// so devices find each other on the same network only (like SyncTrayzor with local discovery).
import { invoke } from "@tauri-apps/api/core";
import { homeDir, join } from "@tauri-apps/api/path";

export const FOLDER_ID = "zinc-vault";
/**
 * Optional: Claude Code and Codex conversations, so a chat started on one computer can be resumed on the
 * other. Only the conversation folders: credentials (`.credentials.json`, `auth.json`), settings and Codex's
 * SQLite index stay on each machine (a live SQLite file must never be synced).
 */
export const CHAT_FOLDERS = [
  { id: "zinc-claude-chats", label: "Chats de Claude Code", rel: [".claude", "projects"] },
  { id: "zinc-codex-chats", label: "Chats de Codex", rel: [".codex", "sessions"] },
] as const;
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
  // Chat folders, when enabled, follow the same device list.
  for (const f of CHAT_FOLDERS) if (folders.some((x) => x.id === f.id)) await putFolder(f.id, f.label, await join(await homeDir(), ...f.rel), shareWith);
  return myID;
}

function putFolder(id: string, label: string, path: string, devices: { deviceID: string }[]) {
  return api("PUT", `/rest/config/folders/${id}`, {
    id, label, path, type: "sendreceive", fsWatcherEnabled: true, rescanIntervalS: 3600, devices,
    versioning: { type: "trashcan", params: { cleanoutDays: "14" } }, // deleted/overwritten files are kept 14 days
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

export async function chatSyncEnabled(): Promise<boolean> {
  const folders = await api<{ id: string }[]>("GET", "/rest/config/folders");
  return CHAT_FOLDERS.every((f) => folders.some((x) => x.id === f.id));
}

/** Turns chat sync on or off. Off only stops syncing: the conversations on each computer are kept. */
export async function setChatSync(vaultDir: string, on: boolean) {
  if (on) {
    const { myID } = await api<{ myID: string }>("GET", "/rest/system/status");
    for (const f of CHAT_FOLDERS) await putFolder(f.id, f.label, await join(await homeDir(), ...f.rel), [{ deviceID: myID }]);
    await configureSync(vaultDir); // adds the paired devices
  } else {
    for (const f of CHAT_FOLDERS) await api("DELETE", `/rest/config/folders/${f.id}`).catch(() => {});
  }
}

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
