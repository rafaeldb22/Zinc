import { afterEach, describe, expect, it } from "vitest";
import { freshDb } from "./nodeDb";
import { fakePlatform } from "./fakePlatform";
import { parseFrontmatter, stringifyFrontmatter } from "../src/core/frontmatter";
import { createVault, ensureAgentFiles } from "../src/core/vault";
import { setVaultHook } from "../src/core/vaultHook";
import { createTask, listTasks, updateTask } from "../src/core/services/tasks";
import { createDoc, getDoc, listDocs, updateDoc } from "../src/core/services/documents";
import { listProjects } from "../src/core/services/projects";
import { listGoals } from "../src/core/services/goals";

afterEach(() => setVaultHook(null));

async function setup() {
  const db = await freshDb();
  const p = fakePlatform();
  return { db, p, v: createVault(db, p) };
}

describe("frontmatter", () => {
  it("round-trips scalars, lists and wiki links", () => {
    const text = stringifyFrontmatter({ tipo: "tarea", proyecto: "[[Zinc]]", tags: ["a", "b c"], n: 3, ok: true }, "Cuerpo");
    const { data, body } = parseFrontmatter(text);
    expect(data).toEqual({ tipo: "tarea", proyecto: "[[Zinc]]", tags: ["a", "b c"], n: 3, ok: true });
    expect(body).toBe("Cuerpo");
  });
  it("reads inline lists and leaves text without frontmatter alone", () => {
    expect(parseFrontmatter("---\ntags: [x, y]\n---\nhola").data.tags).toEqual(["x", "y"]);
    expect(parseFrontmatter("# Solo texto").body).toBe("# Solo texto");
  });
});

describe("vault", () => {
  it("imports a project and a task linked to it", async () => {
    const { db, p, v } = await setup();
    p.vault.set("Proyectos/Zinc.md", "---\ntipo: proyecto\nestado: activo\nclase: software\n---\n\nApp.");
    p.vault.set("Tareas/Publicar 0.2.md", "---\ntipo: tarea\nestado: en curso\nprioridad: alta\nvence: 2026-12-20\nproyecto: \"[[Zinc]]\"\n---\n\nSubir release.");
    await v.fullSync();
    const [proj] = await listProjects(db);
    const [task] = await listTasks(db, { view: "all" });
    expect(proj!.kind).toBe("software");
    expect(task).toMatchObject({ title: "Publicar 0.2", status: "doing", priority: 1, due_date: "2026-12-20", project_id: proj!.id, description: "Subir release." });
  });

  it("writes rows created in Zinc to files and does not re-import its own write", async () => {
    const { db, p, v } = await setup();
    const t = await createTask(db, { title: "Comprar pan", priority: 3 });
    const text = p.vault.get("Tareas/Comprar pan.md")!;
    expect(parseFrontmatter(text).data).toMatchObject({ tipo: "tarea", estado: "pendiente", prioridad: "baja" });
    expect(await v.importText("Tareas/Comprar pan.md", text)).toBeNull();
    await updateTask(db, t.id, { title: "Comprar pan integral" });
    expect(p.vault.has("Tareas/Comprar pan.md")).toBe(false);
    expect(p.vault.has("Tareas/Comprar pan integral.md")).toBe(true);
  });

  it("keeps confidential and local-only notes out of the vault", async () => {
    const { db, p, v } = await setup();
    await createDoc(db, { title: "Secreto", content: "x", privacy: "confidential" });
    expect([...p.vault.keys()].some((k) => k.includes("Secreto"))).toBe(false);
    const d = await createDoc(db, { title: "Diario", content: "y" });
    expect([...p.vault.keys()].some((k) => k.includes("Diario"))).toBe(true);
    await updateDoc(db, d.id, { privacy: "local_only" });
    expect([...p.vault.keys()].some((k) => k.includes("Diario"))).toBe(false);
    await v.fullSync();
    expect(await getDoc(db, d.id)).not.toBeNull(); // removing its file must not delete the note
  });

  it("applies edits made outside Zinc and drops deleted files", async () => {
    const { db, p, v } = await setup();
    await createTask(db, { title: "Llamar" });
    p.vault.set("Tareas/Llamar.md", p.vault.get("Tareas/Llamar.md")!.replace("estado: pendiente", "estado: hecha"));
    await v.syncPaths(["Tareas/Llamar.md"]);
    const [t] = await listTasks(db, { view: "all" });
    expect(t!.status).toBe("done");
    expect(t!.completed_at).not.toBeNull();
    p.vault.delete("Tareas/Llamar.md");
    await v.syncPaths(["Tareas/Llamar.md"]);
    expect(await listTasks(db, { view: "all" })).toHaveLength(0);
  });

  it("turns a note into a goal when its type changes", async () => {
    const { db, p, v } = await setup();
    p.vault.set("Correr.md", "Quiero correr.");
    await v.fullSync();
    expect((await listDocs(db, { kind: "note" })).map((d) => d.title)).toEqual(["Correr"]);
    p.vault.set("Correr.md", "---\ntipo: objetivo\nhorizonte: largo\nmeta: 42\nunidad: km\n---\nQuiero correr.");
    await v.syncPaths(["Correr.md"]);
    expect(await listDocs(db, { kind: "note" })).toHaveLength(0);
    expect((await listGoals(db))[0]).toMatchObject({ title: "Correr", horizon: "long", kind: "quantitative", target_value: 42 });
  });

  it("gives older rows a file on first sync and keeps notes in their folder", async () => {
    const db = await freshDb();
    await createDoc(db, { title: "Vieja", content: "Hola [[Otra]]" }); // created before the vault existed
    const p = fakePlatform();
    const v = createVault(db, p);
    await v.fullSync();
    expect(p.vault.get("Notas/Vieja.md")).toBe("Hola [[Otra]]");
    p.vault.set("Ideas/Nueva.md", "x");
    await v.syncPaths(["Ideas/Nueva.md"]);
    expect((await listDocs(db, { kind: "note" })).find((d) => d.title === "Nueva")!.folder).toBe("Ideas");
  });

  it("writes agent instructions once and never indexes them", async () => {
    const { db, p, v } = await setup();
    await ensureAgentFiles(p);
    expect(p.vault.get("CLAUDE.md")).toContain("tipo: tarea");
    p.vault.set("CLAUDE.md", "personalizado");
    await ensureAgentFiles(p);
    expect(p.vault.get("CLAUDE.md")).toBe("personalizado");
    await v.fullSync();
    expect(await listDocs(db, { kind: "note" })).toHaveLength(0);
  });
});

describe("activity calendar", () => {
  it("groups the day's work, collapses edits and marks completions", async () => {
    const { activityBetween } = await import("../src/core/services/activity");
    const db = await freshDb();
    const t = await createTask(db, { title: "Escribir informe" });
    await updateTask(db, t.id, { description: "a" });
    await updateTask(db, t.id, { status: "done" });
    const d = await createDoc(db, { title: "Ideas" });
    const { updateDoc } = await import("../src/core/services/documents");
    await db.execute("UPDATE audit_log SET created_at = '2020-01-01T10:00:00.000Z' WHERE ref = ?", [`doc:${d.id}`]);
    await updateDoc(db, d.id, { content: "uno" });
    await updateDoc(db, d.id, { content: "dos" });
    const from = new Date(Date.now() - 86400000), to = new Date(Date.now() + 86400000);
    const items = await activityBetween(db, from, to);
    expect(items.map((a) => [a.kind, a.verb, a.count])).toEqual([["doc", "edited", 2], ["task", "completed", 1], ["task", "created", 1]]);
  });
});

describe("terminal launch command", () => {
  it("builds CLI commands and rejects unsafe model names", async () => {
    const { launchCommand } = await import("../src/ui/views/Terminal");
    expect(launchCommand("claude", "")).toBe("claude --settings $env:ZINC_CLAUDE_SETTINGS");
    expect(launchCommand("claude", "opus")).toBe("claude --model opus --settings $env:ZINC_CLAUDE_SETTINGS");
    expect(launchCommand("codex", "o4-mini")).toBe("codex --no-daemon -m o4-mini");
    expect(() => launchCommand("claude", "opus; rm -rf /")).toThrow();
    expect(launchCommand("claude", "", "C:\\Users\\a b\\vault")).toBe("claude --add-dir 'C:\\Users\\a b\\vault' --settings $env:ZINC_CLAUDE_SETTINGS");
    expect(launchCommand("codex", "", "C:\\v")).toBe("codex --no-daemon");
    expect(() => launchCommand("claude", "", "C:\\it's")).toThrow();
    expect(launchCommand("claude", "sonnet", undefined, true)).toBe("claude --resume --model sonnet --settings $env:ZINC_CLAUDE_SETTINGS");
    expect(launchCommand("codex", "", undefined, true)).toBe("codex resume --no-daemon");
  });
  it("passes an AI team member's opening message as one literal PowerShell argument", async () => {
    const { launchCommand, psQuote, teamPrompt } = await import("../src/ui/views/Terminal");
    expect(psQuote("it's ‘x’\n$env:A")).toBe("'it''s ''x'' $env:A'");
    expect(launchCommand("codex", "", undefined, false, "hola")).toBe("codex --no-daemon 'hola'");
    expect(launchCommand("claude", "", undefined, false, "hola")).toBe("claude --settings $env:ZINC_CLAUDE_SETTINGS 'hola'");
    const p = teamPrompt("programador", "", ["Coordinador (Claude Code)", "Programador (Claude Code)"], "equipo-prueba");
    expect(p).toContain("PROGRAMADOR");
    expect(p).toContain("Tablero del equipo");
    expect(p).toContain("equipo-prueba");
    expect(p).toContain("salida pertinente de tu terminal");
    expect(p).not.toMatch(/[\r\n]/);
  });
});
