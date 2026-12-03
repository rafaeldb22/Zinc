import { useState } from "react";
import { Brain as BrainIcon, Check, X, Trash2, Plus, Sparkles, Link2, FileQuestion, Unlink } from "lucide-react";
import { app } from "../../app";
import { pendingSuggestions, setRelationStatus } from "../../core/services/relations";
import { listMemories, saveMemory, setMemoryStatus, deleteMemory, memoryConflicts, listEntities, deleteEntity, MEMORY_CATEGORY_LABEL, ENTITY_LABEL, type MemoryCategory } from "../../core/services/personal";
import { createDoc } from "../../core/services/documents";
import { useData } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Empty, Header, IconButton, Input, Segmented, Select, relTime } from "../kit";
import { refLabels } from "../refs";

type Tab = "suggestions" | "memory" | "concepts" | "loose";

export default function Brain() {
  const [tab, setTab] = useState<Tab>("suggestions");
  const counts = useData(async () => {
    const q = async (sql: string) => (await app.db.query<{ n: number }>(sql))[0]?.n ?? 0;
    return {
      docs: await q("SELECT count(*) AS n FROM documents WHERE archived = 0"),
      relations: await q("SELECT count(*) AS n FROM relations WHERE status = 'accepted'"),
      suggestions: await q("SELECT count(*) AS n FROM relations WHERE status = 'suggested'"),
      memories: await q("SELECT count(*) AS n FROM memories WHERE status IN ('active','proposed')"),
      concepts: await q("SELECT count(*) AS n FROM entities"),
    };
  }, ["documents", "relations", "memories"]);
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Segundo cerebro" sub={counts.data ? `${counts.data.docs} documentos · ${counts.data.relations} conexiones · ${counts.data.concepts} conceptos · ${counts.data.memories} memorias` : undefined}>
        <Segmented value={tab} onChange={setTab} options={[
          { value: "suggestions", label: `Sugerencias${counts.data?.suggestions ? ` (${counts.data.suggestions})` : ""}` },
          { value: "memory", label: "Memoria" }, { value: "concepts", label: "Conceptos" }, { value: "loose", label: "Cabos sueltos" },
        ]} />
      </Header>
      <div className="flex-1 overflow-auto p-4 w-full max-w-4xl mx-auto">
        {tab === "suggestions" && <Suggestions />}
        {tab === "memory" && <MemoryPanel />}
        {tab === "concepts" && <Concepts />}
        {tab === "loose" && <LooseEnds />}
      </div>
    </div>
  );
}

function Suggestions() {
  const s = useData(async () => {
    const list = await pendingSuggestions(app.db, 200);
    const labels = await refLabels(app.db, list.flatMap((r) => [r.src, r.dst]));
    return list.map((r) => ({ ...r, srcLabel: labels.get(r.src)!, dstLabel: labels.get(r.dst)! }));
  }, ["relations", "documents"]);
  const decideAll = async (status: "accepted" | "rejected") => {
    if (!s.data?.length || !(await confirmDialog(`¿${status === "accepted" ? "Aceptar" : "Rechazar"} las ${s.data.length} sugerencias?`, { danger: status === "rejected" }))) return;
    try { for (const r of s.data) await setRelationStatus(app.db, r.id, status); } catch (e) { reportError(e); }
  };
  if (!s.data?.length) return <Empty icon={Sparkles} title="No hay conexiones sugeridas pendientes">Zinc propone relaciones al detectar menciones entre documentos, similitud semántica (si activas embeddings) o conceptos extraídos por la IA. Nunca se aceptan solas.</Empty>;
  return (
    <div className="space-y-2">
      <div className="flex gap-2"><Button size="sm" icon={Check} onClick={() => void decideAll("accepted")}>Aceptar todas</Button><Button size="sm" icon={X} onClick={() => void decideAll("rejected")}>Rechazar todas</Button></div>
      {s.data.map((r) => (
        <div key={r.id} className="flex items-center gap-2 rounded-z border border-line bg-surface px-3 py-2 text-[13px]">
          <button type="button" className="truncate hover:text-accent" onClick={() => openRef(r.src)}>{r.srcLabel}</button>
          <Link2 size={12} className="text-faint shrink-0" aria-hidden />
          <button type="button" className="truncate hover:text-accent" onClick={() => openRef(r.dst)}>{r.dstLabel}</button>
          <span className="flex-1 min-w-0 truncate text-[11px] text-faint" title={r.justification ?? ""}>{r.justification}</span>
          {r.confidence !== null && <Badge>{Math.round(r.confidence * 100)} %</Badge>}
          <Badge tone="accent">{r.origin === "ai" ? "IA" : r.origin === "system" ? "local" : r.origin}</Badge>
          <IconButton icon={Check} label="Aceptar" onClick={() => void setRelationStatus(app.db, r.id, "accepted").catch(reportError)} />
          <IconButton icon={X} label="Rechazar" onClick={() => void setRelationStatus(app.db, r.id, "rejected").catch(reportError)} />
        </div>
      ))}
    </div>
  );
}

function MemoryPanel() {
  const mem = useData(() => listMemories(app.db, true), ["memories"]);
  const conflicts = useData(() => memoryConflicts(app.db), ["memories"]);
  const [text, setText] = useState("");
  const [cat, setCat] = useState<MemoryCategory>("preference");
  const proposed = mem.data?.filter((m) => m.status === "proposed") ?? [];
  const active = mem.data?.filter((m) => m.status === "active") ?? [];
  const inactive = mem.data?.filter((m) => m.status === "disabled" || m.status === "superseded") ?? [];
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted">La memoria estructurada da contexto al asistente (preferencias, decisiones, datos útiles). Las memorias propuestas por la IA no se usan hasta que las apruebas. Puedes desactivarlas o borrarlas en cualquier momento.</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void saveMemory(app.db, { content: text.trim(), category: cat }).then(() => setText("")).catch(reportError); }}>
        <Select value={cat} onChange={(e) => setCat(e.target.value as MemoryCategory)} className="w-40">{Object.entries(MEMORY_CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Algo que el asistente debería recordar…" />
        <Button type="submit" icon={Plus}>Añadir</Button>
      </form>
      {!!conflicts.data?.length && (
        <section><h3 className="text-xs text-warn mb-1">Posibles contradicciones</h3>
          {conflicts.data.map(([a, b]) => <div key={a.id + b.id} className="text-xs text-muted border-l-2 border-warn pl-2 py-1">«{a.content}» ↔ «{b.content}»</div>)}
        </section>
      )}
      {!!proposed.length && (
        <section><h3 className="text-xs text-muted mb-1">Propuestas por la IA</h3>
          {proposed.map((m) => (
            <div key={m.id} className="flex items-center gap-2 py-1 text-[13px]">
              <Badge>{MEMORY_CATEGORY_LABEL[m.category]}</Badge><span className="flex-1">{m.content}</span>
              <IconButton icon={Check} label="Aprobar" onClick={() => void setMemoryStatus(app.db, m.id, "active").catch(reportError)} />
              <IconButton icon={X} label="Descartar" onClick={() => void deleteMemory(app.db, m.id).catch(reportError)} />
            </div>
          ))}
        </section>
      )}
      <section><h3 className="text-xs text-muted mb-1">Activas ({active.length})</h3>
        {!active.length ? <p className="text-xs text-faint">Ninguna.</p> : active.map((m) => (
          <div key={m.id} className="group flex items-center gap-2 py-1 text-[13px]">
            <Badge>{MEMORY_CATEGORY_LABEL[m.category]}</Badge><span className="flex-1">{m.content}</span>
            {m.expires_at && <span className="text-[11px] text-faint">caduca {relTime(m.expires_at)}</span>}
            <Button size="sm" variant="ghost" onClick={() => void setMemoryStatus(app.db, m.id, "disabled").catch(reportError)}>Desactivar</Button>
            <IconButton icon={Trash2} label="Eliminar" onClick={() => void deleteMemory(app.db, m.id).catch(reportError)} />
          </div>
        ))}
      </section>
      {!!inactive.length && (
        <details><summary className="text-xs text-muted cursor-default">Inactivas ({inactive.length})</summary>
          {inactive.map((m) => (
            <div key={m.id} className="flex items-center gap-2 py-1 text-[13px] text-muted">
              <Badge>{m.status === "superseded" ? "Sustituida" : "Desactivada"}</Badge><span className="flex-1">{m.content}</span>
              {m.status === "disabled" && <Button size="sm" variant="ghost" onClick={() => void setMemoryStatus(app.db, m.id, "active").catch(reportError)}>Reactivar</Button>}
              <IconButton icon={Trash2} label="Eliminar" onClick={() => void deleteMemory(app.db, m.id).catch(reportError)} />
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function Concepts() {
  const ents = useData(async () => {
    const list = await listEntities(app.db);
    const counts = new Map((await app.db.query<{ r: string; n: number }>("SELECT dst AS r, count(*) AS n FROM relations WHERE dst LIKE 'entity:%' AND status <> 'rejected' GROUP BY dst")).map((x) => [x.r, x.n]));
    return list.map((e) => ({ ...e, n: counts.get(`entity:${e.id}`) ?? 0 })).sort((a, b) => b.n - a.n);
  }, ["relations", "documents"]);
  const go = useUi((s) => s.go);
  if (!ents.data?.length) return <Empty icon={BrainIcon} title="Sin conceptos todavía">Los conceptos aparecen al analizar documentos con IA o al confirmar conexiones sugeridas.</Empty>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {ents.data.map((e) => (
        <span key={e.id} className="group inline-flex items-center gap-1 rounded-z border border-line bg-surface pl-2 text-[13px]">
          <button type="button" onClick={() => go({ view: "graph", id: `entity:${e.id}` })} className="hover:text-accent" title={`${ENTITY_LABEL[e.type]} · ${e.origin}`}>{e.name}</button>
          <span className="text-[11px] text-faint">{e.n}</span>
          <button type="button" aria-label={`Eliminar ${e.name}`} className="px-1 text-faint opacity-0 group-hover:opacity-100 hover:text-danger" onClick={async () => { if (await confirmDialog(`¿Eliminar el concepto «${e.name}» y sus relaciones?`)) await deleteEntity(app.db, e.id).catch(reportError); }}>×</button>
        </span>
      ))}
    </div>
  );
}

function LooseEnds() {
  const go = useUi((s) => s.go);
  const data = useData(async () => ({
    missing: await app.db.query<{ title: string; n: number; src: string }>("SELECT substr(dst, 9) AS title, count(*) AS n, min(src) AS src FROM relations WHERE dst LIKE 'missing:%' GROUP BY dst ORDER BY n DESC LIMIT 100"),
    orphans: await app.db.query<{ id: string; title: string }>(`SELECT id, title FROM documents d WHERE archived = 0 AND kind IN ('note','idea')
      AND NOT EXISTS (SELECT 1 FROM relations r WHERE (r.src = 'doc:' || d.id OR r.dst = 'doc:' || d.id) AND r.status = 'accepted')
      AND NOT EXISTS (SELECT 1 FROM taggings g WHERE g.ref = 'doc:' || d.id) ORDER BY updated_at DESC LIMIT 100`),
    errors: await app.db.query<{ id: string; title: string; status_detail: string | null }>("SELECT id, title, status_detail FROM documents WHERE status = 'error' LIMIT 100"),
  }), ["documents", "relations", "tags"]);
  const create = async (title: string) => { try { const d = await createDoc(app.db, { title }); go({ view: "notes", id: d.id }); } catch (e) { reportError(e); } };
  return (
    <div className="space-y-5">
      <section><h3 className="text-xs text-muted mb-1 flex items-center gap-1"><FileQuestion size={12} aria-hidden />Enlaces a notas que no existen ({data.data?.missing.length ?? 0})</h3>
        {data.data?.missing.map((m) => <div key={m.title} className="flex items-center gap-2 py-0.5 text-[13px]"><span className="flex-1 truncate">{m.title}</span><span className="text-[11px] text-faint">{m.n} enlaces</span><Button size="sm" icon={Plus} onClick={() => void create(m.title)}>Crear nota</Button></div>)}
        {!data.data?.missing.length && <p className="text-xs text-faint">Todos los [[enlaces]] apuntan a notas existentes.</p>}
      </section>
      <section><h3 className="text-xs text-muted mb-1 flex items-center gap-1"><Unlink size={12} aria-hidden />Notas sin conexiones ni etiquetas ({data.data?.orphans.length ?? 0})</h3>
        <div className="flex flex-wrap gap-1.5">{data.data?.orphans.map((o) => <button key={o.id} type="button" onClick={() => openRef(`doc:${o.id}`)} className="rounded-z border border-line px-2 py-0.5 text-xs hover:text-accent">{o.title}</button>)}</div>
        {!data.data?.orphans.length && <p className="text-xs text-faint">Ninguna.</p>}
      </section>
      {!!data.data?.errors.length && (
        <section><h3 className={cx("text-xs mb-1 text-danger")}>Documentos con errores de procesamiento</h3>
          {data.data.errors.map((d) => <button key={d.id} type="button" onClick={() => openRef(`doc:${d.id}`)} className="block text-left text-[13px] py-0.5 hover:text-accent">{d.title} <span className="text-[11px] text-faint">· {d.status_detail}</span></button>)}
        </section>
      )}
    </div>
  );
}
