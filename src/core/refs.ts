/** Cross-entity references stored as "type:id" (relations, taggings, collections, graph). */
export type RefType = "doc" | "task" | "project" | "goal" | "event" | "tag" | "entity" | "journal" | "missing" | "image";
export const ref = (type: RefType, id: string) => `${type}:${id}`;
export function parseRef(r: string): { type: RefType; id: string } {
  const i = r.indexOf(":");
  return { type: r.slice(0, i) as RefType, id: r.slice(i + 1) };
}
