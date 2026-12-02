import { useState } from "react";
import { Target, Plus, Trash2, Check, Square, SquareCheck, X } from "lucide-react";
import { app } from "../../app";
import { listGoals, getGoal, saveGoal, deleteGoal, goalProgress, milestones, addMilestone, toggleMilestone, deleteMilestone, reviews, addReview, HORIZON_LABEL, type Goal, type Horizon } from "../../core/services/goals";
import { useData } from "../hooks";
import { reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Empty, Field, Header, IconButton, Input, Modal, Segmented, Select, TextArea, fmtDate, relTime } from "../kit";
import { RightPanel } from "../shell";

const STATUS_LABEL: Record<Goal["status"], string> = { active: "Activo", achieved: "Conseguido", abandoned: "Abandonado" };

export default function Goals() {
  const { route, go } = useUi();
  const [status, setStatus] = useState<Goal["status"]>("active");
  const [creating, setCreating] = useState(false);
  const goals = useData(async () => Promise.all((await listGoals(app.db, status)).map(async (g) => ({ g, progress: goalProgress(g, await milestones(app.db, g.id)) }))), ["goals"], [status]);
  const byHorizon = (h: Horizon) => goals.data?.filter((x) => x.g.horizon === h) ?? [];
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Objetivos">
        <Segmented value={status} onChange={setStatus} options={[{ value: "active", label: "Activos" }, { value: "achieved", label: "Conseguidos" }, { value: "abandoned", label: "Abandonados" }]} />
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Objetivo</Button>
      </Header>
      <div className="flex-1 overflow-auto p-4">
        {!goals.data?.length ? <Empty icon={Target} title="Sin objetivos en esta vista" action={status === "active" && <Button icon={Plus} onClick={() => setCreating(true)}>Definir un objetivo</Button>}>El progreso se calcula solo con datos verificables: valores medidos o hitos completados.</Empty> : (
          <div className="grid grid-cols-3 gap-4">
            {(["short", "medium", "long"] as Horizon[]).map((h) => (
              <section key={h}>
                <h3 className="text-xs text-muted mb-2">{HORIZON_LABEL[h]}</h3>
                <div className="space-y-2">
                  {byHorizon(h).map(({ g, progress }) => (
                    <button key={g.id} type="button" onClick={() => go({ view: "goals", id: g.id })} className={cx("block w-full text-left rounded-z border bg-surface p-3 hover:border-accent/50", route.id === g.id ? "border-accent" : "border-line")}>
                      <div className="font-medium">{g.title}</div>
                      {progress === null ? <div className="text-[11px] text-faint mt-1">Sin datos para medir el progreso</div> : (
                        <>
                          <div className="mt-2 h-1 rounded bg-surface-2 overflow-hidden"><div className="h-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
                          <div className="text-[11px] text-faint mt-1">{Math.round(progress * 100)} %{g.kind === "quantitative" ? ` · ${g.current_value ?? 0}/${g.target_value} ${g.metric_unit ?? ""}` : ""}</div>
                        </>
                      )}
                      {g.target_date && <div className="text-[11px] text-faint">Fecha objetivo: {fmtDate(g.target_date)}</div>}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
      {creating && <GoalModal onClose={() => setCreating(false)} onSaved={(g) => go({ view: "goals", id: g.id })} />}
      {route.id && <RightPanel><GoalDetail key={route.id} id={route.id} onClose={() => go({ view: "goals" })} /></RightPanel>}
    </div>
  );
}

function GoalModal({ goal, onClose, onSaved }: { goal?: Goal; onClose: () => void; onSaved?: (g: Goal) => void }) {
  const [g, setG] = useState<Partial<Goal>>(goal ?? { horizon: "medium", kind: "qualitative" });
  const save = async () => { try { const r = await saveGoal(app.db, { ...g, title: g.title ?? "" }); onClose(); onSaved?.(r); } catch (e) { reportError(e); } };
  return (
    <Modal open title={goal ? "Editar objetivo" : "Nuevo objetivo"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!g.title?.trim()} onClick={() => void save()}>Guardar</Button></>}>
      <div className="space-y-3">
        <Field label="Objetivo"><Input autoFocus value={g.title ?? ""} onChange={(e) => setG({ ...g, title: e.target.value })} /></Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Horizonte"><Select value={g.horizon} onChange={(e) => setG({ ...g, horizon: e.target.value as Horizon })}>{Object.entries(HORIZON_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Tipo"><Select value={g.kind} onChange={(e) => setG({ ...g, kind: e.target.value as Goal["kind"] })}><option value="qualitative">Cualitativo (hitos)</option><option value="quantitative">Cuantitativo (métrica)</option></Select></Field>
          <Field label="Fecha objetivo"><Input type="date" value={g.target_date ?? ""} onChange={(e) => setG({ ...g, target_date: e.target.value || null })} /></Field>
        </div>
        {g.kind === "quantitative" && (
          <div className="grid grid-cols-3 gap-2">
            <Field label="Valor actual"><Input type="number" value={g.current_value ?? ""} onChange={(e) => setG({ ...g, current_value: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
            <Field label="Valor objetivo"><Input type="number" value={g.target_value ?? ""} onChange={(e) => setG({ ...g, target_value: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
            <Field label="Unidad"><Input value={g.metric_unit ?? ""} placeholder="km, páginas, €…" onChange={(e) => setG({ ...g, metric_unit: e.target.value || null })} /></Field>
          </div>
        )}
        {goal && <Field label="Estado"><Select value={g.status} onChange={(e) => setG({ ...g, status: e.target.value as Goal["status"] })}>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>}
        <Field label="Descripción y motivación"><TextArea rows={3} value={g.description ?? ""} onChange={(e) => setG({ ...g, description: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function GoalDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const g = useData(() => getGoal(app.db, id), ["goals"], [id]);
  const ms = useData(() => milestones(app.db, id), ["goals"], [id]);
  const rv = useData(() => reviews(app.db, id), ["goals"], [id]);
  const [m, setM] = useState("");
  const [note, setNote] = useState("");
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  if (!g.data) return null;
  const goal = g.data;
  const progress = ms.data ? goalProgress(goal, ms.data) : null;
  return (
    <div className="p-3 space-y-3 text-[13px]">
      <div className="flex items-start gap-1"><div className="flex-1 font-semibold">{goal.title}</div><IconButton icon={X} label="Cerrar" onClick={onClose} /></div>
      <div className="flex flex-wrap gap-1"><Badge>{HORIZON_LABEL[goal.horizon]}</Badge><Badge tone={goal.status === "achieved" ? "ok" : "neutral"}>{STATUS_LABEL[goal.status]}</Badge>{progress !== null && <Badge tone="accent">{Math.round(progress * 100)} %</Badge>}</div>
      {goal.description && <p className="text-xs text-muted whitespace-pre-wrap">{goal.description}</p>}
      <div className="flex gap-1.5">
        <Button size="sm" onClick={() => setEditing(true)}>Editar</Button>
        {goal.status === "active" && <Button size="sm" icon={Check} onClick={() => void saveGoal(app.db, { ...goal, status: "achieved" }).catch(reportError)}>Conseguido</Button>}
        <Button size="sm" variant="danger" icon={Trash2} onClick={async () => { if (await confirmDialog(`¿Eliminar el objetivo «${goal.title}»?`)) { await deleteGoal(app.db, id).catch(reportError); onClose(); } }}>Eliminar</Button>
      </div>
      <section>
        <h4 className="text-xs text-muted mb-1">Hitos</h4>
        {ms.data?.map((x) => (
          <div key={x.id} className="flex items-center gap-1 py-0.5">
            <IconButton icon={x.done ? SquareCheck : Square} label="Completar hito" className="h-5 w-5" onClick={() => void toggleMilestone(app.db, x.id, !x.done).catch(reportError)} />
            <span className={cx("flex-1 text-xs", !!x.done && "line-through text-muted")}>{x.title}</span>
            <IconButton icon={X} label="Eliminar hito" className="h-5 w-5" onClick={() => void deleteMilestone(app.db, x.id).catch(reportError)} />
          </div>
        ))}
        <form onSubmit={(e) => { e.preventDefault(); if (m.trim()) void addMilestone(app.db, id, m.trim()).then(() => setM("")).catch(reportError); }}><Input value={m} onChange={(e) => setM(e.target.value)} placeholder="Añadir hito" /></form>
      </section>
      <section>
        <h4 className="text-xs text-muted mb-1">Revisiones</h4>
        <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); if (note.trim() || value) void addReview(app.db, id, note.trim(), value === "" ? null : Number(value)).then(() => { setNote(""); setValue(""); }).catch(reportError); }}>
          <TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="¿Cómo va? ¿Qué has aprendido?" />
          {goal.kind === "quantitative" && <Input type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder={`Nuevo valor (${goal.metric_unit ?? "unidades"})`} />}
          <Button size="sm" type="submit">Registrar revisión</Button>
        </form>
        <ul className="mt-2 space-y-1.5">{rv.data?.map((r) => <li key={r.id} className="text-xs"><span className="text-faint">{relTime(r.created_at)}{r.value !== null ? ` · valor ${r.value}` : ""}</span><p className="text-muted whitespace-pre-wrap">{r.note}</p></li>)}</ul>
      </section>
      {editing && <GoalModal goal={goal} onClose={() => setEditing(false)} />}
    </div>
  );
}
