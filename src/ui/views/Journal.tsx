import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Sparkles, Check, X, Lock } from "lucide-react";
import { app } from "../../app";
import { getJournal, saveJournal, saveJournalDraft, journalRange } from "../../core/services/personal";
import { getSetting } from "../../core/services/settings";
import { listTasks } from "../../core/services/tasks";
import { occurrencesBetween } from "../../core/services/events";
import { generate } from "../../ai/assistant";
import { loadAiConfig } from "../../ai/client";
import { needsLocal } from "../../ai/rag";
import type { Privacy } from "../../core/services/documents";
import { addDays, localDate } from "../../core/util";
import { useData } from "../hooks";
import { reportError, useUi } from "../store";
import { Badge, Button, cx, Header, IconButton, Input, Markdown, TextArea } from "../kit";
import { RightPanel } from "../shell";
import { PRIVACY_LABEL } from "./Notes";

export default function Journal() {
  const { route, go } = useUi();
  const date = route.id && /^\d{4}-\d{2}-\d{2}$/.test(route.id) ? route.id : localDate();
  return <Entry key={date} date={date} onDate={(d) => go({ view: "journal", id: d })} />;
}

function Entry({ date, onDate }: { date: string; onDate: (d: string) => void }) {
  const toast = useUi((s) => s.toast);
  const entry = useData(() => getJournal(app.db, date), ["journal"], [date]);
  const privacy = useData(() => getSetting<Privacy>(app.db, "privacy.journal", "private"), ["settings"]);
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  const [drafting, setDrafting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (entry.data !== undefined || !entry.loading) setText((t) => t ?? entry.data?.content ?? ""); }, [entry.data, entry.loading]);
  const change = (v: string) => {
    setText(v); setSaved(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveJournal(app.db, date, v).then(() => setSaved(true)).catch(reportError), 600);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const draft = async () => {
    // Read the policy now (not the possibly-unloaded UI state) so this fails closed.
    const policy = await getSetting<Privacy>(app.db, "privacy.journal", "private");
    if (policy === "excluded") { toast("El diario está excluido de la IA (Configuración → Privacidad)."); return; }
    setDrafting(true);
    try {
      const start = new Date(`${date}T00:00`), end = new Date(start); end.setDate(end.getDate() + 1);
      const done = (await listTasks(app.db, { view: "completed", limit: 200 })).filter((t) => t.completed_at && localDate(new Date(t.completed_at)) === date);
      const occ = await occurrencesBetween(app.db, start, end);
      const data = `Fecha: ${date}\nEventos:\n${occ.map((o) => `- ${o.event.title}`).join("\n") || "(ninguno)"}\nTareas completadas:\n${done.map((t) => `- ${t.title}`).join("\n") || "(ninguna)"}\nNotas del usuario hasta ahora:\n${text ?? ""}`;
      const cfg = await loadAiConfig(app.db);
      const r = await generate(app.db, app.platform, "summary_simple", "Redacta un borrador breve (máx. 150 palabras) de entrada de diario en primera persona a partir de estos datos. No inventes hechos que no aparezcan.", data,
        { requiresLocal: needsLocal(policy, cfg), maxTokens: 400 });
      await saveJournalDraft(app.db, date, r.text.trim());
    } catch (e) { reportError(e); } finally { setDrafting(false); }
  };

  const today = localDate();
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title={<span className="capitalize">{new Date(`${date}T00:00`).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>} sub={saved ? "Guardado" : "Guardando…"}>
        {privacy.data && <Badge tone={privacy.data === "excluded" || privacy.data === "local_only" ? "warn" : "neutral"}><Lock size={10} aria-hidden />{PRIVACY_LABEL[privacy.data]}</Badge>}
        <IconButton icon={ChevronLeft} label="Día anterior" onClick={() => onDate(addDays(date, -1))} />
        <Input type="date" value={date} onChange={(e) => e.target.value && onDate(e.target.value)} className="w-36" aria-label="Fecha" />
        <IconButton icon={ChevronRight} label="Día siguiente" disabled={date >= today} onClick={() => onDate(addDays(date, 1))} />
        {date !== today && <Button size="sm" onClick={() => onDate(today)}>Hoy</Button>}
        <Button size="sm" icon={Sparkles} disabled={drafting || !privacy.data || privacy.data === "excluded"} onClick={() => void draft()}>{drafting ? "Generando…" : "Borrador con IA"}</Button>
      </Header>
      <div className="flex-1 overflow-auto">
        <div className="max-w-[760px] mx-auto px-6 py-4 space-y-3">
          {entry.data?.ai_draft && (
            <div className="rounded-z border border-accent/40 bg-surface p-3">
              <div className="flex items-center gap-2 mb-1 text-[11px] text-accent"><Sparkles size={12} aria-hidden />Borrador generado por IA, separado de lo que has escrito</div>
              <Markdown text={entry.data.ai_draft} className="text-[13px] text-muted" />
              <div className="flex gap-1.5 mt-2">
                <Button size="sm" icon={Check} onClick={() => { change(`${text ?? ""}${text ? "\n\n" : ""}${entry.data!.ai_draft}`); void saveJournalDraft(app.db, date, null).catch(reportError); }}>Añadir a mi entrada</Button>
                <Button size="sm" variant="ghost" icon={X} onClick={() => void saveJournalDraft(app.db, date, null).catch(reportError)}>Descartar</Button>
              </div>
            </div>
          )}
          <TextArea value={text ?? ""} onChange={(e) => change(e.target.value)} rows={22} placeholder="¿Qué ha pasado hoy? ¿Cómo te sientes? ¿Qué has aprendido?" aria-label="Entrada del diario" className="border-transparent bg-transparent text-[14px] leading-relaxed px-0 resize-none min-h-[60vh]" />
        </div>
      </div>
      <RightPanel><RecentEntries date={date} onDate={onDate} /></RightPanel>
    </div>
  );
}

function RecentEntries({ date, onDate }: { date: string; onDate: (d: string) => void }) {
  const list = useData(() => journalRange(app.db, addDays(localDate(), -60), localDate()), ["journal"]);
  return (
    <div className="p-3">
      <h3 className="text-[11px] uppercase tracking-wider text-faint mb-1.5">Últimas entradas</h3>
      {[...(list.data ?? [])].reverse().filter((e) => e.content.trim()).map((e) => (
        <button key={e.date} type="button" onClick={() => onDate(e.date)} className={cx("block w-full text-left py-1 text-xs", e.date === date ? "text-fg" : "text-muted hover:text-fg")}>
          <span className="text-faint mr-2">{e.date}</span><span className="line-clamp-1">{e.content.split("\n")[0]}</span>
        </button>
      ))}
      {!list.data?.some((e) => e.content.trim()) && <p className="text-xs text-faint">Aún no has escrito entradas.</p>}
    </div>
  );
}
