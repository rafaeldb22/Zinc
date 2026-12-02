import { useState } from "react";
import { FolderKanban, Plus, Trash2, GitBranch, RefreshCw, AlertTriangle, ExternalLink, Network } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { app } from "../../app";
import { listProjects, getProject, saveProject, deleteProject, projectStats, projectsNeedingAttention, decisions, addDecision, deleteDecision, projectTimeline, PROJECT_KIND_LABEL, PROJECT_STATUS_LABEL, type Project, type ProjectKind, type ProjectStatus } from "../../core/services/projects";
import { listTasks } from "../../core/services/tasks";
import { listDocs } from "../../core/services/documents";
import { githubActivity, type RepoActivity } from "../../integrations/connectors";
import { useData } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Empty, Field, Header, Input, Modal, Segmented, Select, TextArea, fmtDate, relTime } from "../kit";

export default function Projects() {
  const { route, go } = useUi();
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const projects = useData(async () => {
    const list = await listProjects(app.db, showArchived);
    const attention = new Set((await projectsNeedingAttention(app.db)).map((x) => x.project.id));
    return Promise.all(list.map(async (p) => ({ p, s: await projectStats(app.db, p.id), attention: attention.has(p.id) })));
  }, ["projects", "tasks", "documents", "events"], [showArchived]);
  if (route.id) return <ProjectDetail id={route.id} onBack={() => go({ view: "projects" })} />;
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Proyectos" sub={`${projects.data?.length ?? 0} proyectos`}>
        <Segmented value={showArchived ? "all" : "active"} onChange={(v) => setShowArchived(v === "all")} options={[{ value: "active", label: "Activos" }, { value: "all", label: "Todos" }]} />
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Proyecto</Button>
      </Header>
      <div className="flex-1 overflow-auto p-4">
        {!projects.data?.length ? <Empty icon={FolderKanban} title="Sin proyectos" action={<Button icon={Plus} onClick={() => setCreating(true)}>Crear proyecto</Button>}>Agrupa tareas, documentos, eventos y decisiones de un mismo proyecto académico, personal o de software.</Empty> : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
            {projects.data.map(({ p, s, attention }) => {
              const total = s.open + s.done;
              return (
                <button key={p.id} type="button" onClick={() => go({ view: "projects", id: p.id })} className="text-left rounded-z border border-line bg-surface p-3 hover:border-accent/50">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: p.color ?? "var(--z-accent)" }} />
                    <span className="font-semibold truncate">{p.name}</span>
                    {attention && <span title="Sin actividad reciente o con tareas vencidas"><AlertTriangle size={13} className="text-warn" aria-label="Requiere atención" /></span>}
                    <Badge>{PROJECT_KIND_LABEL[p.kind]}</Badge>
                  </div>
                  {p.description && <p className="text-xs text-muted mt-1 line-clamp-2">{p.description}</p>}
                  <div className="mt-2 h-1 rounded bg-surface-2 overflow-hidden"><div className="h-full bg-accent" style={{ width: `${total ? (s.done / total) * 100 : 0}%` }} /></div>
                  <div className="flex gap-3 mt-1.5 text-[11px] text-faint">
                    <span>{s.done}/{total} tareas</span>{s.overdue > 0 && <span className="text-danger">{s.overdue} vencidas</span>}<span>{s.docs} docs</span>
                    <span className="ml-auto">{PROJECT_STATUS_LABEL[p.status]}{s.lastActivity ? ` · ${relTime(s.lastActivity)}` : ""}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {creating && <ProjectModal onClose={() => setCreating(false)} onSaved={(p) => go({ view: "projects", id: p.id })} />}
    </div>
  );
}

function ProjectModal({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved?: (p: Project) => void }) {
  const [p, setP] = useState<Partial<Project>>(project ?? { kind: "personal", status: "active" });
  const save = async () => { try { const r = await saveProject(app.db, { ...p, name: p.name ?? "" }); onClose(); onSaved?.(r); } catch (e) { reportError(e); } };
  return (
    <Modal open title={project ? "Editar proyecto" : "Nuevo proyecto"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!p.name?.trim()} onClick={() => void save()}>Guardar</Button></>}>
      <div className="space-y-3">
        <Field label="Nombre"><Input autoFocus value={p.name ?? ""} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Tipo"><Select value={p.kind} onChange={(e) => setP({ ...p, kind: e.target.value as ProjectKind })}>{Object.entries(PROJECT_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Estado"><Select value={p.status} onChange={(e) => setP({ ...p, status: e.target.value as ProjectStatus })}>{Object.entries(PROJECT_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Color"><input type="color" value={p.color ?? "#8299b8"} onChange={(e) => setP({ ...p, color: e.target.value })} className="h-7 w-full bg-transparent" aria-label="Color" /></Field>
          <Field label="Inicio"><Input type="date" value={p.start_date ?? ""} onChange={(e) => setP({ ...p, start_date: e.target.value || null })} /></Field>
          <Field label="Fecha objetivo"><Input type="date" value={p.due_date ?? ""} onChange={(e) => setP({ ...p, due_date: e.target.value || null })} /></Field>
        </div>
        <Field label="Repositorio de GitHub (opcional)" hint="Se abre completo (código, cambios, issues…) en la sección GitHub."><Input value={p.repo_url ?? ""} placeholder="https://github.com/usuario/repo" onChange={(e) => setP({ ...p, repo_url: e.target.value.trim() || null })} /></Field>
        <Field label="Descripción"><TextArea rows={3} value={p.description ?? ""} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function ProjectDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { go, toast } = useUi();
  const [tab, setTab] = useState<"overview" | "decisions" | "timeline" | "github">("overview");
  const [editing, setEditing] = useState(false);
  const p = useData(() => getProject(app.db, id), ["projects"], [id]);
  const stats = useData(() => projectStats(app.db, id), ["tasks", "documents", "events", "projects"], [id]);
  const tasks = useData(() => listTasks(app.db, { projectId: id, view: "open", parentId: null }), ["tasks"], [id]);
  const docs = useData(() => listDocs(app.db, { projectId: id, limit: 50 }), ["documents"], [id]);
  const dec = useData(() => decisions(app.db, id), ["projects"], [id]);
  const timeline = useData(() => projectTimeline(app.db, id), ["tasks", "documents", "events", "projects"], [id]);
  const [gh, setGh] = useState<RepoActivity | null>(null);
  const [ghBusy, setGhBusy] = useState(false);
  const [d, setD] = useState({ title: "", body: "" });
  if (!p.data) return p.loading ? null : <Empty title="El proyecto no existe" action={<Button onClick={onBack}>Volver</Button>} />;
  const project = p.data;
  const loadGh = async () => { if (!project.repo_url) return; setGhBusy(true); try { setGh(await githubActivity(app.platform, project.repo_url)); } catch (e) { reportError(e); } finally { setGhBusy(false); } };
  const remove = async () => {
    if (!(await confirmDialog(`¿Eliminar el proyecto «${project.name}»?`, { confirmText: "Eliminar", detail: "Las tareas, documentos y eventos no se borran: solo se desvinculan del proyecto." }))) return;
    try { await deleteProject(app.db, id); toast("Proyecto eliminado", "success"); onBack(); } catch (e) { reportError(e); }
  };
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title={<button type="button" onClick={onBack} className="hover:underline">Proyectos</button>} sub={project.name}>
        <Button size="sm" icon={Network} onClick={() => go({ view: "graph", id: `project:${id}` })}>Grafo del proyecto</Button>
        <Button size="sm" onClick={() => setEditing(true)}>Editar</Button>
        <Button size="sm" variant="danger" icon={Trash2} onClick={() => void remove()}>Eliminar</Button>
      </Header>
      <div className="px-4 py-2 border-b border-line flex items-center gap-3">
        <Segmented value={tab} onChange={(v) => { setTab(v); if (v === "github" && !gh) void loadGh(); }} options={[{ value: "overview", label: "Resumen" }, { value: "decisions", label: "Decisiones" }, { value: "timeline", label: "Cronología" }, ...(project.repo_url ? [{ value: "github" as const, label: "GitHub" }] : [])]} />
        {stats.data && <span className="text-[11px] text-faint ml-auto">{stats.data.open} abiertas · {stats.data.done} hechas · {stats.data.overdue} vencidas · {stats.data.docs} documentos · {stats.data.events} eventos</span>}
      </div>
      <div className="flex-1 overflow-auto p-4">
        {tab === "overview" && (
          <div className="grid grid-cols-2 gap-4 max-w-5xl">
            <section>
              <h3 className="text-xs text-muted mb-1.5">Tareas abiertas</h3>
              {tasks.data?.length ? tasks.data.map((t) => <button key={t.id} type="button" onClick={() => openRef(`task:${t.id}`)} className="flex w-full items-center gap-2 py-1 text-left text-[13px] hover:text-accent"><span className="truncate flex-1">{t.title}</span>{t.due_date && <span className="text-[11px] text-faint">{fmtDate(t.due_date)}</span>}</button>) : <p className="text-xs text-faint">Sin tareas abiertas.</p>}
              <Button size="sm" icon={Plus} className="mt-2" onClick={() => go({ view: "tasks", arg: "new" })}>Nueva tarea</Button>
            </section>
            <section>
              <h3 className="text-xs text-muted mb-1.5">Documentos</h3>
              {docs.data?.length ? docs.data.map((x) => <button key={x.id} type="button" onClick={() => openRef(`doc:${x.id}`)} className="block w-full truncate py-1 text-left text-[13px] hover:text-accent">{x.title}</button>) : <p className="text-xs text-faint">Asigna documentos a este proyecto desde sus propiedades.</p>}
            </section>
            {project.description && <section className="col-span-2"><h3 className="text-xs text-muted mb-1">Descripción</h3><p className="text-[13px] whitespace-pre-wrap">{project.description}</p></section>}
          </div>
        )}
        {tab === "decisions" && (
          <div className="max-w-3xl space-y-3">
            <form className="space-y-2 rounded-z border border-line p-3" onSubmit={(e) => { e.preventDefault(); void addDecision(app.db, id, d.title, d.body).then(() => setD({ title: "", body: "" })).catch(reportError); }}>
              <Input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="Decisión tomada" />
              <TextArea rows={2} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} placeholder="Contexto y motivos (opcional)" />
              <Button type="submit" size="sm" variant="primary" disabled={!d.title.trim()}>Registrar decisión</Button>
            </form>
            {dec.data?.map((x) => (
              <div key={x.id} className="rounded-z border border-line p-3">
                <div className="flex items-center gap-2"><span className="font-medium">{x.title}</span><span className="text-[11px] text-faint ml-auto">{fmtDate(x.decided_at)}</span>
                  <button type="button" aria-label="Eliminar decisión" className="text-faint hover:text-danger" onClick={async () => { if (await confirmDialog(`¿Eliminar la decisión «${x.title}»?`)) await deleteDecision(app.db, x.id).catch(reportError); }}><Trash2 size={13} /></button></div>
                {x.body && <p className="text-xs text-muted mt-1 whitespace-pre-wrap">{x.body}</p>}
              </div>
            ))}
          </div>
        )}
        {tab === "timeline" && (
          <ol className="max-w-3xl border-l border-line ml-2">
            {timeline.data?.map((t, i) => (
              <li key={i} className="relative pl-4 py-1.5">
                <span className="absolute -left-[4px] top-3 h-2 w-2 rounded-full bg-accent" />
                <button type="button" onClick={() => openRef(t.ref)} className="text-left text-[13px] hover:text-accent">{t.title}</button>
                <div className="text-[11px] text-faint">{t.type} · {fmtDate(t.at, true)}</div>
              </li>
            ))}
            {!timeline.data?.length && <li className="pl-4 text-xs text-faint">Sin actividad todavía.</li>}
          </ol>
        )}
        {tab === "github" && (
          <div className="max-w-3xl space-y-3">
            <div className="flex items-center gap-2"><GitBranch size={14} aria-hidden /><span className="text-[13px]">{project.repo_url}</span>
              <Button size="sm" icon={RefreshCw} className="ml-auto" disabled={ghBusy} onClick={() => void loadGh()}>{ghBusy ? "Cargando…" : "Actualizar"}</Button>
              {/github\.com\/[\w.-]+\/[\w.-]+/.test(project.repo_url ?? "") && (
                <Button size="sm" variant="primary" onClick={() => useUi.getState().go({ view: "github", arg: project.repo_url!.replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "") })}>Abrir en GitHub</Button>
              )}</div>
            {gh?.error && <p className="text-xs text-danger">{gh.error}</p>}
            {gh?.repo && <p className="text-xs text-muted">{String(gh.repo.description ?? "")} · ★ {String(gh.repo.stargazers_count ?? 0)} · última actualización {fmtDate(String(gh.repo.pushed_at ?? ""))}</p>}
            {gh && !gh.error && ([["Issues abiertas", gh.issues], ["Pull requests abiertas", gh.pulls]] as const).map(([title, list]) => (
              <section key={title}><h3 className="text-xs text-muted mb-1">{title} ({list.length})</h3>
                {list.map((x) => <button key={String(x.id)} type="button" onClick={() => void openUrl(String(x.html_url))} className="flex w-full items-center gap-2 py-0.5 text-left text-[13px] hover:text-accent"><span className="text-faint">#{String(x.number)}</span><span className="truncate">{String(x.title)}</span><ExternalLink size={11} className="text-faint shrink-0" aria-hidden /></button>)}
              </section>
            ))}
            {gh && !gh.error && <section><h3 className="text-xs text-muted mb-1">Commits recientes</h3>
              {gh.commits.map((c) => { const commit = c.commit as { message?: string; author?: { date?: string } } | undefined; return <div key={String(c.sha)} className={cx("text-[13px] py-0.5 truncate")}><span className="font-mono text-[11px] text-faint mr-2">{String(c.sha).slice(0, 7)}</span>{commit?.message?.split("\n")[0]}<span className="text-[11px] text-faint ml-2">{relTime(commit?.author?.date)}</span></div>; })}
            </section>}
          </div>
        )}
      </div>
      {editing && <ProjectModal project={project} onClose={() => setEditing(false)} />}
    </div>
  );
}
