// Document ingestion pipeline: register origin + hash → dedupe → extract → metadata → index →
// chunk → (optional) embeddings / AI enrichment → local connection detection → record result.
import type { Db } from "./db/types";
import type { Platform } from "./platform";
import { createDoc, detectMentions, getDoc, updateDoc, type Doc } from "./services/documents";
import { audit, type Actor } from "./services/audit";
import { nowIso } from "./util";

export const TEXT_EXT = new Set(["md", "markdown", "txt", "csv", "tsv", "json", "log", "yaml", "yml", "toml", "xml", "ini",
  "js", "jsx", "ts", "tsx", "py", "rs", "go", "java", "kt", "c", "h", "cpp", "hpp", "cs", "rb", "php", "swift", "dart", "sql", "sh", "ps1", "html", "css", "scss", "vue", "svelte", "lua", "r", "m", "tex"]);
export const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);
export const AUDIO_EXT = new Set(["mp3", "wav", "m4a", "ogg", "flac", "webm"]);
export const SUPPORTED_EXT = new Set([...TEXT_EXT, ...IMAGE_EXT, ...AUDIO_EXT, "pdf", "docx"]);

const MIME: Record<string, string> = {
  md: "text/markdown", markdown: "text/markdown", txt: "text/plain", csv: "text/csv", json: "application/json", pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
};

export interface Extracted { text: string; meta: Record<string, unknown> }
type Extractor = (p: Platform, stored: string, ext: string) => Promise<Extracted>;

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Extensible registry: add a format by registering an extractor for its extension. */
export const extractors = new Map<string, Extractor>();
const textExtractor: Extractor = async (p, stored, ext) => {
  const text = await p.readText(stored);
  const meta: Record<string, unknown> = { chars: text.length, lines: text.split("\n").length };
  if (ext === "md" || ext === "markdown") {
    const fm = text.match(/^---\n([\s\S]*?)\n---/);
    if (fm) meta.frontmatter = fm[1];
    const h1 = text.match(/^#\s+(.+)$/m);
    if (h1) meta.heading = h1[1]!.trim();
  }
  if (ext === "csv") meta.columns = (text.split("\n")[0] ?? "").split(/[,;\t]/).map((s) => s.trim()).slice(0, 50);
  if (ext === "json") { try { const j = JSON.parse(text); meta.topLevel = Array.isArray(j) ? `array(${j.length})` : Object.keys(j).slice(0, 30); } catch { meta.invalidJson = true; } }
  return { text, meta };
};
for (const e of TEXT_EXT) extractors.set(e, textExtractor);

extractors.set("pdf", async (p, stored) => {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: b64ToBytes(await p.readBase64(stored)) }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    pages.push(tc.items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+/g, " ").trim());
  }
  const info = await doc.getMetadata().catch(() => null);
  return { text: pages.join("\n\n"), meta: { pages: doc.numPages, info: (info?.info as Record<string, unknown>) ?? null } };
});

extractors.set("docx", async (p, stored) => {
  const mammoth = (await import("mammoth")).default;
  const bytes = b64ToBytes(await p.readBase64(stored));
  const r = await mammoth.extractRawText({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
  return { text: r.value, meta: { warnings: r.messages.length } };
});

const binaryExtractor: Extractor = async () => ({ text: "", meta: { binary: true } });
for (const e of [...IMAGE_EXT, ...AUDIO_EXT]) extractors.set(e, binaryExtractor);

export interface ImportOptions {
  source?: string; sourceRef?: string; folder?: string; projectId?: string | null; actor?: Actor;
  /** Called after local processing; used by the AI layer for embeddings and enrichment. */
  enrich?: (doc: Doc) => Promise<void>;
}
export interface ImportResult { doc: Doc; duplicate: boolean }

/** Imports a file from disk. Originals are copied into the content-addressed store, never modified. */
export async function importFile(db: Db, p: Platform, path: string, o: ImportOptions = {}): Promise<ImportResult> {
  const f = await p.importFile(path);
  const [dup] = await db.query<{ id: string }>("SELECT id FROM documents WHERE sha256 = ? AND kind = 'file' LIMIT 1", [f.sha256]);
  if (dup) {
    await audit(db, "document.duplicate", `doc:${dup.id}`, { path }, o.actor ?? "user");
    return { doc: (await getDoc(db, dup.id))!, duplicate: true };
  }
  const title = f.name.replace(/\.[^.]+$/, "") || f.name;
  const doc = await createDoc(db, {
    kind: "file", title, content: "", folder: o.folder ?? "", source: o.source ?? "import", sourceRef: o.sourceRef ?? path,
    mime: MIME[f.ext] ?? null, ext: f.ext, size: f.size, sha256: f.sha256, storedPath: f.stored, projectId: o.projectId ?? null,
    status: "processing",
  }, o.actor ?? "user");
  return { doc: await processDoc(db, p, doc.id, o), duplicate: false };
}

/** (Re)extracts text and metadata for a stored file, then runs local + optional AI enrichment. */
export async function processDoc(db: Db, p: Platform, id: string, o: ImportOptions = {}): Promise<Doc> {
  const doc = await getDoc(db, id);
  if (!doc) throw new Error("Documento no encontrado");
  const started = Date.now();
  try {
    let extracted: Extracted = { text: doc.content, meta: {} };
    if (doc.stored_path) {
      const ex = extractors.get(doc.ext ?? "");
      if (!ex) throw new Error(`Formato no soportado: .${doc.ext}`);
      extracted = await ex(p, doc.stored_path, doc.ext ?? "");
    }
    const props = { ...JSON.parse(doc.properties || "{}"), extracted: { ...extracted.meta, at: nowIso() } };
    let updated = await updateDoc(db, id, { content: extracted.text, properties: props, status: "ready", statusDetail: null }, "system");
    await detectMentions(db, id);
    if (o.enrich && updated.privacy !== "excluded") {
      try { await o.enrich(updated); updated = (await getDoc(db, id))!; }
      catch (e) { await updateDoc(db, id, { statusDetail: `Enriquecimiento IA omitido: ${String(e)}` }, "system"); }
    }
    await audit(db, "document.processed", `doc:${id}`, { ms: Date.now() - started, chars: extracted.text.length }, "system");
    return updated;
  } catch (e) {
    await updateDoc(db, id, { status: "error", statusDetail: String(e instanceof Error ? e.message : e) }, "system");
    throw e;
  }
}

/** Captures a web link as a document; the page text is stored as untrusted data. */
export async function importUrl(db: Db, p: Platform, url: string, o: ImportOptions = {}): Promise<Doc> {
  const r = await p.fetchUrl(url);
  const isHtml = r.contentType.includes("html");
  const title = (isHtml && r.body.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1]?.trim()) || url;
  const text = isHtml ? htmlToText(r.body) : r.body;
  return createDoc(db, {
    kind: "link", title: decodeEntities(title), content: text, source: "web", sourceRef: r.finalUrl || url,
    mime: r.contentType || null, folder: o.folder ?? "", properties: { url, status: r.status, fetchedAt: nowIso() },
  }, o.actor ?? "user");
}

/** Conservative HTML → text (no HTML is ever rendered from fetched pages). */
export function htmlToText(html: string): string {
  return decodeEntities(html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}

function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return named[e.toLowerCase()] ?? m;
  });
}
