export const BOARD = "Notas/Tablero del equipo.md";
export const DESTINATIONS = ["programador", "revisor", "organizador"] as const;
type Destination = typeof DESTINATIONS[number];
export type Assignment = { id: string; rol: Destination; tarea: string };

export function parseAssignments(board: string): Assignment[] {
  const assignments = new Map<string, Assignment>();
  const conflicts = new Set<string>();
  for (const line of board.split(/\r?\n/)) {
    const prefix = "- zinc-reparto ";
    if (!line.startsWith(prefix) || line.length > 800) continue;
    try {
      const row = JSON.parse(line.slice(prefix.length));
      if (!row || typeof row.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(row.id)
        || !DESTINATIONS.includes(row.rol) || typeof row.tarea !== "string"
        || !/^Tareas\/[^/\\:<>"|?*#\[\]\u0000-\u001f]{1,220}\.md$/.test(row.tarea)) continue;
      const previous = assignments.get(row.id);
      if (previous && (previous.rol !== row.rol || previous.tarea !== row.tarea)) conflicts.add(row.id);
      assignments.set(row.id, { id: row.id, rol: row.rol, tarea: row.tarea });
    } catch { /* Ordinary Markdown and unfinished requests do not create assignments. */ }
  }
  return [...assignments.values()].filter((row) => !conflicts.has(row.id));
}

export function assignmentText(row: Assignment): string {
  return 'Encargo de Zinc [' + row.id + ']. Eres ' + row.rol + '. Lee el tablero y abre exclusivamente la ficha ' +
    JSON.stringify(row.tarea) + '. Sigue el flujo de tu rol, registra la recepción y comunica cualquier bloqueo. Conserva tus permisos y aprobaciones.';
}

export function receivedInHistory(turns: unknown, message: string): boolean {
  if (!Array.isArray(turns)) return false;
  return turns.some((turn) => Array.isArray(turn.items) && turn.items.some(
    (item: {type?: string; content?: {type: string; text?: string}[]}) =>
      item.type === "userMessage" && item.content?.some((part) => part.type === "text" && part.text === message),
  ));
}

/** A replay gets a new RPC id. Match the approval to the original Codex item instead. */
export function approvalKey(method: string, params?: Record<string, unknown>): string | undefined {
  if (method !== "item/commandExecution/requestApproval" && method !== "item/fileChange/requestApproval") return;
  if (typeof params?.threadId !== "string" || typeof params.turnId !== "string" || typeof params.itemId !== "string") return;
  return JSON.stringify([method, params.threadId, params.turnId, params.itemId, params.approvalId ?? params.startedAtMs]);
}


export function completedRoles(board: string, teamId: string): string[] {
  const prefix = `- zinc-entrega ${teamId} `;
  return DESTINATIONS.filter((role) => board.split(/\r?\n/).includes(prefix + role));
}

export type Effort = "low" | "medium" | "high";
export function teamTasks(board: string, team: string) {
  const prefix = "- zinc-nivel " + team + " ";
  const entries: string[] = [];
  const levels = new Map<string, Effort>();
  for (const line of board.split(/\r?\n/)) {
    if (!line.startsWith(prefix) || line.length > 900) continue;
    const [level, ...parts] = line.slice(prefix.length).split(" ");
    if (level !== "low" && level !== "medium" && level !== "high") continue;
    const entry = "- zinc-reparto " + parts.join(" ");
    const row = parseAssignments(entry)[0];
    if (row) { entries.push(entry); levels.set(row.id, level); }
  }
  return parseAssignments(entries.join("\n")).map(row => ({ ...row, effort: levels.get(row.id)! }));
}
