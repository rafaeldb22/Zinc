// Services call these after they write, so the vault (.md files) stays the source of truth.
// The vault module registers the implementation at boot; tests without a vault get no-ops.
// Writes that come *from* the vault use actor "integration" and are not echoed back to disk.
import type { Db } from "./db/types";
import type { Actor } from "./services/audit";

interface Hook { write(db: Db, ref: string): Promise<void>; remove(db: Db, ref: string): Promise<void> }
let hook: Hook | null = null;

export function setVaultHook(h: Hook | null) { hook = h; }
export async function vaultWrite(db: Db, ref: string, actor: Actor) { if (hook && actor !== "integration") await hook.write(db, ref); }
export async function vaultRemove(db: Db, ref: string, actor: Actor) { if (hook && actor !== "integration") await hook.remove(db, ref); }
