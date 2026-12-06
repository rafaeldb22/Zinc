import { memo, useEffect, useRef, useState } from "react";
import { Check, Loader2, AlertTriangle, Search, Activity, Zap, X } from "lucide-react";
import { app } from "../app";
import { loadAiConfig } from "../ai/client";
import { listConversations } from "../ai/conversations";
import { PROVIDER_NAME, type ProviderId } from "../ai/types";
import { RING, type StepCard } from "../ai/steps";
import { activeMemories, MEMORY_CATEGORY_LABEL } from "../core/services/personal";
import { ICON } from "./StepCards";
import { useData } from "./hooks";
import { cx, relTime } from "./kit";
import { openRef, useUi } from "./store";
import { fmtMs, saidWords, SUGGESTIONS, todaySlots, wordsOf } from "./voiceLayout";
import { getSetting, setSetting } from "../core/services/settings";

export type VoiceTab = "overview" | "memory" | "connections" | "activity";
export const TABS: { id: VoiceTab; label: string }[] = [{ id: "overview", label: "Resumen" }, { id: "memory", label: "Memoria" }, { id: "connections", label: "Conexiones" }, { id: "activity", label: "Actividad" }];
const card = "rounded-2xl border border-line bg-surface/70 backdrop-blur";

export const tabId = (t: VoiceTab) => `voice-tab-${t}`;
export const PANEL_ID = "voice-panel";
export function TabBar({ tab, onTab }: { tab: VoiceTab; onTab: (t: VoiceTab) => void }) {
  const arrows = (e: React.KeyboardEvent) => { // roving tabindex: the arrows move between tabs
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) { if (e.key === "Home" || e.key === "End") { e.preventDefault(); const t = TABS[e.key === "Home" ? 0 : TABS.length - 1]!.id; onTab(t); document.getElementById(tabId(t))?.focus(); } return; }
    e.preventDefault(); const next = TABS[(TABS.findIndex((x) => x.id === tab) + d + TABS.length) % TABS.length]!.id; onTab(next); document.getElementById(tabId(next))?.focus();
  };
  return (
    <div role="tablist" aria-label="Secciones de Voz" onKeyDown={arrows} className="flex items-center gap-0.5 rounded-full border border-line bg-surface/70 p-0.5 backdrop-blur">
      {TABS.map((t) => (
        <button key={t.id} id={tabId(t.id)} type="button" role="tab" aria-selected={tab === t.id} aria-controls={PANEL_ID} tabIndex={tab === t.id ? 0 : -1} onClick={() => onTab(t.id)}
          className={cx("z-press h-7 rounded-full px-3 text-xs", tab === t.id ? "bg-fg text-bg" : "text-muted hover:text-fg")}>{t.label}</button>
      ))}
    </div>
  );
}

/** Steps of the answer being built, each with its duration. */
export function NowCard({ steps }: { steps: StepCard[] }) {
  return (
    <section aria-label="Ahora" className={cx(card, "p-3")}>
      <header className="mb-2 flex items-center gap-2 text-sm"><span className="z-circle" aria-hidden><Zap size={14} /></span><span className="font-medium">Ahora</span>
        <span className="ml-auto text-[11px] text-faint">{steps.length === 1 ? "1 paso" : `${steps.length} pasos`}</span></header>
      {steps.length ? (
        <ul className="space-y-1.5" aria-live="polite">
          {steps.map((s) => {
            const Icon = ICON[s.icon];
            return (
              <li key={s.id} className="z-step flex items-center gap-2.5 rounded-xl bg-surface-2/60 px-2.5 py-2 text-xs">
                <span className="z-circle" aria-hidden><Icon size={13} /></span>
                <span className="min-w-0 flex-1"><span className="block truncate text-fg">{s.title}</span>{s.detail && <span className="block truncate text-faint">{s.detail}</span>}</span>
                <span className="flex flex-col items-end text-[10px] font-mono text-faint">
                  {s.state === "running" ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-label="en curso" /> : s.state === "error" ? <AlertTriangle size={13} className="text-warn" aria-label="error" /> : <Check size={13} className="text-ok" aria-label="hecho" />}
                  {fmtMs(s.ms)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="text-xs text-faint">Cada herramienta que use el asistente aparecerá aquí con lo que tarda.</p>}
    </section>
  );
}

/** Answers given today, by part of the day. */
export function DoneToday({ refresh }: { refresh: unknown }) {
  const rows = useData(() => app.db.query<{ created_at: string }>("SELECT created_at FROM messages WHERE role = 'assistant' ORDER BY created_at DESC LIMIT 500"), ["conversations"], [refresh]);
  const slots = todaySlots((rows.data ?? []).map((r) => r.created_at), new Date()), max = Math.max(1, ...slots), total = slots.reduce((a, b) => a + b, 0);
  return (
    <section aria-label="Hecho hoy" className={cx(card, "p-3")}>
      <header className="mb-2 flex items-center gap-2 text-sm"><span className="z-circle" aria-hidden><Activity size={14} /></span><span className="font-medium">Hecho hoy</span>
        <span className="ml-auto text-[11px] text-faint">{total === 1 ? "1 respuesta" : `${total} respuestas`}</span></header>
      <div className="flex h-16 items-end gap-1.5" role="img" aria-label={`Respuestas de hoy por franjas de cuatro horas: ${slots.join(", ")}`}>
        {slots.map((n, i) => <div key={i} className={cx("flex-1 rounded-sm", n ? "bg-ok/80" : "bg-line")} style={{ height: `${n ? 12 + (88 * n) / max : 6}%`, transition: "height var(--z-slow) var(--z-ease)" }} />)}
      </div>
      <div className="mt-1 flex justify-between text-[10px] font-mono text-faint" aria-hidden><span>0</span><span>8</span><span>16</span><span>24 h</span></div>
    </section>
  );
}

/** «Buscando en tus notas»: the notes a search found, with an excerpt. They light up in the universe while this card is open. */
export function NotesCard({ step, onClose }: { step: StepCard; onClose: () => void }) {
  return (
    <section aria-label="Notas encontradas" className={cx(card, "p-3")}>
      <header className="mb-2 flex items-center gap-2 text-sm"><span className="z-circle" aria-hidden><Search size={14} /></span>
        <span className="font-medium">{step.state === "running" ? "Buscando en tus notas" : "Notas"}</span>
        <span className="text-[11px] text-faint">{step.hits.length === 1 ? "1 nota de tu bóveda" : `${step.hits.length} notas de tu bóveda`}</span>
        <button type="button" onClick={onClose} aria-label="Cerrar tarjeta de notas" className="z-press ml-auto grid h-6 w-6 place-items-center rounded-full text-faint hover:text-fg"><X size={13} aria-hidden /></button></header>
      <ul className="space-y-1.5">
        {step.hits.map((h, i) => (
          <li key={(h.ref ?? h.title) + i} className="z-cascade" style={{ "--d": `${i * 70}ms` } as React.CSSProperties}>
            <button type="button" disabled={!h.ref} onClick={() => h.ref && openRef(h.ref)} className="z-press block w-full rounded-xl bg-surface-2/60 px-2.5 py-2 text-left hover:bg-surface-2">
              <span className="block truncate text-[13px] text-fg">{h.title}</span>
              {h.excerpt && <span className="mt-0.5 line-clamp-2 text-[11.5px] text-faint">{h.excerpt}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The answer under the orb. While it is read aloud, the words not said yet stay grey. */
const Word = memo(function Word({ w, on }: { w: string; on: boolean }) { return <span className={on ? "text-fg" : "text-faint"} style={{ transition: "color var(--z-medium) var(--z-ease)" }}>{w}</span>; });

/** `final` is true when the answer is complete: only then does a screen reader get the whole text. The pace is an estimate (about 2.8 words a second times the voice speed), not synchronised with the audio. */
export function Caption({ text, speaking, rate, final }: { text: string; speaking: boolean; rate: number; final: boolean }) {
  const words = wordsOf(text);
  const [said, setSaid] = useState(0), t0 = useRef(0);
  useEffect(() => {
    if (!speaking) { setSaid(words.length); return; }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) { setSaid(words.length); return; }
    t0.current = performance.now(); setSaid(0);
    const id = setInterval(() => setSaid(saidWords(words.length, performance.now() - t0.current, rate)), 120);
    return () => clearInterval(id);
  }, [speaking, text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">{final ? text : ""}</span>
      <p aria-hidden className="max-h-32 overflow-auto text-center text-lg leading-snug text-muted sm:text-xl">{words.map((w, i) => <Word key={i} w={w} on={i < said} />)}</p>
    </>
  );
}

export function Suggestions({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  return (
    <div className="flex flex-wrap justify-center gap-2" aria-label="Sugerencias">
      {SUGGESTIONS.map((s) => <button key={s} type="button" disabled={disabled} onClick={() => onPick(s)} className="z-press rounded-full border border-line bg-surface/70 px-3 py-1.5 text-xs text-muted hover:text-fg disabled:opacity-40">{s}</button>)}
    </div>
  );
}

/** Which model answers: automatic (the router decides) or one chosen from the providers that are on. */
export interface Prefer { provider: ProviderId; model: string }
export function useModelChoice(): [Prefer | null, (p: Prefer | null) => void] {
  const d = useData(() => getSetting<Prefer | null>(app.db, "voice.llm", null), ["settings"]);
  const [local, setLocal] = useState<Prefer | null | undefined>(undefined);
  return [local === undefined ? d.data ?? null : local, (p) => { setLocal(p); void setSetting(app.db, "voice.llm", p).catch(() => {}); }];
}
export function ModelPill({ value, onChange }: { value: Prefer | null; onChange: (p: Prefer | null) => void }) {
  const cfg = useData(() => loadAiConfig(app.db), ["settings", "ai"]);
  const groups = (Object.keys(cfg.data?.providers ?? {}) as ProviderId[]).filter((p) => cfg.data!.providers[p].enabled && cfg.data!.providers[p].models.length);
  const cur = value ? `${value.provider}|${value.model}` : "";
  const usable = !value || (!!cfg.data && groups.includes(value.provider) && cfg.data.providers[value.provider].models.slice(0, 60).includes(value.model));
  useEffect(() => { if (cfg.data && !usable) { onChange(null); useUi.getState().toast("El modelo elegido ya no está disponible: vuelvo a Automático", "info"); } }, [cfg.data, usable]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="flex items-center gap-2 rounded-full border border-line bg-surface/70 pl-3 pr-1.5 h-8 text-xs text-muted backdrop-blur">
      <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden /><span className="sr-only">Modelo de la respuesta</span>
      <select value={cur} onChange={(e) => { const [p, ...m] = e.target.value.split("|"); onChange(p ? { provider: p as ProviderId, model: m.join("|") } : null); }} className="max-w-[14rem] truncate bg-transparent text-xs outline-none">
        <option value="">Automático (el enrutador elige)</option>
        {groups.map((p) => <optgroup key={p} label={PROVIDER_NAME[p]}>{cfg.data!.providers[p].models.slice(0, 60).map((m) => <option key={m} value={`${p}|${m}`}>{m}</option>)}</optgroup>)}
      </select>
    </label>
  );
}

/** Memoria / Conexiones / Actividad. */
export function TabPanel({ tab }: { tab: Exclude<VoiceTab, "overview"> }) {
  const [hide, setHide] = useState(true); // memories and conversations are personal: blurred until hover or focus
  const mem = useData(() => activeMemories(app.db), ["memories"]);
  const conv = useData(() => listConversations(app.db, 10), ["conversations"]);
  const cfg = useData(() => loadAiConfig(app.db), ["settings", "ai"]);
  const ol = useData(() => app.platform.ollamaStatus().catch(() => ({ installed: false, running: false })), []);
  const li = hide ? "blur-sm transition-[filter] hover:blur-none focus-within:blur-none" : "";
  return (
    <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(tab)} className={cx(card, "mx-auto w-full max-w-2xl p-4")}>
      {tab !== "connections" && <label className="mb-3 flex items-center gap-2 text-xs text-muted"><input type="checkbox" role="switch" className="z-switch" checked={hide} onChange={(e) => setHide(e.target.checked)} />Ocultar contenido (se ve al pasar el ratón o con el foco)</label>}
      {tab === "memory" && (mem.data?.length ? <ul className="space-y-1.5">{mem.data.slice(0, 12).map((m) => <li key={m.id} tabIndex={hide ? 0 : undefined} className={cx("rounded-xl bg-surface-2/60 px-3 py-2 text-[13px]", li)}><span className="text-[10px] uppercase tracking-wider text-faint">{MEMORY_CATEGORY_LABEL[m.category]}</span><p>{m.content}</p></li>)}</ul> : <p className="text-sm text-faint">Aún no hay recuerdos. Pídele al asistente que recuerde algo.</p>)}
      {tab === "connections" && (
        <div className="space-y-3 text-[13px]">
          <ul className="space-y-1.5">{(Object.keys(cfg.data?.providers ?? {}) as ProviderId[]).map((p) => (
            <li key={p} className="flex items-center gap-2 rounded-xl bg-surface-2/60 px-3 py-2"><span className={cx("h-2 w-2 rounded-full", cfg.data!.providers[p].enabled ? "bg-ok" : "bg-line-control")} aria-hidden />{PROVIDER_NAME[p]}
              <span className="ml-auto text-xs text-faint">{p === "ollama" ? (ol.data?.running ? "en marcha" : ol.data?.installed ? "instalado, apagado" : "no instalado") : cfg.data!.providers[p].enabled ? "activado" : "apagado"}</span></li>
          ))}</ul>
          <p className="text-xs text-faint">Herramientas que el asistente puede usar: {RING.map((r) => r.label).join(", ")}.</p>
        </div>
      )}
      {tab === "activity" && (conv.data?.length ? <ul className="space-y-1.5">{conv.data.map((c) => <li key={c.id} tabIndex={hide ? 0 : undefined} className={cx("flex items-center gap-2 rounded-xl bg-surface-2/60 px-3 py-2 text-[13px]", li)}><span className="truncate">{c.title}</span><span className="ml-auto shrink-0 text-xs text-faint">{relTime(c.updated_at)}</span></li>)}</ul> : <p className="text-sm text-faint">Todavía no hay conversaciones.</p>)}
    </div>
  );
}
