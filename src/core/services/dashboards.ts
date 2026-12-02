// Home dashboard layout: ordered widgets with size and visibility, stored in the `dashboards` table.
import type { Db } from "../db/types";
import { bus } from "../bus";
import { nowIso, uid } from "../util";

export interface WidgetSlot { id: string; size: 1 | 2; visible: boolean }

/** Keeps the saved order/sizes, drops widgets that no longer exist and appends new ones. */
export function normalizeLayout(saved: WidgetSlot[] | null, available: { id: string; size: 1 | 2; visible?: boolean }[]): WidgetSlot[] {
  const known = new Set(available.map((w) => w.id));
  const kept = (saved ?? []).filter((w) => known.has(w.id)).map((w) => ({ id: w.id, size: w.size === 2 ? 2 : 1, visible: !!w.visible }) as WidgetSlot);
  const have = new Set(kept.map((w) => w.id));
  return [...kept, ...available.filter((w) => !have.has(w.id)).map((w) => ({ id: w.id, size: w.size, visible: w.visible ?? true }))];
}

export async function loadLayout(db: Db): Promise<WidgetSlot[] | null> {
  const [row] = await db.query<{ layout: string }>("SELECT layout FROM dashboards WHERE active = 1 LIMIT 1");
  try { return row ? (JSON.parse(row.layout) as WidgetSlot[]) : null; } catch { return null; }
}

export async function saveLayout(db: Db, layout: WidgetSlot[]) {
  const now = nowIso();
  const [row] = await db.query<{ id: string }>("SELECT id FROM dashboards WHERE active = 1 LIMIT 1");
  if (row) await db.execute("UPDATE dashboards SET layout = ?, updated_at = ? WHERE id = ?", [JSON.stringify(layout), now, row.id]);
  else await db.execute("INSERT INTO dashboards(id, name, layout, active, created_at, updated_at) VALUES (?, 'Inicio', ?, 1, ?, ?)", [uid(), JSON.stringify(layout), now, now]);
  bus.emit("settings");
}
