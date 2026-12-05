import { describe, expect, it } from "vitest";
import { deliveryText, nextDeliveries, type Delivered, type Mensaje } from "../src/core/teamDispatch";

const msg = (id: number, de: string, para: string, tipo: string, texto: string): Mensaje => ({ id: "m" + id, ts: "", de, para, tipo, texto });

describe("despachador del buzón", () => {
  const panes = { Coordinador: 0, Programador: 1 };

  it("espera a que el destinatario esté libre y entrega cada mensaje una sola vez, en orden", () => {
    const d: Delivered = {};
    const log = [msg(1, "Coordinador", "Programador", "encargo", "uno"), msg(2, "Coordinador", "Programador", "encargo", "dos")];
    expect(nextDeliveries(log, panes, d)).toEqual([]); // nunca dijo «libre»
    log.push(msg(3, "Programador", "Zinc", "estado", "libre"));
    expect(nextDeliveries(log, panes, d).map((m) => m.texto)).toEqual(["uno"]);
    expect(nextDeliveries(log, panes, d)).toEqual([]); // el «libre» viejo no cuenta: está ocupado con «uno»
    log.push(msg(4, "Programador", "Zinc", "estado", "ocupado"), msg(5, "Programador", "Coordinador", "pregunta", "¿y?"));
    expect(nextDeliveries(log, panes, d)).toEqual([]); // el Coordinador tampoco ha dicho «libre»
    log.push(msg(6, "Coordinador", "Zinc", "estado", "libre"), msg(7, "Programador", "Zinc", "estado", "libre"));
    expect(nextDeliveries(log, panes, d).map((m) => m.texto)).toEqual(["¿y?", "dos"]);
    log.push(msg(8, "Programador", "Zinc", "estado", "libre"));
    expect(nextDeliveries(log, panes, d)).toEqual([]); // nada pendiente
    log.push(msg(9, "Coordinador", "Programador", "encargo", "tres"));
    expect(nextDeliveries(log, panes, d).map((m) => m.texto)).toEqual(["tres"]); // libre y sin trabajo: sale ya
  });

  it("no entrega a roles sin panel ni los mensajes a uno mismo", () => {
    const log = [msg(1, "Coordinador", "Revisor", "encargo", "x"), msg(2, "Revisor", "Zinc", "estado", "libre"),
      msg(3, "Coordinador", "Coordinador", "encargo", "yo"), msg(4, "Coordinador", "Zinc", "estado", "libre")];
    expect(nextDeliveries(log, panes, {})).toEqual([]);
  });

  it("escribe una línea con la ficha y cómo responder, sin los signos que Codex pierde", () => {
    expect(deliveryText({ ...msg(1, "Coordinador", "Programador", "encargo", "Haz «X» → ya… ñ €"), ficha: "Tareas/X.md" }))
      .toBe('[Buzón] De Coordinador para Programador (encargo): Haz "X" -> ya... ñ € · Ficha: Tareas/X.md · Para responder: zinc-equipo enviar --para Coordinador --tipo respuesta "..."');
  });
});

it("abre dos paneles de trabajo y conecta MCP solo para equipos mixtos", async () => {
  const { sharedTeamCommand } = await import("../src/ui/views/Terminal");
  const team = { teamId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", workers: ["Programador", "Revisor"] };
  const solo = sharedTeamCommand(team, "codex", "", "Objetivo", "C:/Mi bóveda");
  expect(solo.match(/split-window/g)).toHaveLength(2);
  expect(solo).toContain("codex --no-daemon -c $env:ZINC_CODEX_NOTIFY");
  expect(solo.indexOf("ZINC_ROL=Revisor;")).toBeLessThan(solo.indexOf("ZINC_ROL=Programador;")); // pane 1 = first role
  expect(solo).not.toContain("--mcp-config");
  // psmux 3.4.0 splits `&&` inside the quoted `/bin/sh -c "…"` that Claude Code sends to tmux panes.
  expect(sharedTeamCommand(team, "claude", "", "Objetivo", "C:/Mi bóveda")).toContain("--teammate-mode in-process");
  const mixed = sharedTeamCommand({ ...team, mixed: true }, "claude", "", "Objetivo", "C:/Mi bóveda");
  expect(mixed).toContain("codex mcp-server");
  // psmux reuses warm servers whose panes miss this shell's variables: the pane gets them from -e and a literal MCP path.
  expect(mixed).toContain("new-session -d -s zinc-" + team.teamId + " -e CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1 -e ZINC_EQUIPO=" + team.teamId + " -e ZINC_ROL=Coordinador -e 'ZINC_BOVEDA=C:/Mi bóveda' -e \"ZINC_CLAUDE_SETTINGS=$env:ZINC_CLAUDE_EQUIPO_SETTINGS\" -e \"ZINC_CODEX_NOTIFY=$env:ZINC_CODEX_NOTIFY\" -e (\"PATH=");
  expect(mixed).toContain("--strict-mcp-config --mcp-config (Join-Path $env:TEMP ''zinc-" + team.teamId + ".json'')");
  expect(mixed).not.toContain("ZINC_TEAM_MCP");
  expect(mixed).toContain(" -- ''Objetivo''");
  expect(sharedTeamCommand(team, "claude", "", "Objetivo", "C:/Mi bóveda")).toContain("--strict-mcp-config --settings");
});

it("pide al coordinador Claude que hable por SendMessage, sin sondear el tablero", async () => {
  const { coordinatorPrompt } = await import("../src/ui/views/Terminal");
  const claude = coordinatorPrompt(false, true, "Revisor (Codex)", "Objetivo");
  expect(claude).toContain("SendMessage");
  expect(claude).toContain("llamado exactamente como el rol"); // TeammateIdle reports teammate_name as the role
  expect(coordinatorPrompt(true, false, "Revisor (Codex)", "")).toContain("-c $env:ZINC_CODEX_NOTIFY");
  expect(claude).toContain("codex-reply");
  expect(claude).not.toMatch(/30 segundos|Tablero/);
  expect(coordinatorPrompt(true, false, "Revisor (Codex)", "")).toContain("capture-pane");
  expect(coordinatorPrompt(true, false, "Revisor (Codex)", "")).toContain("zinc-equipo enviar --para");
});

it("el despachador escribe al coordinador y, en equipos Codex, a cada trabajador en su panel", async () => {
  const { teamPanes } = await import("../src/ui/views/Terminal");
  expect(teamPanes({ tool: "codex", workers: ["Programador", "Revisor"] })).toEqual({ Coordinador: 0, Programador: 1, Revisor: 2 });
  expect(teamPanes({ tool: "claude", workers: ["Programador"] })).toEqual({ Coordinador: 0 }); // compañeros in-process: SendMessage
});
