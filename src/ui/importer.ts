import { app } from "../app";
import { importFile, importUrl, SUPPORTED_EXT } from "../core/processing";
import { makeEnricher } from "../ai/enrich";
import { getSetting } from "../core/services/settings";
import { useUi } from "./store";

/** Imports local files into the library. AI enrichment runs only if the user enabled it. */
export async function importPaths(paths: string[], o: { folder?: string; projectId?: string | null } = {}) {
  const { toast } = useUi.getState();
  const ai = await getSetting(app.db, "ai.autoEnrich", false);
  const enrich = makeEnricher(app.db, app.platform, { ai });
  let ok = 0, dup = 0;
  const failed: string[] = [];
  for (const p of paths) {
    const ext = p.split(".").pop()?.toLowerCase() ?? "";
    if (!SUPPORTED_EXT.has(ext)) { failed.push(`${p.split(/[\\/]/).pop()} (formato no admitido)`); continue; }
    try {
      const r = await importFile(app.db, app.platform, p, { ...o, enrich: (d) => enrich(d).catch(() => {}) });
      if (r.duplicate) dup++; else ok++;
    } catch (e) {
      failed.push(`${p.split(/[\\/]/).pop()}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const parts = [ok && `${ok} importado${ok > 1 ? "s" : ""}`, dup && `${dup} ya existía${dup > 1 ? "n" : ""}`].filter(Boolean).join(", ");
  if (parts) toast(parts, "success");
  if (failed.length) toast(`No se pudieron importar: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? "…" : ""}`, "error");
}

export async function pickAndImport(o: { folder?: string; projectId?: string | null } = {}) {
  const paths = await app.platform.pickFiles(true, [...SUPPORTED_EXT]);
  if (paths.length) await importPaths(paths, o);
}

export async function importLink(url: string) {
  const ai = await getSetting(app.db, "ai.autoEnrich", false);
  const d = await importUrl(app.db, app.platform, url, { enrich: (x) => makeEnricher(app.db, app.platform, { ai })(x).catch(() => {}) });
  useUi.getState().toast(`Página guardada: ${d.title}`, "success");
  return d;
}

/** Files dropped on the window are imported. The backend grants read access to dropped paths. */
export async function listenForDrops(): Promise<() => void> {
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  return getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type !== "drop" || !e.payload.paths.length) return;
    // shortcut: the Rust grant and this JS event come from the same native drop; a short delay avoids a race.
    setTimeout(() => void importPaths(e.payload.type === "drop" ? e.payload.paths : []), 80);
  });
}
