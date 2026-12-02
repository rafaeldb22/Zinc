// LAN sync of the vault through the bundled Syncthing (see src-tauri/src/sync.rs).
// Only the vault folder is shared, with every paired device; Internet discovery and relays are off,
// so devices find each other on the same network only (like SyncTrayzor with local discovery).
import { invoke } from "@tauri-apps/api/core";

export const FOLDER_ID = "zinc-vault";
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
  await api("PUT", `/rest/config/folders/${FOLDER_ID}`, {
    id: FOLDER_ID, label: "Zinc", path: vaultDir, type: "sendreceive", fsWatcherEnabled: true, rescanIntervalS: 3600,
    devices: [...new Set([myID, ...devices.map((d) => d.deviceID)])].map((deviceID) => ({ deviceID })),
    versioning: { type: "trashcan", params: { cleanoutDays: "14" } }, // deleted/overwritten files are kept 14 days
  });
  return myID;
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
