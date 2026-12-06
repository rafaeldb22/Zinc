// Test-only in-memory Platform. Files are "imported" from a map of path → content.
import { createHash } from "node:crypto";
import type { Platform } from "../src/core/platform";

export function fakePlatform(files: Record<string, string> = {}): Platform & { stored: Map<string, string>; written: Map<string, string>; vault: Map<string, string> } {
  const stored = new Map<string, string>();
  const written = new Map<string, string>();
  const vault = new Map<string, string>();
  const no = () => Promise.reject(new Error("no disponible en pruebas"));
  return {
    stored, written, vault,
    vaultDir: async () => "/vault",
    vaultList: async () => [...vault.keys()].map((rel) => ({ rel, mtime: 1, size: vault.get(rel)!.length })),
    vaultRead: async (rel) => { const c = vault.get(rel); if (c === undefined) throw new Error("no existe"); return c; },
    vaultWrite: async (rel, c) => { vault.set(rel, c); },
    vaultDelete: async (rel) => { vault.delete(rel); },
    assetImport: no, assetWrite: async (name) => name, assetRead: no,
    pickFiles: async () => [], pickFolder: async () => null, pickSave: async () => null, revokeFolder: async () => {},
    setResident: async () => {}, setKeepAwake: async () => {}, openPowerOptions: async () => {}, voiceStatus: async () => ({ binary: false, models: [] }), voiceInstall: async () => {}, voiceTranscribe: async () => "", piperStatus: async () => ({ installed: false, voice: "" }), piperInstall: async () => {}, ollamaStatus: async () => ({ installed: true, running: true }), ollamaStart: async () => {}, setMicIndicator: async () => {}, piperSpeak: async () => "", backupList: async () => [], backupDelete: no,
    async importFile(src) {
      const content = files[src];
      if (content === undefined) throw new Error(`no existe: ${src}`);
      const sha256 = createHash("sha256").update(content).digest("hex");
      const name = src.split(/[\\/]/).pop()!;
      const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
      const rel = `${sha256.slice(0, 2)}/${sha256}.${ext}`;
      stored.set(rel, content);
      return { sha256, size: content.length, stored: rel, name, ext, mtime: 0 };
    },
    readText: async (s) => { const c = stored.get(s); if (c === undefined) throw new Error("no existe"); return c; },
    readBase64: async (s) => Buffer.from(stored.get(s) ?? "").toString("base64"),
    absPath: async (s) => `/store/${s}`,
    deleteStored: async (s) => { stored.delete(s); },
    scanDir: async (root) => Object.keys(files).filter((p) => p.startsWith(root + "/")).map((abs) => ({ abs, rel: abs.slice(root.length + 1), size: files[abs]!.length, mtime: 1 })),
    readExternalText: async (root, rel) => {
      if (rel.split("/").includes("..")) throw new Error("ruta no permitida");
      const c = files[`${root}/${rel}`];
      if (c === undefined) throw new Error("no existe");
      return c;
    },
    resolveExternal: async (root, rel) => { if (rel.split("/").includes("..")) throw new Error("ruta no permitida"); return `${root}/${rel}`; },
    readPickedText: async (p) => { const c = files[p]; if (c === undefined) throw new Error("no existe"); return c; },
    writeText: async (p, c) => { written.set(p, c); },
    fetchUrl: no, secretSet: no, secretHas: async () => false, secretDelete: no,
    aiRequest: no, aiStream: no, dataInfo: no, setDataDir: no, backupCreate: no, backupVerify: no, backupRestore: no,
  };
}
