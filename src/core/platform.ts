// Native services exposed by the Rust backend. Kept behind one module so views and services don't
// call `invoke` with ad-hoc strings, and so tests can substitute a fake.
import { invoke, Channel } from "@tauri-apps/api/core";

export interface ImportedFile { sha256: string; size: number; stored: string; name: string; ext: string; mtime: number }
export interface DirEntry { rel: string; abs: string; size: number; mtime: number }
export interface BackupInfo { path: string; sha256: string; size: number; filesCopied: number }
export interface VaultFile { rel: string; mtime: number; size: number }
export interface AiHttpRequest { provider: string; method: "GET" | "POST"; path: string; body?: unknown; base_url?: string }

export interface Platform {
  /** Native dialogs run by the backend; picked paths are the only ones file commands accept. */
  pickFiles(multiple: boolean, extensions?: string[]): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  pickSave(defaultName: string, extension: string): Promise<string | null>;
  revokeFolder(path: string): Promise<void>;
  setResident(on: boolean): Promise<void>;
  /** Keep Windows awake while an AI terminal is working; `openPowerOptions` lets the user set the lid action. */
  setKeepAwake(on: boolean): Promise<void>;
  openPowerOptions(): Promise<void>;
  /** Dictation with whisper.cpp: what is downloaded, the download (confirmed by the user) and the transcription of a WAV (base64). */
  voiceStatus(): Promise<{ binary: boolean; models: string[] }>;
  voiceInstall(model: string): Promise<void>;
  voiceTranscribe(wavB64: string, model: string): Promise<string>;
  /** Local neural voice (Piper). `piperSpeak` returns a WAV as base64. */
  piperStatus(): Promise<{ installed: boolean; voice: string }>;
  piperInstall(): Promise<void>;
  ollamaStatus(port?: number): Promise<{ installed: boolean; running: boolean }>;
  ollamaStart(port?: number): Promise<void>;
  setMicIndicator(on: boolean): Promise<void>;
  piperSpeak(text: string, speed: number): Promise<string>;
  backupList(dir: string | null): Promise<DirEntry[]>;
  backupDelete(path: string): Promise<void>;
  importFile(src: string): Promise<ImportedFile>;
  readText(stored: string): Promise<string>;
  readBase64(stored: string): Promise<string>;
  absPath(stored: string): Promise<string>;
  deleteStored(stored: string): Promise<void>;
  scanDir(root: string, recursive: boolean): Promise<DirEntry[]>;
  readExternalText(root: string, rel: string): Promise<string>;
  resolveExternal(root: string, rel: string): Promise<string>;
  /** Reads a text file the user picked or dropped (access granted by the backend). */
  readPickedText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  fetchUrl(url: string): Promise<{ status: number; contentType: string; body: string; finalUrl: string }>;
  secretSet(name: string, value: string): Promise<void>;
  secretHas(name: string): Promise<boolean>;
  secretDelete(name: string): Promise<void>;
  aiRequest(req: AiHttpRequest): Promise<{ status: number; body: string }>;
  aiStream(req: AiHttpRequest, onChunk: (s: string) => void): Promise<number>;
  dataInfo(): Promise<{ dataDir: string; configured: boolean }>;
  setDataDir(dir: string | null): Promise<void>;
  backupCreate(destDir: string | null, label: string): Promise<BackupInfo>;
  backupVerify(path: string): Promise<{ ok: boolean; result: string; schemaVersion: number; sha256: string }>;
  backupRestore(path: string, label: string): Promise<void>;
  /** The Markdown vault (paths are relative, forward slashes, `.md` only). */
  vaultDir(): Promise<string>;
  vaultList(): Promise<VaultFile[]>;
  vaultRead(rel: string): Promise<string>;
  vaultWrite(rel: string, content: string): Promise<void>;
  vaultDelete(rel: string): Promise<void>;
  /** Images in the vault's `Adjuntos/` folder, addressed by bare file name; import/write return the final name. */
  assetImport(src: string): Promise<string>;
  assetWrite(name: string, base64: string): Promise<string>;
  assetRead(name: string): Promise<string>;
}

export const tauriPlatform: Platform = {
  pickFiles: (multiple, extensions = []) => invoke("pick_files", { multiple, extensions }),
  pickFolder: () => invoke("pick_folder"),
  pickSave: (defaultName, extension) => invoke("pick_save", { defaultName, extension }),
  revokeFolder: (path) => invoke("revoke_folder", { path }),
  setResident: (on) => invoke("set_resident", { on }),
  setKeepAwake: (on) => invoke("set_keep_awake", { on }),
  openPowerOptions: () => invoke("open_power_options"),
  voiceStatus: () => invoke("voice_status"),
  voiceInstall: (modelName) => invoke("voice_install", { modelName }),
  voiceTranscribe: (wavB64, modelName) => invoke("voice_transcribe", { wavB64, modelName }),
  piperStatus: () => invoke("voice_piper_status"),
  piperInstall: () => invoke("voice_piper_install"),
  ollamaStatus: (port) => invoke("ollama_status", { port }),
  ollamaStart: (port) => invoke("ollama_start", { port }),
  setMicIndicator: (on) => invoke("set_mic_indicator", { on }),
  piperSpeak: (text, speed) => invoke("voice_piper_speak", { text, speed }),
  backupList: (dir) => invoke("backup_list", { dir }),
  backupDelete: (path) => invoke("backup_delete", { path }),
  importFile: (src) => invoke("file_import", { src }),
  readText: (stored) => invoke("file_read_text", { stored }),
  readBase64: (stored) => invoke("file_read_base64", { stored }),
  absPath: (stored) => invoke("file_abs", { stored }),
  deleteStored: (stored) => invoke("file_delete", { stored }),
  scanDir: (root, recursive) => invoke("dir_scan", { root, recursive }),
  readExternalText: (root, rel) => invoke("ext_read_text", { root, rel }),
  resolveExternal: (root, rel) => invoke("ext_resolve", { root, rel }),
  readPickedText: (path) => invoke("picked_read_text", { path }),
  writeText: (path, content) => invoke("file_write_text", { path, content }),
  fetchUrl: (url) => invoke("url_fetch", { url }),
  secretSet: (name, value) => invoke("secret_set", { name, value }),
  secretHas: (name) => invoke("secret_has", { name }),
  secretDelete: (name) => invoke("secret_delete", { name }),
  aiRequest: (req) => invoke("ai_request", { req }),
  aiStream: (req, onChunk) => {
    const ch = new Channel<string>();
    ch.onmessage = onChunk;
    return invoke("ai_stream", { req, onChunk: ch });
  },
  dataInfo: () => invoke("data_info"),
  setDataDir: (dir) => invoke("set_data_dir", { dir }),
  backupCreate: (destDir, label) => invoke("backup_create", { destDir, label }),
  backupVerify: (path) => invoke("backup_verify", { path }),
  backupRestore: (path, label) => invoke("backup_restore", { path, label }),
  vaultDir: () => invoke("vault_dir"),
  vaultList: () => invoke("vault_list"),
  vaultRead: (rel) => invoke("vault_read", { rel }),
  vaultWrite: (rel, content) => invoke("vault_write", { rel, content }),
  vaultDelete: (rel) => invoke("vault_delete", { rel }),
  assetImport: (src) => invoke("vault_asset_import", { src }),
  assetWrite: (name, base64) => invoke("vault_asset_write", { name, base64 }),
  assetRead: (name) => invoke("vault_asset_read", { name }),
};
