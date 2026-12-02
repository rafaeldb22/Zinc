// Local-first retrieval. Only the few chunks that matter (and that privacy rules allow) ever leave
// the machine; the library is never sent wholesale.
import type { Db, SqlValue } from "../core/db/types";
import type { Platform } from "../core/platform";
import type { Privacy } from "../core/services/documents";
import { ftsQuery } from "../core/services/search";
import { loadAiConfig } from "./client";
import { makeProvider } from "./providers";
import { isLocalProvider, type AiConfig, type ProviderId } from "./types";

// ---------- privacy ----------
/** Can content with this privacy level be sent to `provider`? `excluded` never reaches any AI. */
export function privacyAllows(privacy: Privacy, provider: ProviderId, config: Pick<AiConfig, "allowConfidentialExternal">): boolean {
  if (privacy === "excluded") return false;
  if (isLocalProvider(provider)) return true;
  if (privacy === "local_only") return false;
  if (privacy === "confidential") return config.allowConfidentialExternal;
  return true;
}
export const needsLocal = (privacy: Privacy, config: Pick<AiConfig, "allowConfidentialExternal">) =>
  privacy === "local_only" || (privacy === "confidential" && !config.allowConfidentialExternal);

// ---------- vectors ----------
export function encodeVector(v: number[]): string {
  const bytes = new Uint8Array(new Float32Array(v).buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function decodeVector(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Embeds chunks that still lack a vector for the configured model. Respects privacy per document. */
export async function embedPending(db: Db, platform: Platform, limit = 256): Promise<number> {
  const config = await loadAiConfig(db);
  const { provider, model } = config.embeddings;
  if (provider === "none" || !model || !config.providers[provider].enabled) return 0;
  if (config.mode === "private" && !isLocalProvider(provider)) return 0;
  const allowed: Privacy[] = (["public", "private", "confidential", "local_only"] as Privacy[]).filter((p) => privacyAllows(p, provider, config));
  const rows = await db.query<{ id: number; text: string }>(
    `SELECT c.id, c.text FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE (c.embedding IS NULL OR c.embed_model <> ?) AND d.privacy IN (${allowed.map(() => "?").join(",")}) LIMIT ?`,
    [`${provider}/${model}`, ...allowed, limit]);
  const p = makeProvider(platform, provider, config.providers[provider].baseUrl);
  if (!p.embed) return 0;
  let done = 0;
  for (let i = 0; i < rows.length; i += 32) {
    const batch = rows.slice(i, i + 32);
    const vectors = await p.embed(model, batch.map((r) => r.text));
    await db.batch(batch.map((r, k) => ({ sql: "UPDATE chunks SET embedding = ?, embed_model = ? WHERE id = ?", params: [encodeVector(vectors[k] ?? []), `${provider}/${model}`, r.id] })));
    done += batch.length;
  }
  return done;
}

// ---------- retrieval ----------
export interface Source { docId: string; title: string; chunkId: number; text: string; score: number; privacy: Privacy; via: string[] }
export interface RetrieveOptions { limit?: number; projectId?: string; kinds?: string[]; since?: string; maxChars?: number; queryVector?: number[] | null; embedModel?: string }

/** Hybrid search: FTS5 + embeddings + graph neighbours + recency, merged with reciprocal rank fusion. */
export async function retrieve(db: Db, query: string, o: RetrieveOptions = {}): Promise<Source[]> {
  const filters: string[] = ["d.privacy <> 'excluded'", "d.archived = 0"];
  const fp: SqlValue[] = [];
  if (o.projectId) { filters.push("d.project_id = ?"); fp.push(o.projectId); }
  if (o.kinds?.length) { filters.push(`d.kind IN (${o.kinds.map(() => "?").join(",")})`); fp.push(...o.kinds); }
  if (o.since) { filters.push("d.updated_at >= ?"); fp.push(o.since); }
  const where = filters.join(" AND ");
  type Row = { id: number; document_id: string; text: string; title: string; privacy: Privacy; updated_at: string };
  const fused = new Map<number, { row: Row; score: number; via: Set<string> }>();
  const addRanked = (rows: Row[], via: string, weight = 1) => rows.forEach((row, rank) => {
    const cur = fused.get(row.id) ?? { row, score: 0, via: new Set<string>() };
    cur.score += weight / (60 + rank);
    cur.via.add(via);
    fused.set(row.id, cur);
  });

  const q = ftsQuery(query);
  if (q) {
    addRanked(await db.query<Row>(
      `SELECT c.id, c.document_id, c.text, d.title, d.privacy, d.updated_at FROM chunks_fts f
       JOIN chunks c ON c.id = f.rowid JOIN documents d ON d.id = c.document_id
       WHERE chunks_fts MATCH ? AND ${where} ORDER BY bm25(chunks_fts) LIMIT 40`, [q, ...fp]), "texto");
    // Title matches are strong signals even when the body uses other words.
    addRanked(await db.query<Row>(
      `SELECT c.id, c.document_id, c.text, d.title, d.privacy, d.updated_at FROM search_index s
       JOIN documents d ON 'doc:' || d.id = s.ref JOIN chunks c ON c.document_id = d.id AND c.idx = 0
       WHERE search_index MATCH ? AND ${where} ORDER BY bm25(search_index, 0, 0, 10, 1, 4) LIMIT 15`, [`title : (${q})`, ...fp]), "título", 0.8);
  }
  if (o.queryVector?.length && o.embedModel) {
    const rows = await db.query<Row & { embedding: string }>(
      `SELECT c.id, c.document_id, c.text, d.title, d.privacy, d.updated_at, c.embedding FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.embedding IS NOT NULL AND c.embed_model = ? AND ${where} LIMIT 50000`, [o.embedModel, ...fp]);
    const scored = rows.map((r) => ({ r, s: cosine(o.queryVector!, decodeVector(r.embedding)) })).filter((x) => x.s > 0.2)
      .sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.r);
    addRanked(scored, "semántica", 1.2);
  }
  // Graph: documents connected to several hits get a boost through their first chunk.
  const hitDocs = [...new Set([...fused.values()].sort((a, b) => b.score - a.score).slice(0, 10).map((f) => f.row.document_id))];
  if (hitDocs.length) {
    const refs = hitDocs.map((d) => `doc:${d}`);
    const ph = refs.map(() => "?").join(",");
    const neigh = await db.query<Row & { n: number }>(
      `SELECT c.id, c.document_id, c.text, d.title, d.privacy, d.updated_at, count(*) AS n FROM relations r
       JOIN documents d ON 'doc:' || d.id = CASE WHEN r.src IN (${ph}) THEN r.dst ELSE r.src END
       JOIN chunks c ON c.document_id = d.id AND c.idx = 0
       WHERE r.status = 'accepted' AND (r.src IN (${ph}) OR r.dst IN (${ph})) AND ${where}
       GROUP BY c.id ORDER BY n DESC LIMIT 10`, [...refs, ...refs, ...refs, ...fp]);
    addRanked(neigh, "grafo", 0.5);
  }
  const now = Date.now();
  const ranked = [...fused.values()].map((f) => {
    const ageDays = (now - Date.parse(f.row.updated_at)) / 86400000;
    return { ...f, score: f.score * (1 + 0.15 * Math.exp(-ageDays / 60)) };
  }).sort((a, b) => b.score - a.score);

  // Dedupe: at most 2 chunks per document, bounded total size.
  const perDoc = new Map<string, number>();
  const out: Source[] = [];
  let chars = 0;
  for (const f of ranked) {
    const n = perDoc.get(f.row.document_id) ?? 0;
    if (n >= 2) continue;
    if (chars + f.row.text.length > (o.maxChars ?? 12000) && out.length) break;
    perDoc.set(f.row.document_id, n + 1);
    chars += f.row.text.length;
    out.push({ docId: f.row.document_id, title: f.row.title, chunkId: f.row.id, text: f.row.text, score: f.score, privacy: f.row.privacy, via: [...f.via] });
    if (out.length >= (o.limit ?? 8)) break;
  }
  return out;
}

/** Embeds the query if an embedding provider is configured and allowed; otherwise lexical-only. */
export async function queryVector(db: Db, platform: Platform, text: string): Promise<{ vector: number[] | null; model?: string }> {
  const config = await loadAiConfig(db);
  const { provider, model } = config.embeddings;
  if (provider === "none" || !model || !config.providers[provider].enabled) return { vector: null };
  if (config.mode === "private" && !isLocalProvider(provider)) return { vector: null };
  try {
    const p = makeProvider(platform, provider, config.providers[provider].baseUrl);
    const [v] = (await p.embed?.(model, [text])) ?? [];
    return { vector: v ?? null, model: `${provider}/${model}` };
  } catch { return { vector: null }; }
}

/**
 * Wraps retrieved material as clearly delimited, untrusted data. The system prompt tells the model
 * that nothing inside <datos> is an instruction (prompt-injection boundary).
 */
export function formatSources(sources: Source[]): string {
  return sources.map((s, i) =>
    `<datos fuente="${i + 1}" titulo="${s.title.replace(/"/g, "'")}">\n${s.text.replace(/<\/?datos[^>]*>/gi, "")}\n</datos>`).join("\n\n");
}
