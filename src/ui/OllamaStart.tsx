import { useEffect, useRef, useState } from "react";
import { Power } from "lucide-react";
import { app } from "../app";
import { OLLAMA_DOWN } from "../ai/providers";
import { loadAiConfig } from "../ai/client";
import { Button } from "./kit";
import { useUi } from "./store";

/** True for the message `friendly()` gives when a connection to Ollama is refused. */
export const isOllamaDown = (msg: string) => msg.includes(OLLAMA_DOWN);

/** The port of the configured Ollama URL (only an integer 1-65535 goes to Rust; the host is always 127.0.0.1). */
export function ollamaPort(baseUrl?: string): number | undefined {
  try { const p = Number(new URL(baseUrl ?? "").port); return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : undefined; } catch { return undefined; }
}

/** «Iniciar Ollama»: shown only when Ollama is installed and not answering; it starts it only when pressed. */
export function OllamaStart({ always, onStarted }: { always?: boolean; onStarted?: () => void }) {
  const toast = useUi((s) => s.toast);
  const [st, setSt] = useState<{ installed: boolean; running: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const alive = useRef(true), port = useRef<number | undefined>(undefined), note = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    alive.current = true;
    loadAiConfig(app.db).then((c) => { port.current = ollamaPort(c.providers.ollama.baseUrl); return app.platform.ollamaStatus(port.current); })
      .then((s) => alive.current && setSt(s)).catch(() => {});
    return () => { alive.current = false; };
  }, []);
  const start = async () => {
    setBusy(true); setErr("");
    try {
      await app.platform.ollamaStart(port.current);
      if (!alive.current) return;
      setSt({ installed: true, running: true }); toast(always ? "Ollama iniciado" : "Ollama iniciado: vuelve a enviar tu pregunta", "success"); onStarted?.();
      setTimeout(() => note.current?.focus(), 0); // the button is gone: keep the keyboard focus here
    } catch (e) { if (alive.current) setErr(e instanceof Error ? e.message : String(e)); }
    finally { if (alive.current) setBusy(false); }
  };
  if (!st || (!always && (!st.installed || st.running))) return null;
  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex items-center gap-2 flex-wrap">
        {st.running ? <p ref={note} tabIndex={-1} className="text-[11px] text-ok outline-none">Ollama está en marcha.</p>
          : !st.installed ? <span className="text-[11px] text-faint">Ollama no está instalado en %LOCALAPPDATA%\Programs\Ollama.</span>
          : <Button size="sm" icon={Power} disabled={busy} onClick={() => void start()}>{busy ? "Iniciando Ollama…" : "Iniciar Ollama"}</Button>}
        {err && <span role="alert" className="text-[11px] text-danger">{err}</span>}
      </div>
      {st.installed && <p className="text-[11px] text-faint">Ollama seguirá abierto al cerrar Zinc; ciérralo desde la bandeja del sistema o el Administrador de tareas.</p>}
    </div>
  );
}
