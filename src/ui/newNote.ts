import { app } from "../app";
import { createDoc } from "../core/services/documents";
import { reportError, useUi } from "./store";

let creating = false;
/** «Nueva nota» from the sidebar, Ctrl+N, the palette, Notas and Biblioteca: one at a time, so a double click does not leave two empty notes. */
export async function newNote(folder?: string) {
  if (creating) return;
  creating = true;
  try { const d = await createDoc(app.db, { title: "Nueva nota", folder: folder || undefined }); useUi.getState().go({ view: "notes", id: d.id }); }
  catch (e) { reportError(e); } finally { creating = false; }
}
