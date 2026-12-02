import { app } from "../../app";
import { PROVIDER_NAME, type ProviderId } from "../../ai/types";
import { addDays, localDate } from "../../core/util";
import { useData } from "../hooks";
import { Header } from "../kit";

interface Bar { label: string; value: number; hint?: string }

function Bars({ data, unit = "" }: { data: Bar[]; unit?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="flex items-end gap-1 h-36" role="img" aria-label={data.map((d) => `${d.label}: ${d.value}${unit}`).join(", ")}>
      {data.map((d) => (
        <div key={d.label} className="flex-1 min-w-0 flex flex-col items-center gap-1 h-full justify-end" title={`${d.hint ?? d.label}: ${d.value}${unit}`}>
          <span className="text-[10px] text-faint">{d.value || ""}</span>
          <div className="w-full max-w-[28px] rounded-t-[2px] bg-accent/80" style={{ height: `${(d.value / max) * 100}%`, minHeight: d.value ? 2 : 0 }} />
          <span className="text-[10px] text-faint truncate w-full text-center">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

function Card({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return <section className={`rounded-z border border-line bg-surface p-3 ${wide ? "col-span-2" : ""}`}><h2 className="text-xs font-semibold text-muted mb-3">{title}</h2>{children}</section>;
}

export default function Stats() {
  const d = useData(async () => {
    const q = async (sql: string, p: (string | number)[] = []) => (await app.db.query<{ n: number }>(sql, p))[0]?.n ?? 0;
    const today = localDate();
    const weeks = Array.from({ length: 8 }, (_, i) => addDays(today, -7 * (7 - i)));
    const done = await Promise.all(weeks.map((w) => q("SELECT count(*) AS n FROM tasks WHERE status = 'done' AND substr(completed_at,1,10) >= ? AND substr(completed_at,1,10) < ?", [w, addDays(w, 7)])));
    const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
    const docs = await Promise.all(days.map((x) => q("SELECT count(*) AS n FROM documents WHERE substr(created_at,1,10) = ?", [x])));
    const byKind = await app.db.query<{ kind: string; n: number }>("SELECT kind, count(*) AS n FROM documents WHERE archived = 0 GROUP BY kind ORDER BY n DESC");
    const ai = await app.db.query<{ provider: string; n: number; usd: number }>("SELECT provider, count(*) AS n, sum(cost_usd) AS usd FROM ai_usage WHERE created_at >= date('now','-30 days') GROUP BY provider");
    return {
      totals: {
        docs: await q("SELECT count(*) AS n FROM documents WHERE archived = 0"), notes: await q("SELECT count(*) AS n FROM documents WHERE kind = 'note' AND archived = 0"),
        links: await q("SELECT count(*) AS n FROM relations WHERE status = 'accepted'"), tags: await q("SELECT count(*) AS n FROM tags"),
        open: await q("SELECT count(*) AS n FROM tasks WHERE status NOT IN ('done','cancelled')"), doneTotal: await q("SELECT count(*) AS n FROM tasks WHERE status = 'done'"),
        projects: await q("SELECT count(*) AS n FROM projects WHERE status = 'active'"), journal: await q("SELECT count(*) AS n FROM journal_entries WHERE trim(content) <> ''"),
        orphans: await q("SELECT count(*) AS n FROM documents d WHERE archived = 0 AND NOT EXISTS (SELECT 1 FROM relations r WHERE (r.src = 'doc:'||d.id OR r.dst = 'doc:'||d.id) AND r.status = 'accepted')"),
      },
      done: weeks.map((w, i) => ({ label: w.slice(5), value: done[i]!, hint: `Semana del ${w}` })),
      docs: days.map((x, i) => ({ label: x.slice(8), value: docs[i]!, hint: x })),
      byKind, ai,
    };
  }, ["documents", "tasks", "relations", "ai", "journal", "projects"]);
  const t = d.data?.totals;
  const stats: [string, number | undefined][] = [["Documentos", t?.docs], ["Notas", t?.notes], ["Conexiones", t?.links], ["Etiquetas", t?.tags], ["Tareas abiertas", t?.open], ["Tareas completadas", t?.doneTotal], ["Proyectos activos", t?.projects], ["Entradas de diario", t?.journal], ["Documentos sin conexiones", t?.orphans]];
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Estadísticas" sub="Calculadas localmente a partir de tus datos" />
      <div className="flex-1 overflow-auto p-4">
        <div className="grid grid-cols-2 gap-3 max-w-5xl">
          <div className="col-span-2 grid grid-cols-3 md:grid-cols-5 gap-2">
            {stats.map(([l, v]) => <div key={l} className="rounded-z border border-line bg-surface px-3 py-2"><div className="text-[18px] font-semibold tabular-nums">{v ?? "—"}</div><div className="text-[11px] text-muted">{l}</div></div>)}
          </div>
          <Card title="Tareas completadas por semana">{d.data && <Bars data={d.data.done} />}</Card>
          <Card title="Documentos creados (últimos 14 días)">{d.data && <Bars data={d.data.docs} />}</Card>
          <Card title="Biblioteca por tipo">
            {d.data?.byKind.map((k) => <div key={k.kind} className="flex items-center gap-2 py-0.5 text-[13px]"><span className="w-24 text-muted">{k.kind}</span><div className="flex-1 h-1.5 rounded bg-surface-2 overflow-hidden"><div className="h-full bg-accent/80" style={{ width: `${(k.n / Math.max(1, t?.docs ?? 1)) * 100}%` }} /></div><span className="w-10 text-right text-[11px] tabular-nums">{k.n}</span></div>)}
            {!d.data?.byKind.length && <p className="text-xs text-faint">Sin documentos.</p>}
          </Card>
          <Card title="Uso de IA (30 días)">
            {d.data?.ai.length ? d.data.ai.map((a) => <div key={a.provider} className="flex justify-between py-0.5 text-[13px]"><span>{PROVIDER_NAME[a.provider as ProviderId] ?? a.provider}</span><span className="text-muted tabular-nums">{a.n} llamadas · {a.usd.toFixed(4)} USD</span></div>) : <p className="text-xs text-faint">Sin llamadas a IA.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
