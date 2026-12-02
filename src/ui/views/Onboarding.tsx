import { useState } from "react";
import { FolderOpen, SquareTerminal, Wifi, Check } from "lucide-react";
import { app } from "../../app";
import { setSetting } from "../../core/services/settings";
import { useData } from "../hooks";
import { reportError } from "../store";
import { Button, Field, Segmented, Toggle, cx } from "../kit";
import { currentTheme, setTheme, type ThemePref } from "../theme";

const STEPS = ["Bienvenida", "Datos", "IA en la terminal", "Sincronización", "Listo"];

/** First-run wizard. Everything here can be changed later in Configuración; nothing external is contacted. */
export default function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [theme, setT] = useState<ThemePref>(currentTheme());
  const [resident, setResident] = useState(false);
  const info = useData(() => app.platform.dataInfo(), []);
  const [newDir, setNewDir] = useState<string | null>(null);

  const finish = async () => {
    try {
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
            <p className="text-[13px] text-muted leading-relaxed">Tu segundo cerebro, con una terminal de IA dentro. Trabaja con Claude Code o Codex y deja que la IA guarde sola lo que aprendéis en notas, tareas, proyectos y objetivos.</p>
            <p className="text-[13px] text-muted leading-relaxed">Todo son archivos Markdown en una bóveda de este equipo, como en Obsidian.</p>
            <Field label="Tema"><Segmented value={theme} onChange={(v) => { setT(v); setTheme(v); }} options={[{ value: "dark", label: "Oscuro" }, { value: "light", label: "Claro" }, { value: "system", label: "Sistema" }]} /></Field>
          </>)}
          {step === 1 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><FolderOpen size={16} aria-hidden />Dónde se guardan tus datos</h2>
            <p className="text-[13px] text-muted">La bóveda (carpeta <code>vault</code>), el índice, los archivos importados y las copias de seguridad viven en esta carpeta.</p>
            <code className="block rounded-z border border-line bg-bg px-2 py-1.5 text-xs truncate">{newDir ?? info.data?.dataDir}</code>
            <Button icon={FolderOpen} onClick={() => void app.platform.pickFolder().then((d) => d && setNewDir(d)).catch(reportError)}>Usar otra carpeta…</Button>
            {newDir && <p className="text-[11px] text-warn">La nueva carpeta se usará tras reiniciar Zinc.</p>}
            <Toggle checked={resident} onChange={setResident} label="Mantener Zinc en la bandeja del sistema al cerrar la ventana (para automatizaciones)" />
          </>)}
          {step === 2 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><SquareTerminal size={16} aria-hidden />IA en la terminal</h2>
            <p className="text-[13px] text-muted">La sección <b>Terminal IA</b> abre una terminal real dentro de tu bóveda. Pulsa «Iniciar Claude Code» o «Iniciar Codex»: usan tu propia suscripción, sin claves de API ni pagos por uso.</p>
            <p className="text-[13px] text-muted">La bóveda incluye instrucciones (<code>CLAUDE.md</code> y <code>AGENTS.md</code>) para que la IA guarde por su cuenta el conocimiento y cree las tareas, proyectos y objetivos que salgan en la conversación.</p>
            <p className="text-[11px] text-faint">Necesitas tener instalado <code>claude</code> o <code>codex</code> en este equipo.</p>
          </>)}
          {step === 3 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><Wifi size={16} aria-hidden />Sincronización por wifi</h2>
            <p className="text-[13px] text-muted">Zinc sincroniza la bóveda con tus otros dispositivos de la misma red, de forma directa y cifrada, sin servidores. Empareja equipos en Configuración → Sincronización.</p>
          </>)}
          {step === 4 && (<>
            <h2 className="text-[15px] font-semibold flex items-center gap-2"><Check size={16} aria-hidden />Todo listo</h2>
            <ul className="text-[13px] text-muted list-disc pl-5 space-y-1">
              <li><kbd className="font-mono text-xs">Ctrl+K</kbd> busca cualquier cosa y ejecuta comandos.</li>
              <li><kbd className="font-mono text-xs">Ctrl+Mayús+N</kbd> captura una idea al vuelo.</li>
              <li>Ctrl+1 abre la terminal de IA desde cualquier sitio.</li>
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
