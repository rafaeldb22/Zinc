import type { Db } from "../db/types";
import { bus } from "../bus";
import { nowIso, parseJson } from "../util";

export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const [row] = await db.query<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
  return row ? parseJson<T>(row.value, fallback) : fallback;
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await db.execute(
    "INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    [key, JSON.stringify(value), nowIso()],
  );
  bus.emit("settings");
}

/** Resets one settings group (keys with that prefix) without touching personal data. */
export async function resetSettings(db: Db, prefix: string): Promise<void> {
  await db.execute("DELETE FROM settings WHERE key LIKE ?", [`${prefix}%`]);
  bus.emit("settings");
}
