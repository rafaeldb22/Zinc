import { useEffect, useState } from "react";
import { List, Columns3, Trash2, Repeat, Link2, X, SquareCheck, Square, CalendarDays } from "lucide-react";
import { app } from "../../app";
import { createTask, updateTask, deleteTask, listTasks, getTask, setDependency, dependenciesOf, taskHistory, PRIORITY_LABEL, STATUS_LABEL, type Task, type TaskStatus, type TaskView } from "../../core/services/tasks";
import { RECURRENCE_PRESETS } from "../../core/services/recurrence";
import { listProjects } from "../../core/services/projects";
import { localDate } from "../../core/util";
import { useData } from "../hooks";
import { reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Empty, Field, Header, IconButton, Input, Select, Segmented, TextArea, fmtDate, relTime } from "../kit";
import { RightPanel } from "../shell";
import { draggable } from "../dnd";

const VIEWS: { value: TaskView; label: string }[] = [
  { value: "today", label: "Hoy" }, { value: "open", label: "Pendientes" }, { value: "upcoming", label: "Próximas" },
  { value: "overdue", label: "Vencidas" }, { value: "completed", label: "Completadas" },
];
const PRIO_TONE = ["danger", "warn", "neutral", "neutral"] as const;
const COLUMNS: TaskStatus[] = ["todo", "doing", "waiting", "done"];

export default function Tasks() {
  const { route, go } = useUi();
  const [view, setView] = useState<TaskView>("open");
  const [layout, setLayout] = useState<"list" | "board">(() => (localStorage.getItem("zinc.tasks.layout") as "list" | "board") || "list");
  const [projectId, setProjectId] = useState<string>("");
  const [quick, setQuick] = useState("");
  const selected = route.id;
  const projects = useData(() => listProjects(app.db), ["projects"]);
  const tasks = useData(() => listTasks(app.db, { view: layout === "board" ? "all" : view, parentId: null, projectId: projectId || undefined, limit: 2000 }), ["tasks"], [view, layout, projectId]);
  useEffect(() => { try { localStorage.setItem("zinc.tasks.layout", layout); } catch { /* ignore */ } }, [layout]);
  useEffect(() => {
    if (route.arg === "new") document.getElementById("z-quick-task")?.focus();
  }, [route.arg]);

  const add = async () => {
    if (!quick.trim()) return;
    try {
      const t = await createTask(app.db, { title: quick.trim(), project_id: projectId || null, due_date: view === "today" ? localDate() : null });
      setQuick(""); go({ view: "tasks", id: t.id });
    } catch (e) { reportError(e); }
  };
  const rows = (tasks.data ?? []).filter((t) => layout === "list" || t.status !== "cancelled");

  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Tareas" sub={`${rows.length} tarea${rows.length === 1 ? "" : "s"}`}>
        <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-44" aria-label="Proyecto">
          <option value="">Todos los proyectos</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <Segmented value={layout} onChange={setLayout} options={[{ value: "list", label: "Lista", icon: List }, { value: "board", label: "Tablero", icon: Columns3 }]} />
      </Header>
      <div className="flex items-center gap-2 px-4 py-2 border-b border-line">
        {layout === "list" && <Segmented value={view} onChange={setView} options={VIEWS} />}
        <form className="flex-1 max-w-md ml-auto" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Input id="z-quick-task" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="Nueva tarea y pulsa Intro" aria-label="Nueva tarea" />
        </form>
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        {layout === "list" ? (
          !rows.length && !tasks.loading ? <Empty icon={SquareCheck} title={view === "today" ? "Nada para hoy" : "Sin tareas en esta vista"} /> : (
            <ul>{rows.map((t) => <TaskRow key={t.id} t={t} active={t.id === selected} onOpen={() => go({ view: "tasks", id: t.id })} />)}</ul>
          )
        ) : (
          <div className="flex gap-3 p-3 h-full min-w-max">
            {COLUMNS.map((c) => {
              const col = rows.filter((t) => t.status === c);
              return (
                <div key={c} data-drop={`status:${c}`} className="w-72 flex flex-col rounded-z border border-line bg-sidebar min-h-0">
                  <div className="flex items-center h-9 px-3 border-b border-line text-xs text-muted">{STATUS_LABEL[c]}<span className="ml-auto text-faint">{col.length}</span></div>
                  <div className="flex-1 overflow-auto p-2 space-y-1.5">
                    {col.map((t) => (
                      <div key={t.id} {...draggable({ type: "task", id: t.id }, t.title, (zone) => { if (zone.startsWith("status:")) void updateTask(app.db, t.id, { status: zone.slice(7) as TaskStatus }).catch(reportError); })}
                        onClick={() => go({ view: "tasks", id: t.id })}
                        className={cx("rounded-z border bg-surface px-2.5 py-2 text-[13px] cursor-default hover:border-accent/50", t.id === selected ? "border-accent" : "border-line")}>
                        <div><span data-done={t.status === "done"} className="z-strike">{t.title}</span>{t.status === "done" && <span className="sr-only"> (hecha)</span>}</div>
                        <div className="flex items-center gap-1.5 mt-1">
                          {t.priority < 2 && <Badge tone={PRIO_TONE[t.priority]}>{PRIORITY_LABEL[t.priority]}</Badge>}
                          {t.due_date && <span className={cx("text-[11px]", t.due_date < localDate() && t.status !== "done" ? "text-danger" : "text-faint")}>{fmtDate(t.due_date)}</span>}
                          {t.recurrence && <Repeat size={11} className="text-faint" aria-label="Recurrente" />}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {selected && <RightPanel><TaskDetail key={selected} id={selected} onClose={() => go({ view: "tasks" })} /></RightPanel>}
    </div>
  );
}

function TaskRow({ t, active, onOpen }: { t: Task; active: boolean; onOpen: () => void }) {
  const done = t.status === "done";
  const overdue = !done && t.due_date && t.due_date.slice(0, 10) < localDate();
  return (
    <li data-done={done} className={cx("flex items-center gap-2 h-9 px-4 border-b border-line/60 hover:bg-surface", active && "bg-surface")}>
      <IconButton icon={done ? SquareCheck : Square} label={done ? "Marcar como pendiente" : "Completar"} className={cx("z-tick h-6 w-6", done && "text-ok")} data-done={done}
        onClick={() => void updateTask(app.db, t.id, { status: done ? "todo" : "done" }).catch(reportError)} />
      <button type="button" onClick={onOpen} className="flex-1 min-w-0 truncate text-left"><span data-done={done} className="z-strike">{t.title}</span>{done && <span className="sr-only"> (hecha)</span>}</button>
      {t.recurrence && <Repeat size={12} className="text-faint" aria-label="Recurrente" />}
      {t.status === "doing" && <Badge tone="accent">En curso</Badge>}
      {t.status === "waiting" && <Badge>En espera</Badge>}
      {t.priority < 2 && <Badge tone={PRIO_TONE[t.priority]}>{PRIORITY_LABEL[t.priority]}</Badge>}
      {t.due_date && <span className={cx("text-[11px] w-20 text-right", overdue ? "text-danger" : "text-faint")}>{fmtDate(t.due_date)}</span>}
    </li>
  );
}

function TaskDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useUi((s) => s.toast);
  const t = useData(() => getTask(app.db, id), ["tasks"], [id]);
  const subs = useData(() => listTasks(app.db, { view: "all", parentId: id }), ["tasks"], [id]);
  const deps = useData(() => dependenciesOf(app.db, id), ["tasks"], [id]);
  const hist = useData(() => taskHistory(app.db, id), ["tasks"], [id]);
  const projects = useData(() => listProjects(app.db), ["projects"]);
  const candidates = useData(() => listTasks(app.db, { view: "open", limit: 500 }), ["tasks"]);
  const [sub, setSub] = useState("");
  if (t.data === undefined) return t.loading ? null : <Empty title="La tarea no existe" />;
  const task = t.data;
  const patch = (p: Parameters<typeof updateTask>[2]) => void updateTask(app.db, id, p).catch(reportError);
  const remove = async () => {
    if (await confirmDialog(`¿Eliminar la tarea «${task.title}»${subs.data?.length ? " y sus subtareas" : ""}?`, { confirmText: "Eliminar" })) {
      try { await deleteTask(app.db, id); onClose(); toast("Tarea eliminada", "success"); } catch (e) { reportError(e); }
    }
  };
  return (
    <div className="p-3 space-y-3 text-[13px]">
      <div className="flex items-start gap-1">
        <TextArea key={task.updated_at} defaultValue={task.title} rows={2} aria-label="Título" className="font-semibold border-transparent bg-transparent px-0 resize-none"
          onBlur={(e) => { if (e.target.value.trim() && e.target.value !== task.title) patch({ title: e.target.value.trim() }); }} />
        <IconButton icon={X} label="Cerrar detalle" onClick={onClose} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Estado"><Select value={task.status} onChange={(e) => patch({ status: e.target.value as TaskStatus })}>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Prioridad"><Select value={task.priority} onChange={(e) => patch({ priority: Number(e.target.value) as Task["priority"] })}>{PRIORITY_LABEL.map((l, i) => <option key={l} value={i}>{l}</option>)}</Select></Field>
        <Field label="Inicio"><Input type="date" value={task.start_date?.slice(0, 10) ?? ""} onChange={(e) => patch({ start_date: e.target.value || null })} /></Field>
        <Field label="Fecha límite"><Input type="date" value={task.due_date?.slice(0, 10) ?? ""} onChange={(e) => patch({ due_date: e.target.value || null })} /></Field>
        <Field label="Estimación (min)"><Input type="number" min={0} defaultValue={task.estimate_min ?? ""} onBlur={(e) => patch({ estimate_min: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Real (min)"><Input type="number" min={0} defaultValue={task.actual_min ?? ""} onBlur={(e) => patch({ actual_min: e.target.value ? Number(e.target.value) : null })} /></Field>
      </div>
      <Field label="Proyecto"><Select value={task.project_id ?? ""} onChange={(e) => patch({ project_id: e.target.value || null })}><option value="">Sin proyecto</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
      <Field label="Repetición" hint={task.recurrence && !task.due_date && !task.start_date ? "Añade una fecha para que la repetición genere la siguiente tarea al completarla." : undefined}>
        <Select value={task.recurrence ?? ""} onChange={(e) => patch({ recurrence: e.target.value || null })}>
          <option value="">No se repite</option>
          {RECURRENCE_PRESETS.map((r) => <option key={r.rule} value={r.rule}>{r.label}</option>)}
          {task.recurrence && !RECURRENCE_PRESETS.some((r) => r.rule === task.recurrence) && <option value={task.recurrence}>Personalizada ({task.recurrence})</option>}
        </Select>
      </Field>
      <Field label="Descripción"><TextArea key={`d${task.updated_at}`} rows={4} defaultValue={task.description} onBlur={(e) => { if (e.target.value !== task.description) patch({ description: e.target.value }); }} /></Field>

      <div>
        <div className="text-xs text-muted mb-1">Subtareas</div>
        {subs.data?.map((s) => (
          <div key={s.id} className="flex items-center gap-1 py-0.5">
            <IconButton icon={s.status === "done" ? SquareCheck : Square} label="Completar subtarea" className="h-5 w-5" onClick={() => void updateTask(app.db, s.id, { status: s.status === "done" ? "todo" : "done" }).catch(reportError)} />
            <span className={cx("flex-1 truncate text-xs", s.status === "done" && "line-through text-muted")}>{s.title}</span>
            <IconButton icon={X} label="Eliminar subtarea" className="h-5 w-5" onClick={() => void deleteTask(app.db, s.id).catch(reportError)} />
          </div>
        ))}
        <form onSubmit={(e) => { e.preventDefault(); if (sub.trim()) void createTask(app.db, { title: sub.trim(), parent_id: id, project_id: task.project_id }).then(() => setSub("")).catch(reportError); }}>
          <Input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="Añadir subtarea" />
        </form>
      </div>

      <div>
        <div className="text-xs text-muted mb-1 flex items-center gap-1"><Link2 size={12} aria-hidden /> Depende de</div>
        {deps.data?.map((d) => (
          <div key={d.id} className="flex items-center gap-1 py-0.5 text-xs">
            <span className={cx("flex-1 truncate", d.status === "done" ? "line-through text-muted" : "")}>{d.title}</span>
            <IconButton icon={X} label="Quitar dependencia" className="h-5 w-5" onClick={() => void setDependency(app.db, id, d.id, false).catch(reportError)} />
          </div>
        ))}
        <Select value="" onChange={(e) => { if (e.target.value) void setDependency(app.db, id, e.target.value, true).catch(reportError); }} aria-label="Añadir dependencia">
          <option value="">Añadir dependencia…</option>
          {candidates.data?.filter((c) => c.id !== id && !deps.data?.some((d) => d.id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </Select>
        {deps.data?.some((d) => d.status !== "done") && <p className="text-[11px] text-warn mt-1">Bloqueada: hay dependencias sin completar.</p>}
      </div>

      <details className="text-xs">
        <summary className="text-muted cursor-default">Historial ({hist.data?.length ?? 0})</summary>
        <ul className="mt-1 space-y-0.5 text-faint">{hist.data?.map((h, i) => <li key={i}>{relTime(h.created_at)} · {h.change}</li>)}</ul>
      </details>
      <div className="flex items-center gap-2 pt-1 border-t border-line">
        <span className="text-[11px] text-faint flex items-center gap-1"><CalendarDays size={11} aria-hidden />Creada {fmtDate(task.created_at)}</span>
        <Button size="sm" variant="danger" icon={Trash2} className="ml-auto" onClick={() => void remove()}>Eliminar</Button>
      </div>
    </div>
  );
}

