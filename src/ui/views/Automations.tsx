import { useState } from "react";
import { Workflow, Play, ChevronDown, ChevronRight } from "lucide-react";
import { app } from "../../app";
import { listAutomations, updateAutomation, runAutomation, runHistory, type Automation, type Schedule } from "../../automations/engine";
import { useData } from "../hooks";
import { isPrincipal } from "../../core/stateSync";
import { reportError, useUi } from "../store";
import { Badge, Button, Empty, Header, Input, Markdown, Select, Toggle, fmtDate, relTime } from "../kit";

const DESCRIPTION: Record<string, string> = {
  morning_summary: "Agenda del día, tareas prioritarias, vencidas y proyectos que requieren atención.",
  evening_summary: "Lo completado hoy, lo pendiente y la agenda de mañana.",
  weekly_review: "Balance de la semana: tareas, objetivos, proyectos y diario.",
  doc_organize: "Analiza documentos nuevos: menciones, conexiones y (si lo permites) clasificación con IA.",
  task_detection: "Busca posibles tareas en tus documentos recientes y las envía a la Bandeja para que decidas.",
  memory_maintenance: "Detecta memorias caducadas o contradictorias para revisarlas.",
  backup: "Copia de seguridad automática con retención configurable.",
  integrations_sync: "Sincroniza carpetas, Oganesson, Obsidian y calendarios ICS conectados.",
};
const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export default function Automations() {
  const list = useData(() => listAutomations(app.db), ["automations"]);
  const principal = useData(() => isPrincipal(app.db), ["settings"]);
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Automatizaciones" sub="Se ejecutan en este equipo mientras Zinc está abierto (o en la bandeja). Al abrir Zinc se recuperan las ejecuciones perdidas recientes." />
      <div className="flex-1 overflow-auto p-4 space-y-2 max-w-4xl">
        {principal.data === false && (
          <p role="status" className="rounded-z border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
            Este equipo no es el principal: los resúmenes y revisiones los hace primero el principal y aquí aparecen su resultado. Si el principal no lo ha hecho a los 10 minutos de su hora (apagado o sin red), se ejecuta aquí. Las tareas en segundo plano (organizador) solo corren en el principal. Puedes cambiarlo en Configuración → Sincronización.
          </p>
        )}
        {!list.data?.length ? <Empty icon={Workflow} title="Sin automatizaciones" /> : list.data.map((a) => <AutomationCard key={a.id} a={a} />)}
      </div>
    </div>
  );
}

function AutomationCard({ a }: { a: Automation }) {
  const toast = useUi((s) => s.toast);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const s = JSON.parse(a.schedule) as Schedule;
  const runs = useData(() => (open ? runHistory(app.db, a.id, 20) : Promise.resolve([])), ["automations"], [open, a.id]);
  const upd = (p: Parameters<typeof updateAutomation>[2]) => void updateAutomation(app.db, a.id, p).catch(reportError);
  const run = async () => {
    setBusy(true);
    try { await runAutomation(app.db, app.platform, a, null); toast(`«${a.name}» ejecutada`, "success"); setOpen(true); } catch (e) { reportError(e); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-z border border-line bg-surface">
      <div className="flex items-center gap-3 p-3">
        <button type="button" aria-expanded={open} aria-label={open ? "Plegar" : "Desplegar"} onClick={() => setOpen(!open)} className="text-faint hover:text-fg">{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2"><span className="font-medium">{a.name}</span>{a.enabled ? <Badge tone="ok">Activa</Badge> : <Badge>Desactivada</Badge>}{!!a.allow_ai && <Badge tone="accent">IA</Badge>}</div>
          <p className="text-xs text-muted">{DESCRIPTION[a.kind] ?? a.kind}</p>
          <p className="text-[11px] text-faint">{a.last_run_at ? `Última: ${relTime(a.last_run_at)}` : "Nunca ejecutada"}{a.enabled && a.next_run_at ? ` · Próxima: ${fmtDate(a.next_run_at, true)}` : ""}</p>
        </div>
        <Toggle checked={!!a.enabled} onChange={(v) => upd({ enabled: v })} label="Activa" />
        <Button size="sm" icon={Play} disabled={busy} onClick={() => void run()}>{busy ? "Ejecutando…" : "Ejecutar ahora"}</Button>
      </div>
      {open && (
        <div className="border-t border-line p-3 space-y-3">
          <div className="flex flex-wrap items-end gap-3 text-xs">
            <label className="flex flex-col gap-1 text-muted">Programación
              <Select value={s.type} className="w-36" onChange={(e) => {
                const t = e.target.value as Schedule["type"];
                upd({ schedule: t === "daily" ? { type: "daily", time: "08:00" } : t === "weekly" ? { type: "weekly", day: 1, time: "09:00" } : t === "interval" ? { type: "interval", minutes: 60 } : { type: "manual" } });
              }}><option value="daily">Diaria</option><option value="weekly">Semanal</option><option value="interval">Cada X minutos</option><option value="manual">Solo manual</option></Select>
            </label>
            {s.type === "weekly" && <label className="flex flex-col gap-1 text-muted">Día<Select value={s.day} className="w-32" onChange={(e) => upd({ schedule: { ...s, day: Number(e.target.value) } })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select></label>}
            {(s.type === "daily" || s.type === "weekly") && <label className="flex flex-col gap-1 text-muted">Hora<Input type="time" value={s.time} className="w-28" onChange={(e) => e.target.value && upd({ schedule: { ...s, time: e.target.value } })} /></label>}
            {s.type === "daily" && <Toggle checked={!!s.night} onChange={(v) => upd({ schedule: { ...s, night: v } })} label={<span title="Si Zinc estaba cerrado a su hora, no se recupera al abrirlo">Solo de noche</span>} />}
            {s.type === "interval" && <label className="flex flex-col gap-1 text-muted">Minutos<Input type="number" min={5} defaultValue={s.minutes} className="w-24" onBlur={(e) => upd({ schedule: { type: "interval", minutes: Math.max(5, Number(e.target.value) || 60) } })} /></label>}
            <Toggle checked={!!a.allow_ai} onChange={(v) => upd({ allowAi: v })} label="Permitir IA" />
            {!!a.allow_ai && <label className="flex flex-col gap-1 text-muted">Presupuesto por ejecución (USD)<Input type="number" min={0} step={0.01} defaultValue={a.budget_usd} className="w-28" onBlur={(e) => upd({ budgetUsd: Math.max(0, Number(e.target.value) || 0) })} /></label>}
          </div>
          {!!a.allow_ai && <p className="text-[11px] text-faint">Con presupuesto 0 solo se usan proveedores gratuitos (Ollama o Gemini gratuito). La IA solo añade un párrafo de recomendación; el informe se genera siempre con tus datos locales.</p>}
          <div>
            <h4 className="text-xs text-muted mb-1">Historial</h4>
            {!runs.data?.length ? <p className="text-xs text-faint">Sin ejecuciones.</p> : runs.data.map((r) => (
              <details key={r.id} className="border-t border-line py-1.5">
                <summary className="text-xs cursor-default"><Badge tone={r.status === "ok" ? "ok" : r.status === "error" ? "danger" : "neutral"}>{r.status}</Badge> <span className="text-faint ml-1">{fmtDate(r.started_at, true)}</span></summary>
                {r.error && <p className="text-xs text-danger mt-1">{r.error}</p>}
                {r.output && <Markdown text={r.output} className="text-[13px] mt-1" />}
              </details>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
