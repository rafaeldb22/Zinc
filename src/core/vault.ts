// The vault: Markdown files are the source of truth (like Obsidian); SQLite is the index the views read.
// - import: file → row (on start-up scan and whenever the watcher reports a change)
// - export: row → file (services call vaultWrite after every user/AI edit made inside Zinc)
// Type comes from frontmatter `tipo: tarea | proyecto | objetivo`; anything else is a note.
// Identity is the file path. shortcut: a rename outside Zinc is a delete + create (history/relations of
// the old row are lost); track renames by content hash if that starts to matter.
import type { Db } from "./db/types";
import type { Platform } from "./platform";
import { bus } from "./bus";
import { parseRef, ref } from "./refs";
import { sha256Text } from "./util";
import { linkTarget, parseFrontmatter, stringifyFrontmatter, type Frontmatter, type FmValue } from "./frontmatter";
import { setVaultHook } from "./vaultHook";
import { createDoc, deleteDoc, getDoc, updateDoc } from "./services/documents";
import { createTask, deleteTask, getTask, updateTask, type Task, type TaskStatus } from "./services/tasks";
import { deleteProject, getProject, saveProject, type Project, type ProjectKind, type ProjectStatus } from "./services/projects";
import { deleteGoal, getGoal, saveGoal, type Goal, type Horizon } from "./services/goals";

type Kind = "note" | "task" | "project" | "goal";
const FOLDER: Record<Kind, string> = { note: "Notas", task: "Tareas", project: "Proyectos", goal: "Objetivos" };
const TIPO: Record<string, Kind> = { tarea: "task", proyecto: "project", objetivo: "goal" };
const ACTOR = "integration" as const;

/** Instruction files for Claude Code / Codex live in the vault root but are not knowledge. */
const IGNORED = new Set(["claude.md", "agents.md"]);
export const isIndexed = (rel: string) => !IGNORED.has(rel.toLowerCase());

// ---------- Spanish frontmatter vocabulary ----------
const TASK_STATUS: Record<TaskStatus, string> = { todo: "pendiente", doing: "en curso", waiting: "en espera", done: "hecha", cancelled: "cancelada" };
const PRIORITY = ["urgente", "alta", "normal", "baja"];
const PROJECT_STATUS: Record<ProjectStatus, string> = { active: "activo", paused: "en pausa", done: "terminado", archived: "archivado" };
const PROJECT_KIND: Record<ProjectKind, string> = { academic: "académico", personal: "personal", software: "software" };
const HORIZON: Record<Horizon, string> = { short: "corto", medium: "medio", long: "largo" };
const GOAL_STATUS: Record<Goal["status"], string> = { active: "activo", achieved: "logrado", abandoned: "abandonado" };

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
function back<K extends string>(map: Record<K, string>, v: FmValue | undefined, fallback: K): K {
  if (typeof v !== "string") return fallback;
  const hit = (Object.keys(map) as K[]).find((k) => norm(map[k]) === norm(v) || k === v);
  return hit ?? fallback;
}
const str = (v: FmValue | undefined) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const date = (v: FmValue | undefined) => { const s = str(v); return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null; };
const num = (v: FmValue | undefined) => (typeof v === "number" ? v : typeof v === "string" && v.trim() && !isNaN(Number(v)) ? Number(v) : null);

const basename = (rel: string) => rel.split("/").pop()!.replace(/\.md$/i, "");
const dirname = (rel: string) => rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
/** File names can't hold \ / : * ? " < > | on Windows. */
export const safeName = (title: string) => title.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "Sin título";

async function projectIdByName(db: Db, name: string | null): Promise<string | null> {
  if (!name) return null;
  const [p] = await db.query<{ id: string }>("SELECT id FROM projects WHERE name = ? COLLATE NOCASE LIMIT 1", [name]);
  return p?.id ?? null;
}
async function projectName(db: Db, id: string | null) {
  if (!id) return null;
  return (await getProject(db, id))?.name ?? null;
}

// ---------- serialize (row → file text) ----------
async function render(db: Db, kind: Kind, id: string): Promise<{ title: string; text: string; dir?: string } | null> {
  if (kind === "note") {
    const d = await getDoc(db, id);
    if (!d) return null;
    const props = JSON.parse(d.properties || "{}") as Frontmatter;
    const fm: Frontmatter = {};
    for (const [k, v] of Object.entries(props)) if (v === null || ["string", "number", "boolean"].includes(typeof v) || Array.isArray(v)) fm[k] = v;
    return { title: d.title, text: stringifyFrontmatter(fm, d.content), dir: d.folder || undefined };
  }
  if (kind === "task") {
    const t = await getTask(db, id);
    if (!t) return null;
    const p = await projectName(db, t.project_id);
    return { title: t.title, text: stringifyFrontmatter({
      tipo: "tarea", estado: TASK_STATUS[t.status], prioridad: PRIORITY[t.priority]!, inicio: t.start_date?.slice(0, 10) ?? null,
      vence: t.due_date?.slice(0, 10) ?? null, proyecto: p ? `[[${p}]]` : null, recurrencia: t.recurrence,
      estimacion_min: t.estimate_min, completada: t.completed_at?.slice(0, 10) ?? null, creada: t.created_at.slice(0, 10),
    }, t.description) };
  }
  if (kind === "project") {
    const p = await getProject(db, id);
    if (!p) return null;
    return { title: p.name, text: stringifyFrontmatter({
      tipo: "proyecto", estado: PROJECT_STATUS[p.status], clase: PROJECT_KIND[p.kind], repo: p.repo_url,
      inicio: p.start_date?.slice(0, 10) ?? null, vence: p.due_date?.slice(0, 10) ?? null, creado: p.created_at.slice(0, 10),
    }, p.description) };
  }
  const g = await getGoal(db, id);
  if (!g) return null;
  return { title: g.title, text: stringifyFrontmatter({
    tipo: "objetivo", estado: GOAL_STATUS[g.status], horizonte: HORIZON[g.horizon], fecha_objetivo: g.target_date?.slice(0, 10) ?? null,
    meta: g.target_value, actual: g.current_value, unidad: g.metric_unit, creado: g.created_at.slice(0, 10),
  }, g.description) };
}

const RESTRICTED = new Set(["confidential", "local_only", "excluded"]);
const TABLE: Record<Kind, string> = { note: "documents", task: "tasks", project: "projects", goal: "goals" };
const kindOf = (r: string): Kind | null => {
  const { type } = parseRef(r);
  return type === "doc" ? "note" : type === "task" || type === "project" || type === "goal" ? type : null;
};

export function createVault(db: Db, platform: Platform) {
  async function remember(path: string, text: string, r: string) {
    await db.execute("INSERT INTO vault_files(path, hash, ref) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET hash = excluded.hash, ref = excluded.ref",
      [path, await sha256Text(text), r]);
  }
  async function pathTaken(path: string, r: string) {
    const [row] = await db.query<{ ref: string }>("SELECT ref FROM vault_files WHERE path = ?", [path]);
    return !!row && row.ref !== r;
  }

  async function write(_db: Db, r: string) {
    const kind = kindOf(r);
    if (!kind) return;
    const id = parseRef(r).id;
    // Restricted notes never reach the vault: the AI reads it and Syncthing copies it to other devices.
    if (kind === "note") {
      const [d] = await db.query<{ privacy: string }>("SELECT privacy FROM documents WHERE id = ?", [id]);
      if (d && RESTRICTED.has(d.privacy)) {
        await remove(db, r);
        await db.execute("UPDATE documents SET path = NULL WHERE id = ?", [id]);
        return;
      }
    }
    const out = await render(db, kind, id);
    if (!out) return;
    const [row] = await db.query<{ path: string | null }>(`SELECT path FROM ${TABLE[kind]} WHERE id = ?`, [id]);
    const old = row?.path ?? null;
    const dir = kind === "note" ? (out.dir ?? (old !== null ? dirname(old) : FOLDER.note)) : old !== null ? dirname(old) : FOLDER[kind];
    let path = `${dir ? dir + "/" : ""}${safeName(out.title)}.md`;
    for (let i = 2; await pathTaken(path, r); i++) path = `${dir ? dir + "/" : ""}${safeName(out.title)} (${i}).md`;
    await platform.vaultWrite(path, out.text);
    await remember(path, out.text, r);
    if (old && old.toLowerCase() !== path.toLowerCase()) {
      await platform.vaultDelete(old);
      await db.execute("DELETE FROM vault_files WHERE path = ?", [old]);
    }
    await db.execute(`UPDATE ${TABLE[kind]} SET path = ?${kind === "note" ? ", folder = ?" : ""} WHERE id = ?`, kind === "note" ? [path, dir, id] : [path, id]);
  }

  async function remove(_db: Db, r: string) {
    for (const { path } of await db.query<{ path: string }>("SELECT path FROM vault_files WHERE ref = ?", [r])) {
      await platform.vaultDelete(path);
      await db.execute("DELETE FROM vault_files WHERE path = ?", [path]);
    }
  }

  async function dropRef(r: string) {
    const kind = kindOf(r), id = parseRef(r).id;
    if (kind === "note") { const stored = await deleteDoc(db, id, ACTOR); if (stored) await platform.deleteStored(stored).catch(() => {}); }
    else if (kind === "task") await deleteTask(db, id, ACTOR);
    else if (kind === "project") await deleteProject(db, id, ACTOR);
    else if (kind === "goal") await deleteGoal(db, id, ACTOR);
  }

  /** File → row. Returns the entity ref, or null when the file is unchanged since Zinc last saw it. */
  async function importText(path: string, text: string): Promise<string | null> {
    const hash = await sha256Text(text);
    const [known] = await db.query<{ hash: string; ref: string }>("SELECT hash, ref FROM vault_files WHERE path = ?", [path]);
    if (known?.hash === hash) return null;
    const { data, body } = parseFrontmatter(text);
    const kind: Kind = TIPO[norm(String(data.tipo ?? ""))] ?? "note";
    const title = basename(path);
    let r = known?.ref ?? null;
    if (r && kindOf(r) !== kind) { await dropRef(r); r = null; } // the file changed type
    if (r && !(await db.query(`SELECT 1 FROM ${TABLE[kindOf(r)!]} WHERE id = ?`, [parseRef(r).id])).length) r = null;
    const id = r ? parseRef(r).id : null;

    if (kind === "note") {
      const props = { ...data };
      const d = id ? await updateDoc(db, id, { title, content: body, folder: dirname(path), properties: props }, ACTOR)
        : await createDoc(db, { title, content: body, folder: dirname(path), properties: props, source: "vault" }, ACTOR);
      r = ref("doc", d.id);
    } else if (kind === "task") {
      const pIdx = PRIORITY.indexOf(norm(String(data.prioridad ?? "")));
      const input = {
        title, description: body, status: back(TASK_STATUS, data.estado, "todo"), priority: (pIdx >= 0 ? pIdx : 2) as Task["priority"],
        start_date: date(data.inicio), due_date: date(data.vence), recurrence: str(data.recurrencia), estimate_min: num(data.estimacion_min),
        project_id: await projectIdByName(db, linkTarget(data.proyecto)),
      };
      const t = id ? await updateTask(db, id, input, ACTOR) : await createTask(db, input, ACTOR);
      r = ref("task", t.id);
    } else if (kind === "project") {
      const cur = id ? await getProject(db, id) : undefined;
      const p = await saveProject(db, {
        ...(cur ?? {}), name: title, description: body, status: back(PROJECT_STATUS, data.estado, "active"),
        kind: back(PROJECT_KIND, data.clase, "personal"), repo_url: str(data.repo), start_date: date(data.inicio), due_date: date(data.vence),
      } as Partial<Project> & { name: string }, ACTOR);
      r = ref("project", p.id);
    } else {
      const cur = id ? await getGoal(db, id) : undefined;
      const target = num(data.meta);
      const g = await saveGoal(db, {
        ...(cur ?? {}), title, description: body, status: back(GOAL_STATUS, data.estado, "active"), horizon: back(HORIZON, data.horizonte, "medium"),
        kind: target !== null ? "quantitative" : "qualitative", target_value: target, current_value: num(data.actual),
        metric_unit: str(data.unidad), target_date: date(data.fecha_objetivo),
      } as Partial<Goal> & { title: string }, ACTOR);
      r = ref("goal", g.id);
    }
    await db.execute(`UPDATE ${TABLE[kind]} SET path = ? WHERE id = ?`, [path, parseRef(r).id]);
    await remember(path, text, r);
    return r;
  }

  async function removedFile(path: string) {
    const [known] = await db.query<{ ref: string }>("SELECT ref FROM vault_files WHERE path = ?", [path]);
    await db.execute("DELETE FROM vault_files WHERE path = ?", [path]);
    if (known) await dropRef(known.ref);
  }

  /** Re-reads the given files (from the watcher). Missing files are deletions. */
  async function syncPaths(paths: string[]) {
    for (const p of new Set(paths)) {
      if (!isIndexed(p)) continue;
      let text: string;
      try { text = await platform.vaultRead(p); } catch { await removedFile(p); continue; }
      try { await importText(p, text); } catch (e) { console.error(`No se pudo importar ${p}`, e); }
    }
  }

  /** Start-up: rows from older versions get a file, then every file is (re)imported, then vanished files are dropped. */
  async function fullSync() {
    for (const kind of ["project", "goal", "task", "note"] as Kind[]) {
      const where = kind === "note" ? "kind = 'note' AND path IS NULL AND privacy NOT IN ('confidential','local_only','excluded')" : "path IS NULL";
      for (const { id } of await db.query<{ id: string }>(`SELECT id FROM ${TABLE[kind]} WHERE ${where}`)) {
        await write(db, ref(kind === "note" ? "doc" : kind, id));
      }
    }
    const files = (await platform.vaultList()).filter((f) => isIndexed(f.rel));
    // Projects first so tasks can resolve `proyecto: [[…]]`.
    const texts = await Promise.all(files.map(async (f) => ({ rel: f.rel, text: await platform.vaultRead(f.rel).catch(() => null) })));
    const order = (t: string | null) => (t && /^---[\s\S]*?tipo:\s*["']?proyecto/m.test(t) ? 0 : 1);
    texts.sort((a, b) => order(a.text) - order(b.text));
    for (const f of texts) if (f.text !== null) { try { await importText(f.rel, f.text); } catch (e) { console.error(`No se pudo importar ${f.rel}`, e); } }
    const present = new Set(files.map((f) => f.rel.toLowerCase()));
    for (const { path } of await db.query<{ path: string }>("SELECT path FROM vault_files")) {
      if (!present.has(path.toLowerCase())) await removedFile(path);
    }
    bus.emit("documents"); bus.emit("tasks"); bus.emit("projects"); bus.emit("goals");
  }

  const hook = { write, remove };
  setVaultHook(hook);
  return { fullSync, syncPaths, importText, write, remove };
}

// ---------- instructions for Claude Code / Codex ----------
export const AGENT_INSTRUCTIONS = `# Bóveda de Zinc

Esta carpeta es la bóveda de **Zinc**, el segundo cerebro del usuario. Todo es Markdown, como en Obsidian, y Zinc la vigila: lo que escribas aquí aparece al momento en la app (notas, grafo, tareas, proyectos, objetivos y calendario de actividad).

## Tu trabajo, sin que te lo pidan

1. **Guarda el conocimiento.** Cuando en la conversación aparezca algo que merezca recordarse (decisiones, explicaciones, ideas, datos del usuario, resúmenes de lo que habéis hecho), escríbelo en una nota de \`Notas/\`. Así nadie tiene que releer la conversación. Antes de crear una nota, busca si ya existe una sobre el tema y amplíala.
2. **Enlaza.** Usa \`[[Título de otra nota]]\` para conectar ideas; así crece el grafo. Etiquetas con \`#etiqueta\`.
3. **Crea tareas, proyectos y objetivos** cuando se mencionen, con los formatos de abajo. Marca las tareas como hechas (\`estado: hecha\`) cuando se terminen.
4. Escribe en castellano. No borres notas del usuario sin preguntar.

## Formatos

El nombre del archivo es el título. Fechas en formato \`AAAA-MM-DD\`.

### Tarea — \`Tareas/<título>.md\`
\`\`\`markdown
---
tipo: tarea
estado: pendiente        # pendiente | en curso | en espera | hecha | cancelada
prioridad: normal        # urgente | alta | normal | baja
vence: 2026-12-20        # opcional
proyecto: "[[Nombre del proyecto]]"   # opcional
---

Descripción y contexto de la tarea.
\`\`\`

### Proyecto — \`Proyectos/<nombre>.md\`
\`\`\`markdown
---
tipo: proyecto
estado: activo           # activo | en pausa | terminado | archivado
clase: software          # académico | personal | software
vence: 2027-03-01        # opcional
---

Qué es, para qué, decisiones tomadas y estado actual.
\`\`\`

### Objetivo — \`Objetivos/<título>.md\`
\`\`\`markdown
---
tipo: objetivo
estado: activo           # activo | logrado | abandonado
horizonte: medio         # corto | medio | largo
fecha_objetivo: 2027-06-30
meta: 10                 # opcional: objetivo medible
actual: 3
unidad: kg
---

Por qué importa y cómo se medirá.
\`\`\`

### Nota — \`Notas/<título>.md\`
Markdown libre. Puede llevar cabecera con \`tags: [a, b]\` u otras propiedades.
`;

export async function ensureAgentFiles(platform: Platform) {
  const existing = new Set((await platform.vaultList()).map((f) => f.rel.toLowerCase()));
  for (const name of ["CLAUDE.md", "AGENTS.md"]) {
    if (!existing.has(name.toLowerCase())) await platform.vaultWrite(name, AGENT_INSTRUCTIONS);
  }
}
