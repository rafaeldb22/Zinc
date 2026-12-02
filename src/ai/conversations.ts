// Persistent assistant conversations (history, sources and model used per message).
import type { Db } from "../core/db/types";
import { bus } from "../core/bus";
import { nowIso, uid } from "../core/util";
import type { Source } from "./rag";

export interface Conversation { id: string; title: string; project_id: string | null; provider: string | null; model: string | null; created_at: string; updated_at: string }
export interface StoredMessage { id: string; conversation_id: string; role: "user" | "assistant"; content: string; sources: string | null; provider: string | null; model: string | null; restricted: number; created_at: string }

export async function listConversations(db: Db, limit = 200) {
  return db.query<Conversation>("SELECT * FROM conversations ORDER BY updated_at DESC LIMIT ?", [limit]);
}
export async function createConversation(db: Db, title: string, projectId: string | null = null): Promise<string> {
  const id = uid(), now = nowIso();
  await db.execute("INSERT INTO conversations(id, title, project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", [id, title.slice(0, 120) || "Conversación", projectId, now, now]);
  bus.emit("conversations");
  return id;
}
export async function renameConversation(db: Db, id: string, title: string) {
  await db.execute("UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?", [title.trim().slice(0, 120) || "Conversación", nowIso(), id]);
  bus.emit("conversations");
}
export async function deleteConversation(db: Db, id: string) {
  await db.batch([{ sql: "DELETE FROM messages WHERE conversation_id = ?", params: [id] }, { sql: "DELETE FROM conversations WHERE id = ?", params: [id] }]);
  bus.emit("conversations");
}
export async function messagesOf(db: Db, id: string) {
  return db.query<StoredMessage>("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid", [id]);
}
export async function addMessage(db: Db, conversationId: string, m: { role: "user" | "assistant"; content: string; sources?: Source[]; provider?: string; model?: string; restricted?: boolean }) {
  const now = nowIso();
  // Only source references are stored (not chunk text), so excluded content never lingers in chat history.
  const sources = m.sources?.length ? JSON.stringify(m.sources.map((s) => ({ docId: s.docId, title: s.title, chunkId: s.chunkId, via: s.via }))) : null;
  await db.batch([
    { sql: "INSERT INTO messages(id, conversation_id, role, content, sources, provider, model, restricted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", params: [uid(), conversationId, m.role, m.content, sources, m.provider ?? null, m.model ?? null, Number(m.restricted ?? false), now] },
    { sql: "UPDATE conversations SET updated_at = ?, provider = coalesce(?, provider), model = coalesce(?, model) WHERE id = ?", params: [now, m.provider ?? null, m.model ?? null, conversationId] },
  ]);
  bus.emit("conversations");
}
