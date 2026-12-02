import type { Db } from "../db/types";
import { bus } from "../bus";
import { nowIso, uid } from "../util";
import { audit, type Actor } from "./audit";

export type RelationKind = "link" | "semantic" | "project" | "category" | "reference" | "temporal" | "concept" | "dependency";
export type RelationOrigin = "manual" | "wikilink" | "ai" | "system" | "import";
export type RelationStatus = "suggested" | "accepted" | "rejected";

export interface Relation {
  id: string; src: string; dst: string; kind: RelationKind; origin: RelationOrigin; status: RelationStatus;
  confidence: number | null; justification: string | null; evidence_hash: string | null;
  created_at: string; updated_at: string;
}

export async function addRelation(db: Db, src: string, dst: string, kind: RelationKind = "link", actor: Actor = "user"): Promise<string> {
  if (src === dst) throw new Error("Un elemento no puede relacionarse consigo mismo");
  const now = nowIso();
  const id = uid();
  await db.execute(
    `INSERT INTO relations(id, src, dst, kind, origin, status, confidence, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'manual', 'accepted', 1, ?, ?)
     ON CONFLICT(src, dst, kind) DO UPDATE SET status = 'accepted', origin = 'manual', updated_at = excluded.updated_at`,
    [id, src, dst, kind, now, now],
  );
  await audit(db, "relation.add", `${src}->${dst}`, { kind }, actor);
  bus.emit("relations");
  return id;
}

export interface Suggestion { src: string; dst: string; kind: RelationKind; confidence: number; justification: string; evidenceHash: string; origin?: RelationOrigin }

/**
 * Records an automatic relation as 'suggested' (or 'accepted' when above the auto-accept threshold).
 * A previously rejected pair is only re-proposed when the evidence hash differs (new, verifiable reason).
 */
export async function suggestRelation(db: Db, s: Suggestion, autoAcceptAt = 2): Promise<"created" | "skipped" | "updated"> {
  if (s.src === s.dst) return "skipped";
  const [existing] = await db.query<Relation>(
    "SELECT * FROM relations WHERE ((src = ? AND dst = ?) OR (src = ? AND dst = ?)) AND kind = ?",
    [s.src, s.dst, s.dst, s.src, s.kind],
  );
  const now = nowIso();
  const status: RelationStatus = s.confidence >= autoAcceptAt ? "accepted" : "suggested";
  if (existing) {
    if (existing.status === "accepted" && existing.origin === "manual") return "skipped";
    if (existing.status === "rejected" && existing.evidence_hash === s.evidenceHash) return "skipped";
    if (existing.status !== "rejected" && existing.evidence_hash === s.evidenceHash) return "skipped";
    await db.execute(
      "UPDATE relations SET status = ?, confidence = ?, justification = ?, evidence_hash = ?, updated_at = ? WHERE id = ?",
      [existing.status === "accepted" ? "accepted" : status, s.confidence, s.justification, s.evidenceHash, now, existing.id],
    );
    bus.emit("relations");
    return "updated";
  }
  await db.execute(
    `INSERT INTO relations(id, src, dst, kind, origin, status, confidence, justification, evidence_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [uid(), s.src, s.dst, s.kind, s.origin ?? "ai", status, s.confidence, s.justification, s.evidenceHash, now, now],
  );
  bus.emit("relations");
  return "created";
}

export async function setRelationStatus(db: Db, id: string, status: RelationStatus) {
  await db.execute("UPDATE relations SET status = ?, updated_at = ? WHERE id = ?", [status, nowIso(), id]);
  await audit(db, `relation.${status}`, id);
  bus.emit("relations");
}

export async function updateRelation(db: Db, id: string, patch: { kind?: RelationKind; justification?: string }) {
  await db.execute("UPDATE relations SET kind = coalesce(?, kind), justification = coalesce(?, justification), updated_at = ? WHERE id = ?",
    [patch.kind ?? null, patch.justification ?? null, nowIso(), id]);
  bus.emit("relations");
}

export async function deleteRelation(db: Db, id: string) {
  await db.execute("DELETE FROM relations WHERE id = ?", [id]);
  await audit(db, "relation.delete", id);
  bus.emit("relations");
}

export async function relationsOf(db: Db, ref: string, includeRejected = false): Promise<Relation[]> {
  return db.query<Relation>(
    `SELECT * FROM relations WHERE (src = ? OR dst = ?) ${includeRejected ? "" : "AND status <> 'rejected'"} ORDER BY status, updated_at DESC`,
    [ref, ref],
  );
}

export async function pendingSuggestions(db: Db, limit = 100): Promise<Relation[]> {
  return db.query<Relation>("SELECT * FROM relations WHERE status = 'suggested' ORDER BY confidence DESC LIMIT ?", [limit]);
}

/** Replaces wikilink-derived edges of a document after an edit. */
export async function syncWikiLinks(db: Db, src: string, targets: string[]) {
  const now = nowIso();
  await db.batch([
    { sql: "DELETE FROM relations WHERE src = ? AND origin = 'wikilink'", params: [src] },
    ...[...new Set(targets)].filter((t) => t !== src).map((dst) => ({
      sql: `INSERT INTO relations(id, src, dst, kind, origin, status, confidence, created_at, updated_at)
            VALUES (?, ?, ?, 'link', 'wikilink', 'accepted', 1, ?, ?) ON CONFLICT(src, dst, kind) DO NOTHING`,
      params: [uid(), src, dst, now, now],
    })),
  ]);
  bus.emit("relations");
}
