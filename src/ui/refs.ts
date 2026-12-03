import type { Db } from "../core/db/types";
import { parseRef } from "../core/refs";

const SQL: Record<string, string> = {
  doc: "SELECT title AS l FROM documents WHERE id = ?",
  task: "SELECT title AS l FROM tasks WHERE id = ?",
  project: "SELECT name AS l FROM projects WHERE id = ?",
  goal: "SELECT title AS l FROM goals WHERE id = ?",
  event: "SELECT title AS l FROM events WHERE id = ?",
  tag: "SELECT '#' || name AS l FROM tags WHERE id = ?",
  entity: "SELECT name AS l FROM entities WHERE id = ?",
};
export const REF_KIND_LABEL: Record<string, string> = { doc: "Documento", task: "Tarea", project: "Proyecto", goal: "Objetivo", event: "Evento", tag: "Etiqueta", entity: "Concepto", journal: "Diario", missing: "Sin crear", image: "Imagen" };

/** Human label for a "type:id" reference. */
export async function refLabel(db: Db, r: string): Promise<string> {
  const { type, id } = parseRef(r);
  if (type === "missing" || type === "image") return id;
  if (type === "journal") return `Diario ${id}`;
  const sql = SQL[type];
  if (!sql) return r;
  const [row] = await db.query<{ l: string }>(sql, [id]);
  return row?.l ?? "(eliminado)";
}
export async function refLabels(db: Db, refs: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all([...new Set(refs)].map(async (r) => out.set(r, await refLabel(db, r))));
  return out;
}
