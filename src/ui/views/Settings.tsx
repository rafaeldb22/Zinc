import { useEffect, useState } from "react";
import { Settings as Cog, Cpu, Wallet, Shield, HardDrive, Keyboard, Info, KeyRound, RefreshCw, Trash2, Download, ShieldCheck, RotateCcw, FolderOpen, Plus, X, Wifi, Copy, Check, Mic } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { useUpdates } from "../updates";
import { addDevice, chatSyncEnabled, configureSync, DEV_FOLDERS, groupSyncEnabled, setGroupSync, isDeviceId, removeDevice, resolveConflict, setChatSync, shareWorkFolder, syncNow, syncStatus, type WorkFolder } from "../../core/sync";
import { lastSyncAt, PRINCIPAL_KEY, type Manifest } from "../../core/stateSync";
import { app } from "../../app";
import { loadAiConfig, loadBudget, loadPricing } from "../../ai/client";
import { makeProvider } from "../../ai/providers";
import { DEFAULT_BUDGET, MODE_LABEL, PROVIDER_NAME, TASK_LABEL, type AiConfig, type AiMode, type AiTask, type BudgetConfig, type Pricing, type ProviderId } from "../../ai/types";
import { getSetting, setSetting, resetSettings } from "../../core/services/settings";
import { createBackup, verifyBackup, restoreBackup, exportJson, exportMarkdown, exportTasksCsv } from "../../core/backup";
import { SCHEMA_VERSION } from "../../core/db/migrations";
import { useData } from "../hooks";
import { reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Field, Header, Input, Segmented, Select, Toggle, fmtDate } from "../kit";
import { currentTheme, setTheme, type ThemePref } from "../theme";
import { PRIVACY_LABEL } from "./Notes";
import type { Privacy } from "../../core/services/documents";

type Tab = "general" | "sync" | "ai" | "budget" | "privacy" | "data" | "shortcuts" | "voice" | "about";
const TABS: { id: Tab; label: string; icon: typeof Cog }[] = [
  { id: "general", label: "General", icon: Cog }, { id: "sync", label: "Sincronización", icon: Wifi }, { id: "ai", label: "IA por API (opcional)", icon: Cpu }, { id: "budget", label: "Presupuestos y uso", icon: Wallet },
  { id: "privacy", label: "Privacidad", icon: Shield }, { id: "data", label: "Datos y copias", icon: HardDrive }, { id: "shortcuts", label: "Atajos de teclado", icon: Keyboard }, { id: "voice", label: "Voz", icon: Mic }, { id: "about", label: "Acerca de", icon: Info },
];

export default function Settings() {
  const { route } = useUi();
  const [tab, setTab] = useState<Tab>((route.arg as Tab) || "general");
  useEffect(() => { if (route.arg) setTab(route.arg as Tab); }, [route.arg]);
  return (
    <div className="flex h-full min-h-0">
      <nav className="w-52 shrink-0 border-r border-line bg-sidebar p-1.5" aria-label="Secciones de configuración">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} className={cx("flex items-center gap-2 w-full h-7 px-2.5 rounded-z text-[13px] text-left", tab === t.id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>
            <t.icon size={14} strokeWidth={1.75} aria-hidden />{t.label}
          </button>
        ))}
      </nav>
      <div className="flex-1 min-w-0 flex flex-col">
        <Header title={TABS.find((t) => t.id === tab)!.label} />
        <div className="flex-1 overflow-auto"><div className="max-w-3xl p-5 space-y-6">
          {tab === "general" && <General />}
          {tab === "sync" && <SyncSettings />}
          {tab === "ai" && <AiSettings />}
          {tab === "budget" && <Budget />}
          {tab === "privacy" && <Privacy />}
          {tab === "data" && <Data />}
          {tab === "shortcuts" && <Shortcuts />}
          {tab === "voice" && <VoiceSettings />}
          {tab === "about" && <About />}
        </div></div>
      </div>
    </div>
  );
}

function Group({ title, children, desc }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div><h2 className="text-[13px] font-semibold">{title}</h2>{desc && <p className="text-xs text-muted mt-0.5">{desc}</p>}</div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function useSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const d = useData(() => getSetting(app.db, key, fallback), ["settings"], [key]);
  return [d.data ?? fallback, (v: T) => void setSetting(app.db, key, v).catch(reportError)];
}

function General() {
  const [theme, setT] = useState<ThemePref>(currentTheme());
  const [resident, setResident] = useSetting("automations.resident", false);
  const [keepAwake, setKeepAwake] = useSetting("terminal.keepAwake", true);
  const toast = useUi((s) => s.toast);
  const [city, setCity] = useSetting("weather.city", "");
  const [cityDraft, setCityDraft] = useState<string | null>(null);
  return (
    <>
      <Group title="Apariencia">
        <Segmented value={theme} onChange={(v) => { setT(v); setTheme(v); }} options={[{ value: "dark", label: "Oscuro" }, { value: "light", label: "Claro" }, { value: "system", label: "Sistema" }]} />
      </Group>
      <Group title="Ejecución en segundo plano" desc="Si está activado, cerrar la ventana la oculta en la bandeja del sistema y las automatizaciones siguen funcionando. Para salir del todo usa «Salir» en el icono de la bandeja.">
        <Toggle checked={resident} onChange={(v) => { setResident(v); void app.platform.setResident(v).catch(reportError); }} label="Mantener Zinc en la bandeja al cerrar la ventana" />
      </Group>
      <Group title="Mantener activo" desc="Mientras una terminal de IA esté trabajando (con salida en los últimos 5 minutos) Windows no suspende el equipo por inactividad; la pantalla sí puede apagarse. Cerrar la tapa NO lo evita: depende de «Opciones de energía» de Windows. Si lo cambias a «No hacer nada», un portátil cerrado en una mochila se calienta y gasta batería.">
        <Toggle checked={keepAwake} onChange={(v) => { setKeepAwake(v); void app.platform.setKeepAwake(v).catch(reportError); }} label="Mantener activo mientras la IA trabaja" />
        <Button size="sm" onClick={() => void app.platform.openPowerOptions().catch(reportError)}>Abrir Opciones de energía</Button>
      </Group>
      <Group title="Tiempo" desc="Ciudad para la tarjeta del tiempo de Inicio (Open-Meteo, sin GPS ni IP: solo se envía el nombre de la ciudad).">
        <Input aria-label="Ciudad" placeholder="Ciudad, p. ej. Madrid" value={cityDraft ?? city} onChange={(e) => setCityDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={() => { if (cityDraft !== null) setCity(cityDraft.trim()); setCityDraft(null); }} />
      </Group>
      <Group title="Música" desc="Control de Spotify desde Inicio con la extensión de Spicetify (debe estar instalado). Instalarla reinicia Spotify. El servidor de Zinc solo escucha en 127.0.0.1 y exige un token.">
        <Button size="sm" onClick={() => void (async () => {
          if (!(await confirmDialog("Esto copia la extensión de Zinc a Spicetify y ejecuta «spicetify apply», que reinicia Spotify. ¿Continuar?", { confirmText: "Instalar en Spotify" }))) return;
          toast(await app.platform.musicInstall(), "success");
        })().catch(reportError)}>Instalar en Spotify</Button>
      </Group>
      <Group title="Idioma"><p className="text-xs text-muted">Español. Los textos de la interfaz están centralizados para facilitar futuras traducciones.</p></Group>
    </>
  );
}

function VoiceSettings() {
  const toast = useUi((s) => s.toast);
  const status = useData(() => app.platform.voiceStatus(), []);
  const [model, setModel] = useSetting("voice.model", "base");
  const [busy, setBusy] = useState(false);
  const MB = { base: "148 MB", small: "488 MB" }[model as "base"] ?? "";
  const ready = status.data?.binary && status.data.models.includes(model);
  const install = async () => {
    if (!(await confirmDialog(`Se descargarán whisper.cpp (9 MB, github.com/ggml-org/whisper.cpp) y el modelo «${model}» (${MB}, huggingface.co/ggerganov/whisper.cpp). Cada archivo se comprueba con su huella SHA-256 antes de usarse. El audio nunca sale del equipo.`, { confirmText: "Descargar" }))) return;
    setBusy(true);
    try { await app.platform.voiceInstall(model); status.reload(); toast("Dictado listo", "success"); } catch (e) { reportError(e); } finally { setBusy(false); }
  };
  return (
    <>
      <Group title="Dictado" desc="Habla en el asistente con el botón del micrófono. La transcripción es local (whisper.cpp). «base» es rápido; «small» acierta más y pesa más.">
        <Select value={model} onChange={(e) => setModel(e.target.value)} className="w-48" aria-label="Modelo"><option value="base">base (148 MB)</option><option value="small">small (488 MB)</option></Select>
        <p className="text-xs text-muted">{ready ? "Instalado." : "Sin instalar."}</p>
        {!ready && <Button size="sm" icon={Download} disabled={busy} onClick={() => void install()}>{busy ? "Descargando…" : "Descargar dictado"}</Button>}
      </Group>
      <Group title="Leer en voz alta" desc="Usa las voces de Windows (Configuración de Windows → Hora e idioma → Voz). Hace falta una voz en español."><span /></Group>
    </>
  );
}

function AiSettings() {
  const toast = useUi((s) => s.toast);
  const cfgQ = useData(() => loadAiConfig(app.db), ["settings"]);
  const keys = useData(async () => Object.fromEntries(await Promise.all((["gemini", "anthropic", "openai"] as ProviderId[]).map(async (p) => [p, await app.platform.secretHas(`ai.${p}`).catch(() => false)]))) as Record<string, boolean>, ["settings"]);
  const [autoEnrich, setAutoEnrich] = useSetting("ai.autoEnrich", false);
  const [keyDraft, setKeyDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const cfg = cfgQ.data;
  if (!cfg) return null;
  const save = async (c: AiConfig) => { await setSetting(app.db, "ai.config", c).catch(reportError); };
  const setProv = (p: ProviderId, patch: Partial<AiConfig["providers"][ProviderId]>) => void save({ ...cfg, providers: { ...cfg.providers, [p]: { ...cfg.providers[p], ...patch } } });
  const saveKey = async (p: ProviderId) => {
    const k = keyDraft[p]?.trim();
    if (!k) return;
    try { await app.platform.secretSet(`ai.${p}`, k); setKeyDraft((d) => ({ ...d, [p]: "" })); setProv(p, { enabled: true }); toast("Clave guardada en el Administrador de credenciales de Windows", "success"); keys.reload(); } catch (e) { reportError(e); }
  };
  const loadModels = async (p: ProviderId) => {
    setLoading(p);
    try {
      const list = await makeProvider(app.platform, p, cfg.providers[p].baseUrl).listModels();
      const models = list.filter((m) => !m.embedding).map((m) => m.id);
      const emb = list.filter((m) => m.embedding).map((m) => m.id);
      await save({ ...cfg, providers: { ...cfg.providers, [p]: { ...cfg.providers[p], models, defaultModel: cfg.providers[p].defaultModel && models.includes(cfg.providers[p].defaultModel!) ? cfg.providers[p].defaultModel : undefined } } });
      await setSetting(app.db, `ai.embedModels.${p}`, emb);
      toast(`${PROVIDER_NAME[p]}: ${models.length} modelos disponibles`, "success");
    } catch (e) { reportError(e); } finally { setLoading(null); }
  };
  const allModels = (Object.keys(cfg.providers) as ProviderId[]).flatMap((p) => cfg.providers[p].models.map((m) => ({ p, m })));

  return (
    <>
      <Group title="Modo de funcionamiento" desc="El enrutador elige proveedor y modelo según este modo, la tarea, la privacidad del contexto y el presupuesto.">
        <Select value={cfg.mode} onChange={(e) => void save({ ...cfg, mode: e.target.value as AiMode })} className="w-72">
          {Object.entries(MODE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <p className="text-[11px] text-faint">{{ free: "Solo proveedores sin coste: Ollama local y Gemini en nivel gratuito. Nunca se hacen llamadas de pago.", balanced: "Modelos económicos para tareas sencillas y modelos mejores para análisis, dentro del presupuesto.", quality: "Prioriza el mejor modelo disponible dentro del presupuesto.", private: "Solo Ollama en este equipo. Ningún dato sale del ordenador." }[cfg.mode]}</p>
      </Group>
      {(Object.keys(cfg.providers) as ProviderId[]).map((p) => {
        const pc = cfg.providers[p];
        return (
          <Group key={p} title={PROVIDER_NAME[p]}>
            <div className="rounded-z border border-line p-3 space-y-3">
              <div className="flex items-center gap-3">
                <Toggle checked={pc.enabled} onChange={(v) => setProv(p, { enabled: v })} label="Activado" />
                {p !== "ollama" && (keys.data?.[p] ? <Badge tone="ok">Clave guardada</Badge> : <Badge>Sin clave</Badge>)}
                <Button size="sm" icon={RefreshCw} className="ml-auto" disabled={loading === p || (p !== "ollama" && !keys.data?.[p])} onClick={() => void loadModels(p)}>{loading === p ? "Comprobando…" : "Comprobar conexión y cargar modelos"}</Button>
              </div>
              {p !== "ollama" ? (
                <div className="flex gap-2">
                  <Input type="password" autoComplete="off" value={keyDraft[p] ?? ""} onChange={(e) => setKeyDraft((d) => ({ ...d, [p]: e.target.value }))} placeholder={keys.data?.[p] ? "Sustituir la clave API…" : "Pega tu clave API"} aria-label={`Clave API de ${PROVIDER_NAME[p]}`} />
                  <Button icon={KeyRound} onClick={() => void saveKey(p)} disabled={!keyDraft[p]?.trim()}>Guardar</Button>
                  {keys.data?.[p] && <Button variant="danger" icon={Trash2} onClick={async () => { if (await confirmDialog(`¿Eliminar la clave de ${PROVIDER_NAME[p]} del Administrador de credenciales?`)) { await app.platform.secretDelete(`ai.${p}`).catch(reportError); setProv(p, { enabled: false }); keys.reload(); } }}>Eliminar</Button>}
                </div>
              ) : (
                <Field label="URL local de Ollama" hint="Solo se admite localhost con puerto explícito.">
                  <Input defaultValue={pc.baseUrl} onBlur={(e) => setProv(p, { baseUrl: e.target.value.trim() || "http://localhost:11434" })} />
                </Field>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Modelo por defecto" hint={pc.models.length ? `${pc.models.length} modelos en la lista` : "Pulsa «Comprobar conexión» para obtener los modelos reales del proveedor."}>
                  <Select value={pc.defaultModel ?? ""} onChange={(e) => setProv(p, { defaultModel: e.target.value || undefined })} disabled={!pc.models.length}>
                    <option value="">Automático</option>{pc.models.map((m) => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </Field>
                <Field label="Prioridad (menor = preferido)"><Input type="number" min={0} max={9} value={pc.priority} onChange={(e) => setProv(p, { priority: Number(e.target.value) })} /></Field>
              </div>
              {p === "gemini" && <Toggle checked={!!pc.freeTier} onChange={(v) => setProv(p, { freeTier: v })} label="Uso el nivel gratuito de Gemini (las llamadas se contabilizan como coste 0; desactívalo si tu proyecto tiene facturación)" />}
            </div>
          </Group>
        );
      })}
      <Group title="Modelos por tarea" desc="Opcional. Si no eliges nada, el enrutador decide automáticamente.">
        <div className="grid grid-cols-2 gap-3">
          {(Object.keys(TASK_LABEL) as AiTask[]).filter((t) => t !== "embedding").map((t) => (
            <Field key={t} label={TASK_LABEL[t]}>
              <Select value={cfg.taskModels[t] ? `${cfg.taskModels[t]!.provider}|${cfg.taskModels[t]!.model}` : ""} onChange={(e) => { const [p, m] = e.target.value.split("|"); const tm = { ...cfg.taskModels }; if (p && m) tm[t] = { provider: p as ProviderId, model: m }; else delete tm[t]; void save({ ...cfg, taskModels: tm }); }}>
                <option value="">Automático</option>{allModels.map(({ p, m }) => <option key={`${p}|${m}`} value={`${p}|${m}`}>{PROVIDER_NAME[p]} · {m}</option>)}
              </Select>
            </Field>
          ))}
        </div>
      </Group>
      <EmbeddingSettings cfg={cfg} save={save} />
      <Group title="Análisis automático">
        <Toggle checked={autoEnrich} onChange={setAutoEnrich} label="Analizar con IA los documentos al importarlos (resumen, etiquetas y conceptos sugeridos)" />
        <p className="text-[11px] text-faint">Respeta la privacidad de cada documento y el presupuesto. Desactivado por defecto.</p>
      </Group>
    </>
  );
}

function EmbeddingSettings({ cfg, save }: { cfg: AiConfig; save: (c: AiConfig) => Promise<void> }) {
  const p = cfg.embeddings.provider;
  const models = useData(async () => (p === "none" ? [] : await getSetting<string[]>(app.db, `ai.embedModels.${p}`, [])), ["settings"], [p]);
  return (
    <Group title="Búsqueda semántica (embeddings)" desc="Mejora la recuperación de contexto. Con Ollama todo se calcula en local. Sin embeddings, Zinc usa búsqueda de texto completo y el grafo.">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Proveedor"><Select value={p} onChange={(e) => void save({ ...cfg, embeddings: { provider: e.target.value as ProviderId | "none" } })}>
          <option value="none">Desactivado</option>{(Object.keys(cfg.providers) as ProviderId[]).map((x) => <option key={x} value={x}>{PROVIDER_NAME[x]}</option>)}
        </Select></Field>
        <Field label="Modelo" hint={p !== "none" && !models.data?.length ? "Carga los modelos del proveedor o escribe el nombre exacto." : undefined}>
          {models.data?.length ? (
            <Select value={cfg.embeddings.model ?? ""} onChange={(e) => void save({ ...cfg, embeddings: { ...cfg.embeddings, model: e.target.value || undefined } })} disabled={p === "none"}>
              <option value="">Elige un modelo</option>{models.data.map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
          ) : <Input disabled={p === "none"} defaultValue={cfg.embeddings.model ?? ""} onBlur={(e) => void save({ ...cfg, embeddings: { ...cfg.embeddings, model: e.target.value.trim() || undefined } })} />}
        </Field>
      </div>
    </Group>
  );
}

function Budget() {
  const b = useData(() => loadBudget(app.db), ["settings"]);
  const pricing = useData(() => loadPricing(app.db), ["settings"]);
  const usage = useData(() => app.db.query<{ provider: string; model: string; n: number; usd: number; tin: number; tout: number; errors: number }>(
    `SELECT provider, model, count(*) AS n, sum(cost_usd) AS usd, sum(coalesce(input_tokens,0)) AS tin, sum(coalesce(output_tokens,0)) AS tout, sum(result <> 'ok') AS errors
     FROM ai_usage WHERE created_at >= date('now','start of month') GROUP BY provider, model ORDER BY usd DESC, n DESC`), ["ai", "settings"]);
  const [newKey, setNewKey] = useState("");
  if (!b.data || !pricing.data) return null;
  const budget = b.data;
  const save = (p: Partial<BudgetConfig>) => void setSetting(app.db, "ai.budget", { ...budget, ...p }).catch(reportError);
  const savePricing = (p: Pricing) => void setSetting(app.db, "ai.pricing", p).catch(reportError);
  const num = (v: string) => Math.max(0, Number(v) || 0);
  return (
    <>
      <Group title="Límites de gasto (USD)" desc="El presupuesto empieza en 0: ninguna llamada de pago se realiza hasta que configures un límite. Las llamadas con precio desconocido se rechazan.">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Diario"><Input type="number" min={0} step={0.01} defaultValue={budget.dailyUsd} onBlur={(e) => save({ dailyUsd: num(e.target.value) })} /></Field>
          <Field label="Semanal"><Input type="number" min={0} step={0.01} defaultValue={budget.weeklyUsd} onBlur={(e) => save({ weeklyUsd: num(e.target.value) })} /></Field>
          <Field label="Mensual"><Input type="number" min={0} step={0.01} defaultValue={budget.monthlyUsd} onBlur={(e) => save({ monthlyUsd: num(e.target.value) })} /></Field>
          <Field label="Máx. peticiones al día"><Input type="number" min={0} defaultValue={budget.maxRequestsPerDay} onBlur={(e) => save({ maxRequestsPerDay: num(e.target.value) })} /></Field>
          <Field label="Pedir confirmación por encima de"><Input type="number" min={0} step={0.01} defaultValue={budget.confirmAboveUsd} onBlur={(e) => save({ confirmAboveUsd: num(e.target.value) })} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {(["gemini", "anthropic", "openai"] as ProviderId[]).map((p) => (
            <Field key={p} label={`Límite mensual ${PROVIDER_NAME[p]}`} hint="Vacío = solo límites globales">
              <Input type="number" min={0} step={0.01} defaultValue={budget.perProviderMonthlyUsd[p] ?? ""} onBlur={(e) => { const m = { ...budget.perProviderMonthlyUsd }; if (e.target.value === "") delete m[p]; else m[p] = num(e.target.value); save({ perProviderMonthlyUsd: m }); }} />
            </Field>
          ))}
        </div>
        <Button size="sm" icon={RotateCcw} onClick={async () => { if (await confirmDialog("¿Restablecer los límites a cero?", { danger: false })) save(DEFAULT_BUDGET); }}>Restablecer a cero</Button>
      </Group>
      <Group title="Precios por modelo (USD por millón de tokens)" desc="Introduce los precios oficiales vigentes. Zinc no incluye precios fijos porque cambian con frecuencia.">
        <table className="w-full text-xs">
          <thead className="text-faint text-left"><tr><th className="font-normal pb-1">Proveedor/modelo</th><th className="font-normal">Entrada</th><th className="font-normal">Salida</th><th /></tr></thead>
          <tbody>
            {Object.entries(pricing.data).map(([k, v]) => (
              <tr key={k}>
                <td className="py-0.5 pr-2 font-mono">{k}</td>
                <td><Input type="number" min={0} step={0.01} defaultValue={v.input} onBlur={(e) => savePricing({ ...pricing.data!, [k]: { ...v, input: num(e.target.value) } })} /></td>
                <td><Input type="number" min={0} step={0.01} defaultValue={v.output} onBlur={(e) => savePricing({ ...pricing.data!, [k]: { ...v, output: num(e.target.value) } })} /></td>
                <td><button type="button" aria-label={`Quitar precio de ${k}`} className="px-2 text-faint hover:text-fg" onClick={() => { const n = { ...pricing.data! }; delete n[k]; savePricing(n); }}><X size={13} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (/^(gemini|anthropic|openai)\/.+/.test(newKey.trim())) { savePricing({ ...pricing.data!, [newKey.trim()]: { input: 0, output: 0 } }); setNewKey(""); } }}>
          <Input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="proveedor/modelo, p. ej. openai/<nombre-del-modelo>" className="font-mono" />
          <Button type="submit" icon={Plus}>Añadir</Button>
        </form>
      </Group>
      <Group title="Uso este mes">
        {!usage.data?.length ? <p className="text-xs text-muted">Sin llamadas registradas este mes.</p> : (
          <table className="w-full text-xs">
            <thead className="text-faint text-left"><tr><th className="font-normal pb-1">Proveedor · modelo</th><th className="font-normal">Llamadas</th><th className="font-normal">Tokens (ent./sal.)</th><th className="font-normal">Errores</th><th className="font-normal text-right">Coste</th></tr></thead>
            <tbody>{usage.data.map((u) => <tr key={`${u.provider}${u.model}`} className="border-t border-line"><td className="py-1">{PROVIDER_NAME[u.provider as ProviderId] ?? u.provider} · {u.model}</td><td>{u.n}</td><td>{u.tin.toLocaleString("es-ES")} / {u.tout.toLocaleString("es-ES")}</td><td>{u.errors}</td><td className="text-right">{u.usd.toFixed(4)} USD</td></tr>)}</tbody>
          </table>
        )}
      </Group>
    </>
  );
}

function Privacy() {
  const cfg = useData(() => loadAiConfig(app.db), ["settings"]);
  const [defPrivacy, setDefPrivacy] = useSetting<Privacy>("privacy.defaultDocument", "private");
  return (
    <>
      <Group title="Niveles de privacidad" desc="Cada documento tiene un nivel. Excluido: nunca llega a ningún modelo. Solo local: únicamente Ollama. Confidencial: solo local salvo que lo permitas abajo.">
        <Field label="Privacidad por defecto de nuevas notas"><Select value={defPrivacy} onChange={(e) => setDefPrivacy(e.target.value as Privacy)} className="w-64">{Object.entries(PRIVACY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        {cfg.data && <Toggle checked={cfg.data.allowConfidentialExternal} onChange={(v) => void setSetting(app.db, "ai.config", { ...cfg.data!, allowConfidentialExternal: v }).catch(reportError)} label="Permitir enviar documentos confidenciales a proveedores externos" />}
      </Group>
      <Group title="Garantías">
        <ul className="text-xs text-muted list-disc pl-5 space-y-1">
          <li>Las claves API se guardan en el Administrador de credenciales de Windows; la interfaz nunca las lee.</li>
          <li>El contenido de correos, páginas web y archivos se trata como datos no fiables y se envía a la IA delimitado como datos, nunca como instrucciones.</li>
          <li>Las acciones de la IA que modifican información requieren siempre tu confirmación.</li>
          <li>Las exportaciones nunca incluyen credenciales.</li>
        </ul>
      </Group>
    </>
  );
}

function Data() {
  const toast = useUi((s) => s.toast);
  const info = useData(() => app.platform.dataInfo(), []);
  const backups = useData(() => app.platform.backupList(null), ["settings"]);
  const [retention, setRetention] = useSetting("backups.retention", 14);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } catch (e) { reportError(e); } finally { setBusy(false); } };
  const saveTo = async (name: string, ext: string, content: () => Promise<string>) => run(async () => {
    const p = await app.platform.pickSave(name, ext);
    if (!p) return;
    await app.platform.writeText(p, await content());
    toast(`Exportado a ${p}`, "success");
  });
  return (
    <>
      <Group title="Carpeta de datos" desc="Base de datos, archivos importados y copias de seguridad. Cambiarla requiere reiniciar Zinc; los datos existentes no se mueven automáticamente.">
        <div className="flex items-center gap-2 text-xs"><code className="flex-1 truncate rounded-z border border-line bg-surface px-2 py-1">{info.data?.dataDir}</code>
          <Button icon={FolderOpen} onClick={() => void run(async () => {
            const dir = await app.platform.pickFolder();
            if (!dir || !(await confirmDialog(`¿Usar «${dir}» como carpeta de datos a partir del próximo inicio?`, { danger: false, detail: "Copia antes tu carpeta actual si quieres conservar los datos allí." }))) return;
            await app.platform.setDataDir(dir); toast("Reinicia Zinc para aplicar el cambio");
          })}>Cambiar…</Button>
        </div>
      </Group>
      <Group title="Copias de seguridad" desc="Instantáneas completas y consistentes de la base de datos (VACUUM INTO). La automatización «Copia de seguridad» puede hacerlas a diario.">
        <div className="flex items-center gap-2">
          <Button variant="primary" disabled={busy} onClick={() => void run(async () => { const b = await createBackup(app.db, app.platform, null, "manual"); toast(`Copia creada (${(b.size / 1024 / 1024).toFixed(1)} MB)`, "success"); backups.reload(); })}>Crear copia ahora</Button>
          <Field label="Conservar copias automáticas" className="ml-auto w-48"><Input type="number" min={1} max={365} defaultValue={retention} onBlur={(e) => setRetention(Math.max(1, Number(e.target.value) || 14))} /></Field>
        </div>
        <ul className="divide-y divide-line rounded-z border border-line">
          {backups.data?.map((b) => (
            <li key={b.abs} className="flex items-center gap-2 px-3 py-1.5 text-xs">
              <span className="flex-1 truncate font-mono">{b.rel}</span>
              <span className="text-faint">{(b.size / 1024 / 1024).toFixed(1)} MB · {fmtDate(new Date(b.mtime * 1000).toISOString(), true)}</span>
              <Button size="sm" icon={ShieldCheck} disabled={busy} onClick={() => void run(async () => { const r = await verifyBackup(app.db, app.platform, b.abs); toast(r.ok ? `Copia íntegra (esquema v${r.schemaVersion})` : `Copia dañada: ${r.result}`, r.ok ? "success" : "error"); })}>Verificar</Button>
              <Button size="sm" icon={RotateCcw} disabled={busy} onClick={() => void run(async () => {
                if (!(await confirmDialog(`¿Restaurar «${b.rel}»?`, { confirmText: "Restaurar", detail: "La base de datos actual se guardará antes como copia «pre-restore». Zinc se recargará." }))) return;
                await restoreBackup(app.platform, b.abs); location.reload();
              })}>Restaurar</Button>
              <Button size="sm" variant="danger" icon={Trash2} disabled={busy} onClick={() => void run(async () => { if (await confirmDialog(`¿Eliminar la copia «${b.rel}»?`)) { await app.platform.backupDelete(b.abs); backups.reload(); } })} aria-label="Eliminar copia" />
            </li>
          ))}
          {!backups.data?.length && <li className="px-3 py-3 text-xs text-faint">Aún no hay copias.</li>}
        </ul>
      </Group>
      <Group title="Exportar" desc="Formatos abiertos. Las exportaciones nunca contienen claves ni credenciales.">
        <div className="flex flex-wrap gap-2">
          <Button icon={Download} disabled={busy} onClick={() => void saveTo("zinc-export.json", "json", () => exportJson(app.db))}>Todo (JSON)</Button>
          <Button icon={Download} disabled={busy} onClick={() => void run(async () => { const dir = await app.platform.pickFolder(); if (!dir) return; const n = await exportMarkdown(app.db, app.platform, dir); toast(`${n} notas exportadas en Markdown`, "success"); })}>Notas (Markdown)</Button>
          <Button icon={Download} disabled={busy} onClick={() => void saveTo("zinc-tareas.csv", "csv", () => exportTasksCsv(app.db))}>Tareas (CSV)</Button>
        </div>
      </Group>
      <Group title="Restablecer">
        <Button variant="danger" onClick={async () => { if (await confirmDialog("¿Restablecer los ajustes del grafo y de la interfaz? Tus datos no se tocan.")) { await resetSettings(app.db, "graph.").catch(reportError); try { Object.keys(localStorage).filter((k) => k.startsWith("zinc.")).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ } toast("Ajustes de interfaz restablecidos", "success"); } }}>Restablecer ajustes de interfaz</Button>
      </Group>
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Ctrl+K / Ctrl+P", "Buscar y paleta de comandos"], ["Ctrl+Mayús+N", "Captura rápida"], ["Ctrl+N", "Nueva nota"], ["Ctrl+B", "Plegar barra lateral"],
  ["Ctrl+.", "Panel contextual"], ["Alt+← / Alt+→", "Atrás / adelante"], ["Ctrl+1…9", "Ir a una sección"], ["Ctrl+S", "Guardar nota"],
  ["Ctrl+E", "Alternar edición / vista previa"], ["Ctrl+clic en [[enlace]]", "Abrir nota enlazada"], ["Ctrl+C / Ctrl+V (terminal)", "Copiar selección / pegar"],
];
function Shortcuts() {
  return <table className="text-[13px]"><tbody>{SHORTCUTS.map(([k, v]) => <tr key={k}><td className="pr-6 py-1"><kbd className="rounded-[3px] border border-line bg-surface px-1.5 text-xs font-mono">{k}</kbd></td><td className="text-muted">{v}</td></tr>)}</tbody></table>;
}

function About() {
  const info = useData(() => app.platform.dataInfo(), []);
  const version = useData(() => getVersion(), []);
  const { update, checking, check, install, progress } = useUpdates();
  return (
    <div className="text-[13px] space-y-2">
      <p><span className="font-semibold">Zinc</span> {version.data} · segundo cerebro local con terminal de IA. Las actualizaciones se comprueban solas al abrir la app y cada 6 horas.</p>
      <div className="flex items-center gap-2 py-1">
        <Button icon={RefreshCw} disabled={checking || progress !== null} onClick={() => void check(true)}>{checking ? "Buscando…" : "Buscar actualizaciones"}</Button>
        {update && <Button variant="primary" icon={Download} disabled={progress !== null} onClick={() => void install()}>{progress === null ? `Instalar ${update.version}` : `Descargando… ${progress}%`}</Button>}
      </div>
      <p className="text-muted text-xs">Esquema de base de datos v{SCHEMA_VERSION} · datos en {info.data?.dataDir}</p>
      <p className="text-muted text-xs">Local primero: todos los datos viven en este equipo. Las integraciones externas son opcionales y requieren tu autorización.</p>
    </div>
  );
}

/** «Todo Zinc»: the database (goals, diary, library, activity, settings…) and the library files, on demand. */
function AllOfZinc() {
  const toast = useUi((s) => s.toast);
  const [principal, setPrincipal] = useSetting(PRINCIPAL_KEY, true);
  const last = useData(() => lastSyncAt(app.db), ["settings"]);
  const [busy, setBusy] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Manifest | null>(null);
  const run = async () => {
    setBusy("Buscando cambios…");
    try {
      const r = await syncNow(app.db, (n) => setBusy(`Recibiendo ${n} archivos del otro equipo…`));
      if (r.kind === "imported") { toast(`Datos de «${r.from}» recibidos. Recargando…`, "success"); location.reload(); return; }
      if (r.kind === "conflict") setConflict(r.peer);
      else toast(r.kind === "exported" ? "Enviado. El otro equipo lo recibirá al pulsar «Sincronizar ahora»." : r.kind === "no-peer" ? "Empareja primero otro equipo." : "Todo al día.", "success");
    } catch (e) { reportError(e); }
    setBusy(null);
  };
  const resolve = async (keep: "mine" | "theirs") => {
    const peer = conflict!;
    setConflict(null); setBusy(keep === "theirs" ? "Recibiendo…" : "Enviando…");
    try {
      await resolveConflict(app.db, peer, keep);
      if (keep === "theirs") { location.reload(); return; }
      toast("Se conservan los datos de este equipo y se envían al otro.", "success");
    } catch (e) { reportError(e); }
    setBusy(null);
  };
  return (
    <Group title="Todo Zinc en tus equipos" desc="Además de la bóveda: objetivos con sus hitos, diario, biblioteca, actividad, conversaciones, automatizaciones y ajustes. Este equipo envía sus cambios cada 15 minutos y al cerrar; «Sincronizar ahora» trae los del otro (Zinc se recarga). Tema, paneles, claves de IA y modelos locales se quedan en cada equipo; las integraciones de carpeta guardan rutas de un equipo, así que en el otro hay que volver a elegir la carpeta.">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" icon={RefreshCw} disabled={!!busy || !!conflict} onClick={() => void run()}>Sincronizar ahora</Button>
        <span role="status" className="text-xs text-muted">{busy ?? (last.data ? `Última sincronización: ${new Date(last.data).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}` : "Aún no se ha sincronizado")}</span>
      </div>
      {conflict && (
        <div role="alert" className="z-fade rounded-z border border-warn/40 bg-warn/10 px-3 py-2 text-xs space-y-2">
          <p>Los dos equipos han cambiado datos desde la última sincronización (o es la primera y los dos tienen datos propios). ¿Con cuáles te quedas? Las notas de la bóveda no se pierden en ningún caso, y los datos que se descartan quedan en una copia <code>pre-restore</code> en Datos y copias.</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void resolve("mine")}>Este equipo</Button>
            <Button size="sm" onClick={() => void resolve("theirs")}>«{conflict.name}» ({new Date(conflict.exportedAt).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })})</Button>
            <Button size="sm" variant="ghost" onClick={() => setConflict(null)}>Ahora no</Button>
          </div>
        </div>
      )}
      <Toggle checked={principal} onChange={setPrincipal} label="Equipo principal: aquí se ejecutan las automatizaciones" />
      <p className="text-xs text-faint">Marca solo uno de tus equipos como principal, para que los resúmenes, copias y conectores no se ejecuten dos veces.</p>
    </Group>
  );
}

function SyncSettings() {
  const toast = useUi((s) => s.toast);
  const vault = useData(() => app.platform.vaultDir(), []);
  const [status, setStatus] = useState<Awaited<ReturnType<typeof syncStatus>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);
  const [chats, setChats] = useState<boolean | null>(null);
  const [dev, setDev] = useState<boolean | null>(null);
  const [folders, setFolders] = useState<{ others: number; mismatches: WorkFolder[] } | null>(null);
  // While chat sync is on, keep comparing working folders with the other devices (their answer arrives via sync).
  useEffect(() => {
    if (!chats || !vault.data) { setFolders(null); return; }
    let stop = false;
    const check = () => void shareWorkFolder(vault.data!).then((f) => !stop && setFolders(f), () => {});
    check();
    const t = setInterval(check, 10000);
    return () => { stop = true; clearInterval(t); };
  }, [chats, vault.data]);
  useEffect(() => {
    if (!vault.data) return;
    let stop = false;
    const refresh = () => syncStatus().then((s) => { if (!stop) { setStatus(s); setError(null); } }, (e) => !stop && setError(String(e)));
    void configureSync(vault.data).then(() => { void chatSyncEnabled().then((v) => !stop && setChats(v)); void groupSyncEnabled(DEV_FOLDERS).then((v) => !stop && setDev(v)); return refresh(); }, (e) => setError(String(e)));
    const t = setInterval(refresh, 4000);
    return () => { stop = true; clearInterval(t); };
  }, [vault.data]);
  const add = async (devId: string, devName: string) => {
    try { await addDevice(vault.data!, devId, devName); setId(""); setName(""); toast("Dispositivo añadido. Añade también este equipo en el otro dispositivo.", "success"); setStatus(await syncStatus()); }
    catch (e) { reportError(e); }
  };
  if (error) return (
    <Group title="La sincronización no está disponible" desc="Zinc usa Syncthing, incluido en el instalador, para sincronizar la bóveda por tu red local.">
      <p className="text-xs text-danger whitespace-pre-wrap">{error}</p>
    </Group>
  );
  if (!status) return <p className="text-xs text-muted">Iniciando la sincronización…</p>;
  return (
    <>
      <Group title="Este dispositivo" desc="Tu bóveda (notas, tareas, proyectos y objetivos) se sincroniza sola con los dispositivos emparejados que estén en la misma red wifi, como SyncTrayzor. Sin servidores ni Internet.">
        <div className="flex items-center gap-2">
          <code className="text-[12px] bg-surface-2 rounded-md px-2 py-1 select-all">{status.myId}</code>
          <Button size="sm" icon={copied ? Check : Copy} onClick={() => { void navigator.clipboard.writeText(status.myId); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copiado" : "Copiar ID"}</Button>
        </div>
        <p className="text-xs text-muted">
          Estado de la bóveda: {status.state === "idle" ? "al día" : status.state === "syncing" ? `sincronizando (${status.needFiles} archivos pendientes)` : status.state === "scanning" ? "buscando cambios" : status.state}
        </p>
      </Group>
      {status.devices.length > 0 && <AllOfZinc />}
      {status.pending.length > 0 && (
        <Group title="Quieren conectarse" desc="Estos dispositivos de tu red han pedido sincronizar con este equipo.">
          {status.pending.map((p) => (
            <div key={p.id} className="z-fade flex items-center gap-2 rounded-md border border-accent/40 p-2">
              <Wifi size={14} className="text-accent" aria-hidden />
              <span className="flex-1 text-[13px]">{p.name || "Dispositivo"} <span className="text-[11px] text-faint">{p.id.slice(0, 15)}… · {p.address}</span></span>
              <Button size="sm" variant="primary" onClick={() => void add(p.id, p.name)}>Aceptar</Button>
            </div>
          ))}
        </Group>
      )}
      <Group title="Dispositivos emparejados">
        {!status.devices.length ? <p className="text-xs text-faint">Ninguno todavía. Abre Zinc en otro equipo de la misma red, copia su ID y añádelo aquí (y este en aquel).</p> : (
          <ul className="space-y-1.5">
            {status.devices.map((d) => (
              <li key={d.id} className="flex items-center gap-2 rounded-md border border-line p-2">
                <span className={cx("h-2 w-2 rounded-full", d.connected ? "bg-ok" : "bg-faint")} />
                <span className="flex-1 text-[13px]">{d.name} <span className="text-[11px] text-faint">{d.connected ? `conectado · ${d.address}` : "sin conexión"}</span></span>
                <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => { if (await confirmDialog(`¿Dejar de sincronizar con «${d.name}»?`, { confirmText: "Quitar", detail: "Los archivos de ambos equipos se conservan." })) await removeDevice(vault.data!, d.id).then(async () => setStatus(await syncStatus())).catch(reportError); }}>Quitar</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2 pt-1">
          <Field label="ID del otro dispositivo" className="flex-1"><Input value={id} onChange={(e) => setId(e.target.value)} placeholder="XXXXXXX-XXXXXXX-…" /></Field>
          <Field label="Nombre" className="w-44"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Portátil" /></Field>
          <Button icon={Plus} disabled={!isDeviceId(id)} onClick={() => void add(id, name)}>Añadir</Button>
        </div>
      </Group>
      <Group title="Conversaciones de Claude Code y Codex" desc="Empieza un chat en un equipo y continúalo en el otro (botón «Continuar chat» de la terminal). Actívalo en los dos equipos.">
        <Toggle checked={!!chats} disabled={chats === null} label="Sincronizar también las conversaciones"
          onChange={async (on) => { try { await setChatSync(vault.data!, on); setChats(on); toast(on ? "Activado. Actívalo también en el otro equipo, con la bóveda en la misma carpeta" : "Las conversaciones ya no se sincronizan (se conservan en cada equipo)", "success"); } catch (e) { reportError(e); } }} />
        {chats && folders && (
          <div role="status" className={cx("z-fade rounded-z border px-3 py-2 text-xs space-y-1",
            folders.mismatches.length ? "border-warn/40 bg-warn/10" : folders.others ? "border-ok/40 bg-ok/10" : "border-line bg-surface")}>
            {!folders.others && <p>Esperando al otro equipo: activa este interruptor también allí. Los dos deben trabajar en la misma carpeta: <code>{vault.data}</code></p>}
            {!!folders.others && !folders.mismatches.length && <p className="text-ok">Los equipos trabajan en la misma carpeta (<code>{vault.data}</code>): los chats se pueden continuar en cualquiera.</p>}
            {folders.mismatches.map((m) => (
              <p key={m.id}><b>{m.name}</b> trabaja en <code>{m.folder}</code> y este equipo en <code>{vault.data}</code>. Para continuar los chats, pon la bóveda en la misma ruta en los dos (Configuración → Datos y copias → carpeta de datos).</p>
            ))}
          </div>
        )}
        <ul className="text-xs text-muted list-disc pl-5 space-y-1">
          <li>Solo viajan las conversaciones (<code>.claude\projects</code> y <code>.codex\sessions</code>). Tus inicios de sesión y ajustes no salen de cada equipo.</li>
          <li>Claude agrupa los chats por carpeta: para continuar uno, ábrelo en la misma ruta en los dos equipos (por ejemplo la bóveda o <code>develop\Zinc</code>).</li>
          <li>Usa cada conversación en un equipo a la vez: si se escribe a la vez en los dos, Syncthing guarda ambas versiones sin mezclarlas.</li>
        </ul>
      </Group>
      <Group title="Entorno de desarrollo" desc="Para compilar y publicar Zinc desde cualquiera de tus equipos sin copiar nada a mano. Actívalo en los dos.">
        <Toggle checked={!!dev} disabled={dev === null} label="Sincronizar claves de firma y skills de Claude"
          onChange={async (on) => { try { await setGroupSync(vault.data!, on, DEV_FOLDERS); setDev(on); toast(on ? "Activado. Actívalo también en el otro equipo" : "Ya no se sincroniza (se conserva en cada equipo)", "success"); } catch (e) { reportError(e); } }} />
        <ul className="text-xs text-muted list-disc pl-5 space-y-1">
          <li>Viajan <code>.tauri</code> (la clave que firma las actualizaciones de Zinc) y <code>.claude\skills</code>, <code>agents</code> y <code>commands</code>. Solo a los equipos que emparejas, cifrado.</li>
          <li>El código viaja por GitHub, no por aquí. Rust y Node se instalan en cada equipo; los inicios de sesión no salen de él.</li>
        </ul>
      </Group>
      <Group title="Seguridad">
        <ul className="text-xs text-muted list-disc pl-5 space-y-1">
          <li>Solo se sincronizan los dispositivos que tú emparejas; la conexión va cifrada de extremo a extremo (TLS de Syncthing).</li>
          <li>Descubrimiento por Internet y servidores de retransmisión desactivados: solo red local.</li>
          <li>Los archivos borrados o sobrescritos por otro dispositivo se guardan 14 días en <code>.stversions</code> dentro de la bóveda.</li>
        </ul>
      </Group>
    </>
  );
}
