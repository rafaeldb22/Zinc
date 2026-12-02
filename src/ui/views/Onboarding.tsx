import { useState } from "react";
import { FolderOpen, Cpu, Shield, Check } from "lucide-react";
import { app } from "../../app";
import { setSetting } from "../../core/services/settings";
import { loadAiConfig } from "../../ai/client";
import { MODE_LABEL, type AiMode } from "../../ai/types";
import { useData } from "../hooks";
import { reportError } from "../store";
import { Button, Field, Input, Segmented, Select, Toggle, cx } from "../kit";
import { currentTheme, setTheme, type ThemePref } from "../theme";
import { PRIVACY_LABEL } from "./Notes";
import type { Privacy } from "../../core/services/documents";

const STEPS = ["Bienvenida", "Datos", "Inteligencia artificial", "Privacidad", "Listo"];

/** First-run wizard. Everything here can be changed later in Configuración; nothing external is contacted. */
export default function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [theme, setT] = useState<ThemePref>(currentTheme());
  const [mode, setMode] = useState<AiMode>("free");
  const [ollama, setOllama] = useState(false);
  const [ollamaUrl, setOllamaUrl] = useState("http://localhost:11434");
  const [journal, setJournal] = useState<Privacy>("local_only");
  const [resident, setResident] = useState(false);
  const info = useData(() => app.platform.dataInfo(), []);
  const [newDir, setNewDir] = useState<string | null>(null);

  const finish = async () => {
    try {
      const cfg = await loadAiConfig(app.db);
      await setSetting(app.db, "ai.config", { ...cfg, mode, providers: { ...cfg.providers, ollama: { ...cfg.providers.ollama, enabled: ollama, baseUrl: ollamaUrl } } });
      await setSetting(app.db, "privacy.journal", journal);
      await setSetting(app.db, "automations.resident", resident);
      await app.platform.setResident(resident).catch(() => {});
      if (newDir) await app.platform.setDataDir(newDir);
      await setSetting(app.db, "onboarding.done", true);
      onDone();
    } catch (e) { reportError(e); }
  };

  return (
    <div className="h-full grid place-items-center p-6">
      <div className="w-[560px] max-w-full rounded-z border border-line bg-surface">
        <div className="flex gap-1 px-5 pt-4">{STEPS.map((s, i) => <div key={s} className={cx("h-0.5 flex-1 rounded", i <= step ? "bg-accent" : "bg-surface-2")} title={s} />)}</div>
        <div className="p-6 min-h-[320px] space-y-4">
          {step === 0 && (<>
            <img src="/zinc.svg" alt="" className="h-9 w-9" />
            <h1 className="text-[18px] font-semibold">Bienvenido a Zinc</h1>
            <p className="text-[13px] text-muted leading-relaxed">Tu sistema operativo personal y segundo cerebro. Notas, documentos, tareas, calendario, proyectos y objetivos en un mismo lugar, conectados en un grafo de conocimiento y con un asistente de IA opcional.</p>
            <p className="text-[13px] text-muted leading-relaxed">Todo se guarda en este equipo. Nada se envía a internet salvo que tú lo configures.</p>
            <Field label="Tema"><Segmented value={theme} onChange={(v) => { setT(v); setTheme(v); }} options={[{ value: "dark", label: "Oscuro" }, { value: "light", label: "Claro" }, { value: "system", label: "Sistema" }]} /></Field>
          </>)}
          {step === 1 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><FolderOpen size={16} aria-hidden />Dónde se guardan tus datos</h2>
            <p className="text-[13px] text-muted">Base de datos, archivos importados y copias de seguridad viven en esta carpeta.</p>
            <code className="block rounded-z border border-line bg-bg px-2 py-1.5 text-xs truncate">{newDir ?? info.data?.dataDir}</code>
            <Button icon={FolderOpen} onClick={() => void app.platform.pickFolder().then((d) => d && setNewDir(d)).catch(reportError)}>Usar otra carpeta…</Button>
            {newDir && <p className="text-[11px] text-warn">La nueva carpeta se usará tras reiniciar Zinc.</p>}
            <Toggle checked={resident} onChange={setResident} label="Mantener Zinc en la bandeja del sistema al cerrar la ventana (para automatizaciones)" />
          </>)}
          {step === 2 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><Cpu size={16} aria-hidden />Inteligencia artificial</h2>
            <p className="text-[13px] text-muted">Zinc funciona sin IA. Si la activas, el presupuesto de pago empieza en 0: no habrá gastos hasta que configures límites en Configuración.</p>
            <Field label="Modo"><Select value={mode} onChange={(e) => setMode(e.target.value as AiMode)}>{Object.entries(MODE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Toggle checked={ollama} onChange={setOllama} label="Tengo Ollama instalado en este equipo (IA local y privada)" />
            {ollama && <Field label="URL de Ollama"><Input value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} /></Field>}
            <p className="text-[11px] text-faint">Las claves de Gemini, Claude u OpenAI se añaden en Configuración → Inteligencia artificial y se guardan en el Administrador de credenciales de Windows.</p>
          </>)}
          {step === 3 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><Shield size={16} aria-hidden />Privacidad</h2>
            <p className="text-[13px] text-muted">Cada documento tiene un nivel de privacidad. «Excluido» nunca llega a ningún modelo; «Solo local» solo se procesa con Ollama.</p>
            <Field label="Privacidad de tu diario"><Select value={journal} onChange={(e) => setJournal(e.target.value as Privacy)}>{Object.entries(PRIVACY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          </>)}
          {step === 4 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><Check size={16} aria-hidden />Todo listo</h2>
            <ul className="text-[13px] text-muted list-disc pl-5 space-y-1">
              <li><kbd className="font-mono text-xs">Ctrl+K</kbd> busca cualquier cosa y ejecuta comandos.</li>
              <li><kbd className="font-mono text-xs">Ctrl+Mayús+N</kbd> captura una idea al vuelo.</li>
              <li>Arrastra archivos a la ventana para importarlos a la biblioteca.</li>
              <li>Enlaza notas con <code>[[Título]]</code> y míralas conectadas en el grafo.</li>
            </ul>
          </>)}
        </div>
        <div className="flex justify-between px-6 py-3 border-t border-line">
          <Button variant="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>Atrás</Button>
          {step < STEPS.length - 1 ? <Button variant="primary" onClick={() => setStep(step + 1)}>Siguiente</Button> : <Button variant="primary" onClick={() => void finish()}>Empezar</Button>}
        </div>
      </div>
    </div>
  );
}
