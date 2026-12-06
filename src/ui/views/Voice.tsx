// «Voz»: talk to the assistant. Press the microphone (or Space), speak, press again; or type, or turn on «Llamar» / «Ok Jarvis».
// Layout: orb and answer in the middle, steps and the notes found at the sides, tabs on top, settings in a side drawer.
// Reuses the assistant (`ask`), local dictation (whisper.cpp through voice.rs) and the local or Windows voices.
import { useEffect, useRef, useState } from "react";
import { Mic, Square, MessageSquarePlus, VolumeX, Phone, PhoneOff, SlidersHorizontal, X, ArrowUp } from "lucide-react";
import { app } from "../../app";
import { ask } from "../../ai/assistant";
import { addMessage, createConversation } from "../../ai/conversations";
import { PROVIDER_NAME } from "../../ai/types";
import { foldSteps, orbState, ringOf, type StepCard } from "../../ai/steps";
import { Button, confirmDialog, cx, IconButton, Markdown } from "../kit";
import { OrbStage } from "../Orb";
import { isOllamaDown, OllamaStart } from "../OllamaStart";
import { speakWith, stopSpeaking, VOICE_LANGS, voicesFor } from "../speech";
import { Caption, DoneToday, ModelPill, NotesCard, NowCard, PANEL_ID, Suggestions, TabBar, tabId, TabPanel, useModelChoice, type VoiceTab } from "../voiceCards";
import { useUi } from "../store";
import { useCall } from "../useCall";
import { useDictation, useDictationModel, useVoicePrefs, VoiceControls } from "../VoicePanel";

interface Turn { q: string; a: string; pending: boolean; failed?: boolean }
const LABEL = { idle: "Toca para hablar", listening: "Escuchando", transcribing: "Transcribiendo…", thinking: "Pensando", speaking: "Hablando", call: "Llamada en curso: habla cuando quieras", standby: "Esperando «Ok Jarvis»…", awake: "Dime…", calibrating: "Midiendo el ruido de la sala… espera un momento" } as const;

export default function Voice() {
  const toast = useUi((s) => s.toast);
  const [prefs, setPrefs] = useVoicePrefs();
  const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const dm = useDictationModel();
  const [turn, setTurn] = useState<Turn | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const litTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const conv = useRef<string | null>(null), mounted = useRef(true), busyRef = useRef(false);
  const level = useRef(0);
  const [steps, setSteps] = useState<StepCard[]>([]);
  const [tab, setTab] = useState<VoiceTab>("overview");
  const [drawer, setDrawer] = useState(false), [notesOpen, setNotesOpen] = useState(true), [draft, setDraft] = useState("");
  const [model, setModel] = useModelChoice();
  const opener = useRef<HTMLElement | null>(null), closeDrawerBtn = useRef<HTMLButtonElement>(null);
  const openDrawer = () => { opener.current = document.activeElement as HTMLElement | null; setDrawer(true); };
  const closeDrawer = () => { setDrawer(false); opener.current?.focus(); };
  useEffect(() => { if (drawer) closeDrawerBtn.current?.focus(); }, [drawer]);
  const modelRef = useRef(model); modelRef.current = model;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; clearTimeout(litTimer.current); stopSpeaking(); useUi.getState().setLitRefs([]); }; }, []);

  const submit = async (q: string) => {
    if (busyRef.current) { toast("Aún estoy respondiendo", "error"); return; }
    busyRef.current = true; stopSpeaking(); setSpeaking(false); setBusy(true); setTurn({ q, a: "", pending: true }); setSteps([]); setNotesOpen(true); useUi.getState().setLitRefs([]);
    let acc: StepCard[] = []; // the steps of this answer, folded outside React so the store is never touched inside a state updater
    try {
      if (!conv.current) conv.current = await createConversation(app.db, `Voz: ${q.slice(0, 50)}`, null);
      const id = conv.current;
      const res = await ask(app.db, app.platform, {
        history: [], conversationId: id, question: q, prefer: modelRef.current ?? undefined,
        onStep: (e) => {
          if (mounted.current) {
            acc = foldSteps(acc, e); setSteps(acc);
            const found = acc.find((s) => s.id === e.id);
            if (e.state === "done" && found?.hits.length) useUi.getState().setLitRefs(found.hits.flatMap((h) => (h.ref ? [h.ref] : [])));
          }
          if (e.state === "running" && mounted.current) { setLit(ringOf(e.tool)); clearTimeout(litTimer.current); litTimer.current = setTimeout(() => setLit(null), 1600); }
        },
        onDelta: (t) => { if (mounted.current) setTurn((c) => (c ? { ...c, a: c.a + t } : c)); },
        confirm: ({ provider, model, usd }) => confirmDialog(`Esta consulta usará ${PROVIDER_NAME[provider]} (${model}), un servicio de pago.`, { confirmText: `Continuar (~${usd.toFixed(4)} USD)`, danger: false, detail: "Puedes cambiar el umbral de confirmación y los límites en Configuración → Presupuestos." }),
      });
      if (conv.current !== id) return; // «Nueva conversación» was pressed meanwhile
      await addMessage(app.db, id, { role: "user", content: q });
      await addMessage(app.db, id, { role: "assistant", content: res.text, restricted: res.restricted, sources: res.sources, provider: res.provider, model: res.model });
      if (!mounted.current) return;
      setTurn({ q, a: res.text, pending: false });
      const p = prefsRef.current;
      if (p.auto) {
        if (!voicesFor(p.lang).length) toast("No hay voz de este idioma en Windows: no se lee en voz alta", "error");
        else { setSpeaking(true); await speakWith(res.text, p); if (mounted.current) setSpeaking(false); }
      }
    } catch (e) {
      useUi.getState().setLitRefs([]);
      if (conv.current) await addMessage(app.db, conv.current, { role: "user", content: q }).catch(() => {});
      if (mounted.current) setTurn({ q, a: `**No se pudo completar la consulta.** ${e instanceof Error ? e.message : String(e)}`, pending: false, failed: true });
    } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };

  const d = useDictation((t) => void submit(t), dm.use, level);
  const call = useCall({
    model: dm.use, wakeModel: dm.models.includes("base") ? "base" : dm.use, mode: busy ? "paused" : speaking ? "speaking" : "listen", reply: turn && !turn.failed ? turn.a : "", onText: (t) => void submit(t),
    onBargeIn: () => { if (speaking) { stopSpeaking(); setSpeaking(false); } },
  });
  const wake = call.on && call.kind === "wake";
  // The title bar and the tray show the open microphone from anywhere; the title bar and the tray can also turn it off.
  const keep = prefs.background;
  useEffect(() => { useUi.getState().setListening(call.on ? call.kind : "off", keep); }, [call.on, call.kind, keep]);
  useEffect(() => () => useUi.getState().setListening("off", false), []);
  useEffect(() => { void app.platform.setMicIndicator(call.on).catch(() => {}); return () => { void app.platform.setMicIndicator(false).catch(() => {}); }; }, [call.on]);
  const off = useUi((s) => s.listenOff), seenOff = useRef(off);
  useEffect(() => { if (off !== seenOff.current) { seenOff.current = off; call.stop(); } }, [off]); // eslint-disable-line react-hooks/exhaustive-deps
  const phase = call.on ? (wake && !call.awake && call.phase === "listening" ? "standby" : wake && call.awake && call.phase === "listening" ? "awake" : call.phase === "starting" || call.phase === "calibrating" ? "calibrating" : call.phase === "hearing" ? "listening" : call.phase === "transcribing" ? "transcribing" : busy ? "thinking" : speaking ? "speaking" : "call")
    : d.phase !== "idle" ? d.phase : busy ? "thinking" : speaking ? "speaking" : "idle";
  const orb = orbState({ busy: busy || d.phase === "transcribing" || call.phase === "transcribing", voice: d.phase === "listening" || call.phase === "hearing" ? "listening" : speaking ? "speaking" : undefined });
  const press = () => { if (call.on) return; if (busyRef.current) { toast("Aún estoy respondiendo", "error"); return; } if (speaking) { stopSpeaking(); setSpeaking(false); } void d.toggle(); };
  const pressRef = useRef(press); pressRef.current = press;
  const mic = useRef<HTMLButtonElement>(null);
  useEffect(() => { mic.current?.focus(); }, []);
  // Space starts and stops listening unless the focus is on something that uses Space itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useUi.getState().route.view !== "voice") return; // the view can stay mounted out of sight while listening in the background
      if (e.code !== "Space" || e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, button, a, summary, dialog, [role=textbox], [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=slider], [role=combobox], [role=option], [role=menuitem], [tabindex]:not([tabindex=\"-1\"]), [aria-modal=true], [contenteditable=true], .xterm")) return;
      if (useUi.getState().paletteOpen || document.querySelector("dialog[open], [aria-modal=true]")) return;
      e.preventDefault(); pressRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const fresh = () => { stopSpeaking(); setSpeaking(false); conv.current = null; setTurn(null); setSteps([]); useUi.getState().setLitRefs([]); };
  const changeTab = (t: VoiceTab) => { setTab(t); useUi.getState().setLitRefs([]); };
  const inView = useUi((s) => s.route.view === "voice");
  useEffect(() => { if (!inView || tab !== "overview") useUi.getState().setLitRefs([]); }, [inView, tab]); // the notes only glow while this view is the one on screen
  const notesStep = [...steps].reverse().find((s) => s.icon === "search" && (s.state === "running" || s.hits.length));
  const closeNotes = () => { setNotesOpen(false); useUi.getState().setLitRefs([]); };
  const sendText = (e: React.FormEvent) => { e.preventDefault(); const q = draft.trim(); if (!q) return; if (busyRef.current) { toast("Aún estoy respondiendo", "error"); return; } setDraft(""); void submit(q); };
  const voiceName = prefs.voice || "Voz automática", langName = VOICE_LANGS.find((l) => l.id === prefs.lang)?.label ?? prefs.lang;

  return (
    <div className="relative flex-1 min-h-0 flex flex-col overflow-auto z-graph">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pt-3">
        <span />
        <TabBar tab={tab} onTab={changeTab} />
        <div className="flex items-center justify-end gap-2">
          <ModelPill value={model} onChange={setModel} />
          <IconButton icon={SlidersHorizontal} label="Ajustes de voz" aria-expanded={drawer} onClick={() => (drawer ? closeDrawer() : openDrawer())} className="border border-line bg-surface/70" />
        </div>
      </div>
      {tab !== "overview" ? <div className="flex-1 px-4 py-4"><TabPanel tab={tab} /></div> : (
        <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId("overview")} className="grid flex-1 gap-4 px-4 py-3 lg:grid-cols-[17rem_minmax(0,1fr)_19rem]">
          <aside aria-label="Pasos" className="order-2 space-y-3 lg:order-none"><NowCard steps={steps} /><DoneToday refresh={turn?.pending} /></aside>
          <section aria-label="Conversación por voz" className="order-1 flex min-w-0 flex-col items-center lg:order-none">
            <div className="w-full max-w-2xl"><OrbStage state={orb} lit={lit} level={call.on ? call.level : level} onTap={press} tapLabel="Orbe (atajo del micrófono)" hideLabel scale={1.5} bare /></div>
            <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted"><span className={cx("h-1.5 w-1.5 rounded-full", phase === "idle" ? "bg-line-control" : "bg-ok")} aria-hidden />{call.on && phase === "listening" ? "Te escucho" : LABEL[phase]}</p>
            <div className="mt-3 w-full max-w-xl">
              {turn ? (turn.failed ? <div className="text-center text-sm"><Markdown text={turn.a} />{isOllamaDown(turn.a) && <div className="mt-2 flex justify-center"><OllamaStart /></div>}</div>
                : turn.a ? <Caption text={turn.a} speaking={speaking} rate={prefs.rate} final={!turn.pending} /> : <p className="text-center text-lg text-faint">{turn.q}</p>)
                : !busy && phase === "idle" && <Suggestions onPick={(q) => void submit(q)} disabled={busy} />}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Button icon={call.on ? PhoneOff : Phone} disabled={call.phase === "starting" || d.phase !== "idle" || wake} onClick={() => call.toggle("call")}>{call.on ? "Colgar" : "Llamar"}</Button>
              <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-surface/70 px-3 h-8 text-xs text-muted">
                <input type="checkbox" role="switch" className="z-switch" checked={wake} disabled={(call.on && !wake) || call.phase === "starting" || d.phase !== "idle"} onChange={() => call.toggle("wake")} />Escuchar «Ok Jarvis»
              </label>
              {speaking && <Button icon={VolumeX} onClick={() => { stopSpeaking(); setSpeaking(false); }}>Callar</Button>}
              {turn && <Button icon={MessageSquarePlus} disabled={busy} onClick={fresh}>Nueva conversación</Button>}
            </div>
            <p className="mt-2 max-w-md text-center text-[11px] text-faint">«Ok Jarvis» está apagado por defecto y solo funciona con Zinc abierto. Activado, el micrófono queda abierto en espera: cada frase se transcribe en tu equipo para buscar «Jarvis» y se descarta sin guardarse si no empieza por esa palabra (cuesta algo de CPU cuando hablas). Con Gemini u otra IA en la nube, lo que digas después de «Jarvis» se envía a su servidor.</p>
            {call.on && <p role="status" className="mt-2 flex max-w-xl items-center gap-2 text-center text-xs text-muted"><span className="h-2 w-2 shrink-0 rounded-full bg-danger z-rec" aria-hidden />{wake ? "Micrófono abierto en espera de «Ok Jarvis». Se apaga con el interruptor, con el botón rojo de la barra de título o desde la bandeja. Cada frase se transcribe en tu equipo (se escribe un instante en un archivo temporal que se borra al terminar) y se descarta si no empieza por «Jarvis»." : <>Micrófono abierto: te escucho mientras dure la llamada. Cada frase se transcribe en tu equipo (se escribe un instante en un archivo temporal que se borra al terminar) y no sale de él; solo el texto va a la IA que uses. Mejor con auriculares: así no me oigo a mí misma. Se cierra al colgar, al salir de esta vista (salvo «seguir escuchando en segundo plano») o tras 5 minutos sin hablar.</>}</p>}
            {!dm.use && <p className="mt-3 text-center text-xs text-warn">{dm.binary ? "No hay ningún modelo de dictado descargado." : "El dictado no está instalado."} Descárgalo en Configuración → Voz.</p>}
            {dm.fellBack && <p className="mt-3 text-center text-xs text-faint">«{dm.want}» no está descargado: se usa «{dm.use}».</p>}
          </section>
          <aside aria-label="Notas encontradas" className="order-3 space-y-3 lg:order-none">{notesStep && notesOpen && <NotesCard step={notesStep} onClose={closeNotes} />}</aside>
        </div>
      )}
      <div className="sticky bottom-0 z-10 px-4 pb-3 pt-1">
        <div className="mx-auto flex max-w-2xl items-center gap-2 rounded-full border border-line bg-surface/85 p-1.5 backdrop-blur">
          <button type="button" onClick={() => (drawer ? closeDrawer() : openDrawer())} aria-expanded={drawer} className="z-press hidden h-9 max-w-[11rem] shrink-0 items-center truncate rounded-full px-3 text-xs text-muted hover:text-fg sm:flex" title="Cambiar voz e idioma">{voiceName} · {langName}</button>
          <form onSubmit={sendText} className="flex min-w-0 flex-1 items-center gap-1">
            <input value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Pregunta al asistente" placeholder="Pregunta, o di «Ok Jarvis»…" className="h-9 min-w-0 flex-1 rounded-full bg-surface-2/60 px-4 text-sm outline-none placeholder:text-faint focus-visible:outline-2 focus-visible:outline-accent" />
            {draft.trim() && <IconButton icon={ArrowUp} label="Enviar" type="submit" disabled={busy} />}
          </form>
          <button ref={mic} type="button" aria-label="Hablar" aria-pressed={d.phase === "listening"} disabled={d.phase === "transcribing" || busy || call.on} onClick={press}
            className={cx("z-press grid h-10 w-10 shrink-0 place-items-center rounded-full border disabled:opacity-40", d.phase === "listening" ? "border-accent bg-accent text-accent-fg" : "border-line bg-fg text-bg")}>
            {d.phase === "listening" ? <Square size={16} aria-hidden /> : <Mic size={18} aria-hidden />}
          </button>
        </div>
      </div>
      {drawer && (
        <aside aria-label="Ajustes de voz" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); closeDrawer(); } }} className="absolute inset-y-0 right-0 z-20 w-80 max-w-full overflow-auto border-l border-line bg-sidebar/95 p-4 backdrop-blur z-pop">
          <div className="mb-3 flex items-center"><h2 className="text-xs font-semibold text-muted">Ajustes de voz</h2><IconButton ref={closeDrawerBtn} icon={X} label="Cerrar ajustes" className="ml-auto" onClick={closeDrawer} /></div>
          <div className="[&>div]:grid-cols-1"><VoiceControls prefs={prefs} set={setPrefs} /></div>
        </aside>
      )}
    </div>
  );
}
