// Journal, memories, inbox, notifications and standalone graph entities.
import type { Db } from "../db/types";
import { bus } from "../bus";
import { ref } from "../refs";
import { nowIso, uid } from "../util";
import { audit, type Actor } from "./audit";
import { indexItem } from "./search";

// ---------- journal ----------
export interface JournalEntry { date: string; content: string; ai_draft: string | null; created_at: string; updated_at: string }

export async function getJournal(db: Db, date: string) {
  const [e] = await db.query<JournalEntry>("SELECT * FROM journal_entries WHERE date = ?", [date]);
  return e;
}
export async function saveJournal(db: Db, date: string, content: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Fecha inválida");
  const now = nowIso();
  await db.execute(
    "INSERT INTO journal_entries(date, content, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(date) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
    [date, content, now, now]);
  await indexItem(db, ref("journal", date), "journal", `Diario ${date}`, content);
  bus.emit("journal");
}
/** AI drafts are stored apart from what the user wrote and never merged silently. */
export async function saveJournalDraft(db: Db, date: string, draft: string | null) {
  const now = nowIso();
  await db.execute(
    "INSERT INTO journal_entries(date, ai_draft, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(date) DO UPDATE SET ai_draft = excluded.ai_draft, updated_at = excluded.updated_at",
    [date, draft, now, now]);
  bus.emit("journal");
}
export async function journalRange(db: Db, from: string, to: string) {
  return db.query<JournalEntry>("SELECT * FROM journal_entries WHERE date BETWEEN ? AND ? ORDER BY date", [from, to]);
}

// ---------- memories ----------
export type MemoryCategory = "preference" | "goal" | "project" | "personal" | "academic" | "technical" | "decision" | "temporary" | "inferred";
export interface Memory {
  id: string; category: MemoryCategory; content: string; origin: string; confidence: number;
  status: "active" | "disabled" | "superseded" | "proposed"; expires_at: string | null; supersedes: string | null;
  created_at: string; updated_at: string;
}
export const MEMORY_CATEGORY_LABEL: Record<MemoryCategory, string> = {
  preference: "Preferencia", goal: "Objetivo", project: "Proyecto", personal: "Dato personal", academic: "Académico",
  technical: "Contexto técnico", decision: "Decisión", temporary: "Temporal", inferred: "Inferido",
};

export async function listMemories(db: Db, includeInactive = false) {
  return db.query<Memory>(`SELECT * FROM memories ${includeInactive ? "" : "WHERE status = 'active'"} ORDER BY category, updated_at DESC`);
}

/** Memories usable as context right now: active, not expired. Superseded ones are excluded. */
export async function activeMemories(db: Db, now = nowIso()) {
  return db.query<Memory>("SELECT * FROM memories WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?) ORDER BY confidence DESC, updated_at DESC", [now]);
}

export async function saveMemory(db: Db, m: Partial<Memory> & { content: string; category: MemoryCategory }, actor: Actor = "user"): Promise<string> {
  if (!m.content.trim()) throw new Error("El recuerdo está vacío");
  const now = nowIso();
  const id = m.id ?? uid();
  // AI-originated memories start as proposals; only the user activates them.
  const status = m.status ?? (actor === "ai" ? "proposed" : "active");
  const category = m.category;
  await db.execute(
    `INSERT INTO memories(id, category, content, origin, confidence, status, expires_at, supersedes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET category=excluded.category, content=excluded.content, confidence=excluded.confidence,
       status=excluded.status, expires_at=excluded.expires_at, updated_at=excluded.updated_at`,
    [id, category, m.content.trim(), m.origin ?? actor, m.confidence ?? (actor === "user" ? 1 : 0.5), status, m.expires_at ?? null, m.supersedes ?? null, now, now]);
  // A memory that replaces another retires it so stale facts are not retrieved as current.
  if (m.supersedes) await db.execute("UPDATE memories SET status = 'superseded', updated_at = ? WHERE id = ?", [now, m.supersedes]);
  await audit(db, m.id ? "memory.update" : "memory.create", `memory:${id}`, undefined, actor);
  bus.emit("memories");
  return id;
}
export async function setMemoryStatus(db: Db, id: string, status: Memory["status"]) {
  await db.execute("UPDATE memories SET status = ?, updated_at = ? WHERE id = ?", [status, nowIso(), id]);
  bus.emit("memories");
}
export async function deleteMemory(db: Db, id: string) {
  await db.execute("DELETE FROM memories WHERE id = ?", [id]);
  await audit(db, "memory.delete", `memory:${id}`);
  bus.emit("memories");
}

/** Simple contradiction candidates: active memories of the same category sharing many words. */
export async function memoryConflicts(db: Db): Promise<[Memory, Memory][]> {
  const mems = await activeMemories(db);
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  const out: [Memory, Memory][] = [];
  for (let i = 0; i < mems.length; i++) for (let j = i + 1; j < mems.length; j++) {
    const a = mems[i]!, b = mems[j]!;
    if (a.category !== b.category) continue;
    const wa = words(a.content), wb = words(b.content);
    const inter = [...wa].filter((w) => wb.has(w)).length;
    if (inter >= 3 && inter / Math.min(wa.size, wb.size) >= 0.5 && a.content !== b.content) out.push([a, b]);
  }
  return out;
}

// ---------- inbox ----------
export type InboxKind = "text" | "link" | "file" | "task" | "idea" | "audio" | "transcript";
export interface InboxItem {
  id: string; kind: InboxKind; title: string; content: string; document_id: string | null; suggestions: string | null;
  status: "new" | "processed" | "discarded"; created_at: string; processed_at: string | null;
}
export async function addInbox(db: Db, kind: InboxKind, content: string, title = "", documentId: string | null = null) {
  if (!content.trim() && !documentId) throw new Error("No hay nada que capturar");
  const id = uid();
  await db.execute("INSERT INTO inbox_items(id, kind, title, content, document_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, kind, title, content, documentId, nowIso()]);
  bus.emit("inbox");
  return id;
}
export async function listInbox(db: Db, status: InboxItem["status"] = "new") {
  return db.query<InboxItem>("SELECT * FROM inbox_items WHERE status = ? ORDER BY created_at DESC", [status]);
}
export async function setInboxSuggestions(db: Db, id: string, suggestions: unknown) {
  await db.execute("UPDATE inbox_items SET suggestions = ? WHERE id = ?", [JSON.stringify(suggestions), id]);
  bus.emit("inbox");
}
export async function resolveInbox(db: Db, id: string, status: "processed" | "discarded") {
  await db.execute("UPDATE inbox_items SET status = ?, processed_at = ? WHERE id = ?", [status, nowIso(), id]);
  bus.emit("inbox");
}

export async function reopenInbox(db: Db, id: string) {
  await db.execute("UPDATE inbox_items SET status = 'new', processed_at = NULL WHERE id = ?", [id]);
  bus.emit("inbox");
}

// ---------- notifications ----------
export interface Notification { id: string; title: string; body: string; level: string; ref: string | null; read: number; created_at: string }
export async function notify(db: Db, title: string, body = "", level: "info" | "warning" | "error" | "success" = "info", r: string | null = null) {
  await db.execute("INSERT INTO notifications(id, title, body, level, ref, created_at) VALUES (?, ?, ?, ?, ?, ?)", [uid(), title, body, level, r, nowIso()]);
  bus.emit("notifications");
}
export async function listNotifications(db: Db, limit = 50) {
  return db.query<Notification>("SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?", [limit]);
}
export async function markNotificationsRead(db: Db) {
  await db.execute("UPDATE notifications SET read = 1 WHERE read = 0");
  bus.emit("notifications");
}

// ---------- entities ----------
export type EntityType = "concept" | "person" | "subject" | "source" | "idea";
export interface Entity { id: string; type: EntityType; name: string; description: string; origin: string; created_at: string; updated_at: string }
export const ENTITY_LABEL: Record<EntityType, string> = { concept: "Concepto", person: "Persona", subject: "Asignatura", source: "Fuente externa", idea: "Idea" };

export async function ensureEntity(db: Db, type: EntityType, name: string, origin = "manual", description = ""): Promise<string> {
  const n = name.trim().slice(0, 120);
  if (!n) throw new Error("Nombre vacío");
  const [row] = await db.query<{ id: string }>("SELECT id FROM entities WHERE type = ? AND name = ? COLLATE NOCASE", [type, n]);
  if (row) return row.id;
  const id = uid();
  const now = nowIso();
  await db.execute("INSERT INTO entities(id, type, name, description, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, type, n, description, origin, now, now]);
  await indexItem(db, ref("entity", id), "entity", n, description, type);
  bus.emit("relations");
  return id;
}
export async function listEntities(db: Db, type?: EntityType) {
  return db.query<Entity>(`SELECT * FROM entities ${type ? "WHERE type = ?" : ""} ORDER BY name`, type ? [type] : []);
}
export async function deleteEntity(db: Db, id: string) {
  const r = ref("entity", id);
  await db.batch([
    { sql: "DELETE FROM relations WHERE src = ? OR dst = ?", params: [r, r] },
    { sql: "DELETE FROM entities WHERE id = ?", params: [id] },
    { sql: "DELETE FROM search_index WHERE ref = ?", params: [r] },
  ]);
  bus.emit("relations");
}
