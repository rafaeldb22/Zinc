// Phase 3 of the team mailbox: Zinc hands each message to its recipient's psmux pane as soon as that agent says
// «libre» (hooks/notify write it to the mailbox), without polling. Pure logic; Terminal.tsx does the I/O.
export type Mensaje = { id: string; ts: string; de: string; para: string; tipo: string; ficha?: string; texto: string };

/** Per role: log index of the last message handed over and log length at that moment. */
export type Delivered = Record<string, { msg: number; at: number }>;

/**
 * The messages to hand over now, one per role with a pane: its oldest undelivered message, if the role said «libre»
 * after its last delivery (an older «libre» belongs to the turn before). Updates `delivered`.
 */
export function nextDeliveries(log: Mensaje[], panes: Record<string, number>, delivered: Delivered): Mensaje[] {
  const out: Mensaje[] = [];
  for (const role of Object.keys(panes)) {
    const last = delivered[role] ?? { msg: -1, at: 0 };
    const state = log.findLastIndex((m) => m.tipo === "estado" && m.de === role);
    if (state < last.at || log[state]?.texto !== "libre") continue;
    const next = log.findIndex((m, i) => i > last.msg && m.para === role && m.tipo !== "estado" && m.tipo !== "chat" && m.de !== role);
    if (next < 0) continue;
    delivered[role] = { msg: next, at: log.length };
    out.push(log[next]!);
  }
  return out;
}

/** What the recipient reads in its terminal: one line, with how to answer. */
export const deliveryText = (m: Mensaje) =>
  plain(`[Buzón] De ${m.de} para ${m.para} (${m.tipo}): ${m.texto}${m.ficha ? ` · Ficha: ${m.ficha}` : ""} · Para responder: zinc-equipo enviar --para ${m.de} --tipo respuesta "..."`);

// Codex's TUI drops these when psmux types them (tested with Codex 0.174 and psmux 3.4.0): use ASCII instead.
const plain = (t: string) => t.replace(/[«»“”„]/g, '"').replace(/[‘’]/g, "'").replace(/[—–]/g, "-").replace(/→/g, "->").replace(/…/g, "...");
