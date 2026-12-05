import { describe, expect, it, vi } from "vitest";

const status: Record<string, { state: string; needFiles: number }[]> = {};
let devices: { deviceID: string }[] = [];
const calls: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (_cmd: string, a: { method: string; path: string }) => {
    calls.push(`${a.method} ${a.path}`);
    if (a.path === "/rest/system/status") return { myID: "ME" };
    if (a.path === "/rest/config/devices") return devices;
    if (!a.path.startsWith("/rest/db/status")) return {};
    const folder = new URL(`http://x${a.path}`).searchParams.get("folder")!;
    const q = status[folder]!;
    return q.length > 1 ? q.shift() : q[0];
  },
}));
const { configureIfPaired, folderMismatches, waitIdle } = await import("../src/core/sync");

describe("work folders between devices", () => {
  const all = {
    A: { name: "PC", folder: String.raw`C:\Users\rafae\Documents\Zinc\vault` },
    B: { name: "Portátil", folder: String.raw`c:\users\rafae\documents\zinc\vault\ `.trim() },
    C: { name: "Otro", folder: String.raw`D:\Zinc` },
  };
  it("ignores this device, case and trailing slashes; reports real differences", () => {
    expect(folderMismatches(all, "A", all.A.folder).map((m) => m.name)).toEqual(["Otro"]);
    expect(folderMismatches({ A: all.A, B: all.B }, "A", all.A.folder)).toEqual([]);
  });
});

describe("waiting for Syncthing before an import", () => {
  it("returns once every folder is idle with nothing to receive, reporting progress", async () => {
    status["zinc-vault"] = [{ state: "syncing", needFiles: 3 }, { state: "syncing", needFiles: 1 }, { state: "idle", needFiles: 0 }];
    status["zinc-files"] = [{ state: "idle", needFiles: 0 }];
    const seen: number[] = [];
    await waitIdle(["zinc-vault", "zinc-files"], 1000, (n) => seen.push(n), 1);
    expect(seen).toEqual([3, 1]);
  });
  it("gives up with the number of files still missing", async () => {
    status["zinc-vault"] = [{ state: "idle", needFiles: 2 }];
    await expect(waitIdle(["zinc-vault"], 5, undefined, 1)).rejects.toThrow(/faltan 2 archivos/);
  });
});

describe("start-up setup", () => {
  it("touches nothing in Syncthing while this computer is not paired", async () => {
    devices = [{ deviceID: "ME" }];
    calls.length = 0;
    await configureIfPaired("C:/vault");
    expect(calls.filter((c) => !c.startsWith("GET"))).toEqual([]);
  });
});
