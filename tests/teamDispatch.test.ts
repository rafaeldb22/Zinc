import { describe, expect, it } from "vitest";
import { approvalKey, assignmentText, parseAssignments, receivedInHistory } from "../src/core/teamDispatch";

const row = { id: "ronda-1", rol: "revisor", tarea: "Tareas/Revisar Zinc.md" };
const line = (value: object) => "- zinc-reparto " + JSON.stringify(value);

describe("reparto de equipo", () => {
  it("colapsa repeticiones y rechaza los identificadores con destinos contradictorios", () => {
    expect(parseAssignments([line(row), line(row)].join("\r\n"))).toEqual([row]);
    expect(parseAssignments([line(row), line({ ...row, rol: "programador" })].join("\n"))).toEqual([]);
  });

  it("acepta solo destinos de equipo y fichas directas de Tareas", () => {
    const invalid = ["Notas/Inicio.md", "Tareas/../Inicio.md", "Tareas/a\\b.md", "Tareas/a.md\notra orden"];
    expect(parseAssignments(invalid.map((tarea) => line({ ...row, tarea })).join("\n"))).toEqual([]);
    expect(parseAssignments(line({ ...row, rol: "coordinador" }))).toEqual([]);
  });

  it("reconcilia un intento únicamente con el mensaje exacto del usuario", () => {
    const message = assignmentText({ ...row, rol: "revisor" });
    const item = { type: "userMessage", content: [{ type: "text", text: message }] };
    expect(receivedInHistory([{ items: [item] }], message)).toBe(true);
    expect(receivedInHistory([{ items: [{ ...item, type: "agentMessage" }] }], message)).toBe(false);
    expect(receivedInHistory([{ items: [item] }], message + " otro")).toBe(false);
  });
});

it("identifica una aprobación reemitida por el ítem de Codex y distingue callbacks", () => {
  const method = "item/commandExecution/requestApproval";
  const request = { threadId: "hilo", turnId: "turno", itemId: "comando", startedAtMs: 1 };
  expect(approvalKey(method, request)).toBe(approvalKey(method, { ...request, reason: "reemitida" }));
  expect(approvalKey(method, { ...request, approvalId: "otro" })).not.toBe(approvalKey(method, request));
  expect(approvalKey("item/tool/requestUserInput", request)).toBeUndefined();
});


it("shows only completed roles from the current terminal team", async () => {
  const { completedRoles } = await import("../src/core/teamDispatch");
  const board = ["- zinc-entrega other revisor", "- zinc-entrega current programador", "- zinc-entrega current programador", "- zinc-entrega current revisor extra"].join("\r\n");
  expect(completedRoles(board, "current")).toEqual(["programador"]);
});

it("limita el nivel por equipo y lo pasa a ambas CLI", async () => {
  const { teamTasks } = await import("../src/core/teamDispatch");
  const { launchCommand, teamPrompt } = await import("../src/ui/views/Terminal");
  const members = ["Coordinador (Codex)", "Organizador (Claude Code)"];
  expect(teamPrompt("coordinador", "", members, "A")).toContain("Elige esfuerzo");
  expect(teamPrompt("organizador", "", members, "A")).not.toContain("Elige esfuerzo");
  const task = JSON.stringify(row);
  const board = ["- zinc-nivel A high " + task, "- zinc-nivel B low " + task, "- zinc-nivel A invalid " + task].join("\n");
  expect(teamTasks(board, "A")).toEqual([{ ...row, effort: "high" }]);
  expect(launchCommand("codex", "", undefined, false, "ficha", "high")).toContain("-c model_reasoning_effort=high");
  expect(launchCommand("claude", "", undefined, false, "ficha", "low")).toContain("--effort low");
});

it("abre dos paneles de trabajo y conecta MCP solo para equipos mixtos", async () => {
  const { sharedTeamCommand } = await import("../src/ui/views/Terminal");
  const team = { teamId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", workers: 2 };
  const solo = sharedTeamCommand(team, "codex", "", "Objetivo");
  expect(solo.match(/split-window/g)).toHaveLength(2);
  expect(solo).toContain("codex --no-daemon");
  expect(solo).not.toContain("--mcp-config");
  expect(sharedTeamCommand({ ...team, mixed: true }, "claude", "", "Objetivo")).toContain("codex mcp-server");
});
