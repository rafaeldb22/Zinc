/** Data-change notifications so views (dashboard, graph, lists) refresh without polling. */
export type Topic = "documents" | "tasks" | "events" | "projects" | "goals" | "journal" | "relations" | "tags"
  | "memories" | "inbox" | "notifications" | "settings" | "ai" | "automations" | "integrations" | "conversations";
type Fn = (topic: Topic) => void;
const subs = new Set<Fn>();
export const bus = {
  emit(topic: Topic) { for (const f of subs) f(topic); },
  on(f: Fn) { subs.add(f); return () => { subs.delete(f); }; },
};
