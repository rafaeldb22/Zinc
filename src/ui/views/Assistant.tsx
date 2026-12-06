import { useEffect, useRef, useState } from "react";
import { Bot, Plus, Send, Trash2, Copy, NotebookPen, SquareCheck, Check, X, FileText, AlertTriangle, Pencil, Volume2, VolumeX, Mic, Square, AudioLines } from "lucide-react";
import { app } from "../../app";
import { ask, applyProposal, type Proposal } from "../../ai/assistant";
import { listConversations, createConversation, deleteConversation, renameConversation, messagesOf, addMessage } from "../../ai/conversations";
import { loadAiConfig, availableProviders } from "../../ai/client";
import { PROVIDER_NAME, type ProviderId } from "../../ai/types";
import type { Source } from "../../ai/rag";
import { createDoc } from "../../core/services/documents";
import { createTask } from "../../core/services/tasks";
import { listProjects } from "../../core/services/projects";
import { useData } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { isOllamaDown, OllamaStart } from "../OllamaStart";
import { Badge, Button, confirmDialog, cx, Empty, IconButton, Markdown, Select, Split, TextArea, relTime } from "../kit";
import { openOrCreateByTitle } from "./Notes";
import { OrbStage } from "../Orb";
import { OrbLinks } from "../OrbLinks";
import { startRecording, toBase64, type Recording } from "../dictation";
import { getSetting } from "../../core/services/settings";
import { canSpeak, hasSpanishVoice, speakWith, stopSpeaking, voicesFor } from "../speech";
import { useVoicePrefs, VoicePanel, type VoicePhase } from "../VoicePanel";
import { StepCards } from "../StepCards";
import { Reveal } from "../Reveal";
import { foldSteps, orbState, ringOf, type StepCard } from "../../ai/steps";

interface UiMessage { role: "user" | "assistant"; content: string; restricted?: boolean; sources?: { docId: string; title: string }[]; provider?: string | null; model?: string | null; steps?: StepCard[]; proposals?: (Proposal & { state?: "applied" | "discarded" })[]; notices?: string[]; costUsd?: number; streaming?: boolean; reveal?: boolean }

const TOOL_LABEL: Record<string, string> = { propose_task: "Crear tarea", propose_event: "Crear evento", draft_note: "Crear nota", propose_project_update: "Actualizar proyecto", suggest_connection: "Relacionar", remember: "Guardar en memoria" };

export default function Assistant() {
  const { route } = useUi();
  const [conv, setConv] = useState<string | null>(null);
  // Remount the chat only when the user picks another conversation, not when the open one gets its id.
  const [chatKey, setChatKey] = useState(0);
  const pick = (id: string | null) => { setConv(id); setChatKey((k) => k + 1); };
  const [renaming, setRenaming] = useState<string | null>(null);
  const convs = useData(() => listConversations(app.db), ["conversations"]);
  useEffect(() => { if (route.id) pick(route.id); }, [route.id]);
  return (
    <Split id="assistant" initial={230} left={
      <div className="h-full flex flex-col bg-sidebar">
        <div className="p-2 border-b border-line"><Button className="w-full justify-center" icon={Plus} onClick={() => pick(null)}>Nueva conversación</Button></div>
        <ul className="flex-1 overflow-auto p-1">
          {convs.data?.map((c) => (
            <li key={c.id} className="group flex items-center">
              {renaming === c.id ? (
                <form className="flex-1 p-1" onSubmit={(e) => { e.preventDefault(); const t = new FormData(e.currentTarget).get("t"); void renameConversation(app.db, c.id, String(t)).then(() => setRenaming(null)).catch(reportError); }}>
                  <input name="t" autoFocus defaultValue={c.title} onBlur={() => setRenaming(null)} aria-label="Título" className="w-full h-7 rounded-z border border-accent bg-surface px-2 text-[13px] outline-none" />
                </form>
              ) : <button type="button" onClick={() => pick(c.id)} className={cx("flex-1 min-w-0 text-left px-2 py-1.5 rounded-z", conv === c.id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg hover:bg-surface/60")}>
                <div className="truncate text-[13px]">{c.title}</div><div className="text-[11px] text-faint">{relTime(c.updated_at)}{c.model ? ` · ${c.model}` : ""}</div>
              </button>}
              <IconButton icon={Pencil} label="Renombrar" className="h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => setRenaming(c.id)} />
              <IconButton icon={Trash2} label="Eliminar conversación" className="h-6 w-6 opacity-0 group-hover:opacity-100" onClick={async () => { if (await confirmDialog(`¿Eliminar «${c.title}»?`, { confirmText: "Eliminar" })) { await deleteConversation(app.db, c.id).catch(reportError); if (conv === c.id) pick(null); } }} />
            </li>
          ))}
          {!convs.data?.length && <li className="p-3 text-xs text-faint">Aún no hay conversaciones.</li>}
        </ul>
      </div>
    } right={<Chat key={chatKey} convId={conv} onCreated={setConv} initial={route.arg} />} />
  );
}

function Chat({ convId, onCreated, initial }: { convId: string | null; onCreated: (id: string) => void; initial?: string }) {
  const toast = useUi((s) => s.toast);
  const [msgs, setMsgs] = useState<UiMessage[]>([]);
  const [input, setInput] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  const rec = useRef<Recording | null>(null);
  const [listening, setListening] = useState<"rec" | "busy" | null>(null);
  const finishDictation = async () => {
    const r = rec.current; if (!r) return;
    rec.current = null; setListening("busy");
    try {
      const text = await app.platform.voiceTranscribe(toBase64(await r.stop()), await getSetting(app.db, "voice.model", "base"));
      if (text) setInput((v) => (v ? `${v} ` : "") + text);
    } catch (e) { reportError(e); }
    setListening(null);
  };
  const dictate = async () => {
    if (listening === "rec") return finishDictation();
    try {
      if (!(await app.platform.voiceStatus()).binary) { toast("Descarga el dictado en Configuración → Voz", "error"); return; }
      rec.current = await startRecording(() => void finishDictation()); setListening("rec"); // the 5-minute limit transcribes what was said
    } catch (e) { rec.current = null; setListening(null); reportError(e); }
  };
  useEffect(() => () => { void rec.current?.stop(); }, []);
  const [speakingId, setSpeakingId] = useState<number | null>(null); // index of the message being read
  useEffect(() => stopSpeaking, []); // leaving the chat (or picking another conversation, which remounts it) stops the voice
  const [model, setModel] = useState("");
  const [projectId, setProjectId] = useState("");
  const [prefs] = useVoicePrefs();
  const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const [voiceOpen, setVoiceOpen] = useState(false);
  const voiceOpenRef = useRef(false); voiceOpenRef.current = voiceOpen;
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const level = useRef(0);
  const orb = orbState({ busy, voice: phase === "listening" ? "listening" : voiceSpeaking || speakingId !== null ? "speaking" : undefined });
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The ring tool of the last step lights up for a moment: tool calls are often faster than a blink.
  const [lit, setLit] = useState<string | null>(null);
  const litTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(litTimer.current), []);
  const idRef = useRef(convId);
  const createdRef = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const projects = useData(() => listProjects(app.db), ["projects"]);
  const models = useData(async () => {
    const cfg = await loadAiConfig(app.db);
    const avail = await availableProviders(app.platform, cfg);
    return [...avail].flatMap((p) => (cfg.providers[p].models.length ? cfg.providers[p].models : cfg.providers[p].defaultModel ? [cfg.providers[p].defaultModel!] : []).map((m) => ({ p, m })));
  }, ["settings"]);

  useEffect(() => {
    if (!convId || convId === createdRef.current) return; // a conversation created by this chat is already on screen
    messagesOf(app.db, convId).then((rows) => setMsgs(rows.map((r) => ({ role: r.role, content: r.content, restricted: !!r.restricted, provider: r.provider, model: r.model, sources: r.sources ? JSON.parse(r.sources) : undefined }))), reportError);
  }, [convId]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [msgs]);

  const send = async (spoken?: string) => {
    stopSpeaking(); setSpeakingId(null); setVoiceSpeaking(false);
    const q = (spoken ?? input).trim();
    if (!q || busy) return;
    setInput(""); setBusy(true);
    setMsgs((m) => [...m, { role: "user", content: q }, { role: "assistant", content: "", streaming: true, reveal: true }]);
    try {
      let id = idRef.current;
      if (!id) { id = await createConversation(app.db, q.slice(0, 60), projectId || null); idRef.current = createdRef.current = id; onCreated(id); }
      const [p, m] = model ? model.split("|") : [];
      const turn = await ask(app.db, app.platform, {
        history: [], conversationId: id, question: q, projectId: projectId || undefined,
        prefer: p && m ? { provider: p as ProviderId, model: m } : undefined,
        onStep: (e) => { if (e.state === "running") { setLit(ringOf(e.tool)); clearTimeout(litTimer.current); litTimer.current = setTimeout(() => setLit(null), 1600); } setMsgs((all) => { const c = [...all]; const last = c.at(-1)!; c[c.length - 1] = { ...last, steps: foldSteps(last.steps ?? [], e) }; return c; }); },
        onDelta: (t) => { setMsgs((all) => { const c = [...all]; const last = c.at(-1)!; c[c.length - 1] = { ...last, content: last.content + t }; return c; }); },
        confirm: ({ provider, model: mm, usd }) => confirmDialog(`Esta consulta usará ${PROVIDER_NAME[provider]} (${mm}), un servicio de pago.`, { confirmText: `Continuar (~${usd.toFixed(4)} USD)`, danger: false, detail: "Puedes cambiar el umbral de confirmación y los límites en Configuración → Presupuestos." }),
      });
      // Saved after ask(): ask() reads prior history (with restricted flags) from the database.
      await addMessage(app.db, id, { role: "user", content: q });
      await addMessage(app.db, id, { role: "assistant", content: turn.text, restricted: turn.restricted, sources: turn.sources, provider: turn.provider, model: turn.model });
      if (voiceOpenRef.current && prefsRef.current.auto) {
        if (!voicesFor(prefsRef.current.lang).length) toast("No hay voz de este idioma en Windows: no se lee en voz alta", "error");
        setVoiceSpeaking(true); void speakWith(turn.text, prefsRef.current).then(() => setVoiceSpeaking(false)); }
      setMsgs((all) => [...all.slice(0, -1), { role: "assistant", content: turn.text, restricted: turn.restricted, sources: turn.sources.map((s: Source) => ({ docId: s.docId, title: s.title })), provider: turn.provider, model: turn.model, steps: all.at(-1)?.steps, proposals: turn.proposals, notices: turn.notices, costUsd: turn.costUsd, reveal: true }]);
    } catch (e) {
      if (idRef.current) await addMessage(app.db, idRef.current, { role: "user", content: q }).catch(() => {});
      setMsgs((all) => [...all.slice(0, -1), { role: "assistant", content: `**No se pudo completar la consulta.** ${e instanceof Error ? e.message : String(e)}`, notices: [] }]);
    } finally { setBusy(false); }
  };

  const decide = async (mi: number, p: Proposal, accept: boolean) => {
    try {
      if (accept) toast(await applyProposal(app.db, p), "success");
      setMsgs((all) => all.map((m, i) => (i === mi ? { ...m, proposals: m.proposals?.map((x) => (x.id === p.id ? { ...x, state: accept ? "applied" : "discarded" } : x)) } : m)));
    } catch (e) { reportError(e); }
  };

  return (
    <div ref={rootRef} className="relative flex flex-col h-full min-h-0">
      <OrbStage state={orb} lit={lit} level={level} onTap={() => inputRef.current?.focus()} />
      <div data-scroll className="flex-1 min-h-0 overflow-auto">
        {!msgs.length ? (
          <div className="h-full grid place-items-center">
            <Empty icon={Bot} title="Pregunta sobre tus notas, tareas, calendario o proyectos">
              Las respuestas usan tu biblioteca local como contexto y citan las fuentes. Los documentos excluidos nunca se envían a ningún modelo; los marcados como «solo local» solo se procesan con Ollama. Las acciones que modifican datos siempre requieren tu confirmación.
            </Empty>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto px-5 py-4 space-y-5">
            {msgs.map((m, i) => (
              <div key={i} className={cx(m.role === "user" && "flex justify-end")}>
                {m.role === "user" ? (
                  <div className="max-w-[85%] rounded-z bg-surface-2 px-3 py-2 whitespace-pre-wrap">{m.content}</div>
                ) : (
                  <div className="space-y-2">
                    <StepCards steps={m.steps ?? []} linked={i === msgs.length - 1} />
                    {m.content ? (m.reveal ? <Reveal text={m.content} live={!!m.streaming} onWikiLink={(t) => void openOrCreateByTitle(t).catch(reportError)} /> : <Markdown text={m.content} onWikiLink={(t) => void openOrCreateByTitle(t).catch(reportError)} />) : m.streaming && <span className="text-muted text-xs animate-pulse">Pensando…</span>}
                    {isOllamaDown(m.content) && <OllamaStart />}
                    {!!m.notices?.length && m.notices.map((n, j) => <p key={j} className="text-[11px] text-warn flex items-center gap-1"><AlertTriangle size={11} aria-hidden />{n}</p>)}
                    {!!m.proposals?.length && (
                      <div className="space-y-1.5">
                        {m.proposals.map((p) => (
                          <div key={p.id} className="z-card flex items-center gap-2 px-3 py-2 text-xs">
                            <Badge tone="accent">{TOOL_LABEL[p.tool] ?? p.tool}</Badge>
                            <span className="flex-1 min-w-0 truncate" title={p.preview}>{p.preview}</span>
                            {p.state === "applied" ? <Badge tone="ok">Aplicado</Badge> : p.state === "discarded" ? <Badge>Descartado</Badge> : (<>
                              <Button size="sm" variant="primary" icon={Check} onClick={() => void decide(i, p, true)}>Confirmar</Button>
                              <Button size="sm" icon={X} onClick={() => void decide(i, p, false)}>Descartar</Button>
                            </>)}
                          </div>
                        ))}
                      </div>
                    )}
                    {!!m.sources?.length && (
                      <div className="flex flex-wrap gap-1">
                        <span className="text-[11px] text-faint mr-1">Fuentes:</span>
                        {m.sources.map((s, j) => <button key={`${s.docId}${j}`} type="button" onClick={() => openRef(`doc:${s.docId}`)} className="inline-flex items-center gap-1 rounded-[3px] border border-line px-1.5 text-[11px] text-muted hover:text-fg"><FileText size={10} aria-hidden />[{j + 1}] {s.title}</button>)}
                      </div>
                    )}
                    {!m.streaming && m.content && (
                      <div className="flex items-center gap-1 text-[11px] text-faint">
                        {m.provider && <span>{PROVIDER_NAME[m.provider as ProviderId] ?? m.provider} · {m.model}{m.costUsd ? ` · ${m.costUsd.toFixed(4)} USD` : m.costUsd === 0 ? " · gratis" : ""}</span>}
                        <IconButton icon={Copy} label="Copiar" className="h-6 w-6" onClick={() => void navigator.clipboard.writeText(m.content).then(() => toast("Copiado"))} />
                        {canSpeak() && <IconButton icon={speakingId === i ? VolumeX : Volume2} aria-pressed={speakingId === i} label="Leer en voz alta" className="h-6 w-6" onClick={() => {
                          if (speakingId === i) { stopSpeaking(); setSpeakingId(null); return; }
                          if (!hasSpanishVoice()) toast("No hay voz en español instalada", "error");
                          setSpeakingId(i);
                          void speakWith(m.content, prefs).then(() => setSpeakingId((x) => (x === i ? null : x)));
                        }} />}
                        <IconButton icon={NotebookPen} label="Guardar como nota" className="h-6 w-6" onClick={() => void createDoc(app.db, { title: `Respuesta: ${msgs[i - 1]?.content.slice(0, 60) ?? "asistente"}`, content: m.content, source: "assistant" }).then((d) => toast(`Nota creada: ${d.title}`, "success")).catch(reportError)} />
                        <IconButton icon={SquareCheck} label="Crear tarea" className="h-6 w-6" onClick={() => void createTask(app.db, { title: (msgs[i - 1]?.content ?? "Seguimiento").slice(0, 120), description: m.content }).then(() => toast("Tarea creada", "success")).catch(reportError)} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            <div ref={bottom} />
          </div>
        )}
      </div>
      {voiceOpen && <VoicePanel mode="assistant" busy={busy} speaking={voiceSpeaking} levelRef={level} onPhase={setPhase} onStopSpeaking={() => { stopSpeaking(); setVoiceSpeaking(false); }} onText={(t) => { if (busy) { setInput((v) => (v ? `${v} ` : "") + t); toast("Aún estoy respondiendo: lo dicho está en el cuadro de texto", "error"); } else void send(t); }} />}
      <div className="border-t border-line p-3">
        <div className="max-w-3xl mx-auto">
          <TextArea ref={inputRef} rows={3} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escribe tu pregunta… (Intro para enviar, Mayús+Intro para nueva línea)" aria-label="Mensaje"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} className="resize-none" />
          <div className="flex items-center gap-2 mt-2">
            <Select value={model} onChange={(e) => setModel(e.target.value)} className="w-64" aria-label="Modelo">
              <option value="">Automático (según modo y tarea)</option>
              {models.data?.map(({ p, m }) => <option key={`${p}|${m}`} value={`${p}|${m}`}>{PROVIDER_NAME[p]} · {m}</option>)}
            </Select>
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-48" aria-label="Ámbito">
              <option value="">Toda la biblioteca</option>
              {projects.data?.map((p) => <option key={p.id} value={p.id}>Proyecto: {p.name}</option>)}
            </Select>
            {models.data && !models.data.length && <span className="text-[11px] text-warn">No hay proveedores configurados. Ve a Configuración → IA.</span>}
            <IconButton icon={listening === "rec" ? Square : Mic} label="Dictar" aria-pressed={listening === "rec"} disabled={listening === "busy" || voiceOpen} className="ml-auto" onClick={() => void dictate()} />
            <IconButton icon={AudioLines} label="Modo voz (conversar hablando)" aria-pressed={voiceOpen} active={voiceOpen} disabled={!!listening} onClick={() => { setVoiceOpen((o) => !o); setPhase("idle"); stopSpeaking(); setVoiceSpeaking(false); }} />
            {listening && <span role="status" className="text-[11px] text-muted">{listening === "rec" ? "Escuchando…" : "Transcribiendo…"}</span>}
            <Button variant="primary" icon={Send} disabled={busy || !input.trim()} onClick={() => void send()}>{busy ? "Respondiendo…" : "Enviar"}</Button>
          </div>
        </div>
      </div>
      <OrbLinks root={rootRef} watch={msgs} />
    </div>
  );
}
