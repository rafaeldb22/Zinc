import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { app } from "../../app";
import { approvalKey, assignmentText, BOARD, parseAssignments, receivedInHistory } from "../../core/teamDispatch";
import { parseFrontmatter } from "../../core/frontmatter";
import { Button, TextArea } from "../kit";
import { reportError } from "../store";

type Message = {
  id?: number | string; method?: string; params?: Record<string, unknown>;
  result?: Record<string, unknown>; error?: { message?: string };
};
type Pending = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
type Approval = { id: string | number; method: string; details: string; key?: string };
type SavedApproval = { ref: string; decisionSent?: boolean };
const input = (text: string) => [{ type: "text", text, text_elements: [] }];
const SESSION_PREFIX = "zinc.team.thread.";

function teamConnection(onEvent: (message: Message) => void, onClose: () => void) {
  const events = new Channel<Message | null>();
  const pending = new Map<number, Pending>();
  let seq = 0;
  let closed = false;
  function end() {
    if (closed) return;
    closed = true;
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Se cerró la conexión de Codex"));
    }
    pending.clear();
    onClose();
  }
  events.onmessage = (message) => {
    if (!message) { end(); return; }
    if (typeof message.id === "number" && !message.method) {
      const waiter = pending.get(message.id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message ?? "Codex rechazó la operación"));
      else waiter.resolve(message.result ?? {});
    } else onEvent(message);
  };
  const connection = invoke<number>("team_spawn", { events });
  function write(message: Message) {
    return connection.then((id) => {
      if (closed) throw new Error("Se cerró la conexión de Codex");
      return invoke<void>("team_rpc", { id, message });
    });
  }
  return {
    write,
    request(method: string, params: Record<string, unknown>) {
      const id = ++seq;
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("Codex no confirmó " + method));
        }, 15000);
        pending.set(id, { resolve, reject, timer });
        void write({ id, method, params }).catch((error) => {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        });
      });
    },
    close() {
      end();
      void connection.then((id) => invoke("team_close", { id })).catch(() => {});
    },
  };
}

export default function TeamPane({ role, model, prompt, active }: { role: string; model: string; prompt: string; active: boolean }) {
  const [lines, setLines] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [entry, setEntry] = useState("");
  const [interruption, setInterruption] = useState("");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const controls = useRef<{ send: (text: string) => Promise<void>; approve: (id: Approval["id"], accept: boolean) => Promise<void> } | null>(null);
  const log = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let alive = true;
    let threadId = "";
    let occupied = true;
    let approvalPending = false;
    let polling = false;
    let approvalStorage = "";
    let interruptedApprovals: string[] = [];

    let savedApprovals: Record<string, SavedApproval> = {};
    const liveApprovals = new Map<Approval["id"], string>();
    const persistApprovals = () => localStorage.setItem(approvalStorage, JSON.stringify(savedApprovals));
    function forgetApproval(id: Approval["id"]) {
      const key = liveApprovals.get(id);
      liveApprovals.delete(id);
      if (key) {
        delete savedApprovals[key];
        persistApprovals();
      }
      setApprovals((current) => current.filter((approval) => approval.id !== id));
    }
    async function reconcileApprovals() {
      if (!alive || occupied) return;
      for (const key of interruptedApprovals) {
        const approval = savedApprovals[key];
        if (!approval || occupied || !alive || [...liveApprovals.values()].includes(key)) continue;
        const message = approval.decisionSent
          ? "aprobación interrumpida al reiniciar. Codex no confirmó la respuesta."
          : "aprobación interrumpida al reiniciar. La acción original quedó sin aprobar.";
        setInterruption(message);
        const line = "- Zinc · reparto · " + approval.ref + " · " + role + " · " + message;
        const board = await app.platform.vaultRead(BOARD);
        if (!alive || occupied) return;
        if (!board.split(/\r?\n/).includes(line)) await invoke("team_log", { line });
        delete savedApprovals[key];
        persistApprovals();
      }
    }
    let interval: ReturnType<typeof setInterval> | undefined;
    function setOccupied(next: boolean) { occupied = next; if (alive) setBusy(next); }
    function append(text: string) { if (alive) setLines((previous) => (previous + text).slice(-60000)); }
    const rpc = teamConnection((message) => {
      if (!alive) return;
      switch (message.method) {
        case "turn/started": setOccupied(true); break;
        case "turn/completed":
          liveApprovals.clear();
          approvalPending = false;
          setApprovals([]);
          setOccupied(false);
          break;
        case "serverRequest/resolved": {
          const id = message.params?.requestId;
          if (typeof id === "string" || typeof id === "number") forgetApproval(id);
          break;
        }
        case "item/agentMessage/delta": append(String(message.params?.delta ?? "")); break;
        default:
          if (message.id !== undefined && message.method) {
            approvalPending = true;
            setOccupied(true);
            const details = JSON.stringify(message.params ?? {}, null, 2);
            const key = approvalKey(message.method, message.params);
            if (key && approvalStorage) {
              liveApprovals.set(message.id, key);
              savedApprovals[key] ??= { ref: "aprobación-" + crypto.randomUUID() };
              persistApprovals();
            }
            setApprovals((current) => [...current.filter((request) => request.id !== message.id && (!key || request.key !== key)),
              { id: message.id!, method: message.method!, details, key }]);
          }
      }
    }, () => {
      if (alive) { setOccupied(true); setError("Se cerró la sesión de Codex. Reabre el rol para continuar."); }
    });
    let namespace = "";
    const boardLog = (id: string, text: string) => invoke<void>("team_log", { line: "- Zinc · reparto · " + id + " · " + role + " · " + text });
    async function send(text: string, id?: string) {
      if (occupied || !threadId || !alive) throw new Error("La sesión de " + role + " está ocupada");
      setOccupied(true);
      append("\n\n> " + text + "\n\n");
      try { await rpc.request("turn/start", { threadId, input: input(text), ...(id ? { clientUserMessageId: id } : {}) }); }
      catch (error) {
        // The socket may have dropped after the server accepted the turn. Keep the claim for reconciliation.
        if (alive) setError(String(error));
        throw error;
      }
    }
    async function scan() {
      if (!alive || !threadId || polling) return;
      polling = true;
      try {
        await reconcileApprovals();
        if (role === "coordinador") return;
        const board = await app.platform.vaultRead(BOARD);
        for (const job of parseAssignments(board)) {
          if (!alive || job.rol !== role) continue;
          const receipt = "- Zinc · reparto · " + job.id + " · " + role + " · ";
          const key = namespace + ".attempt." + job.id;
          const previous = localStorage.getItem(key);
          if (board.includes(receipt + "recibido") || previous === "received") {
            if (previous === "received" && !board.includes(receipt + "recibido")) await boardLog(job.id, "recibido");
            continue;
          }
          if (previous !== null) {
            if (board.includes(receipt + "recepción indeterminada") && occupied) continue;
            const prior = JSON.parse(previous) as { threadId: string; text: string };
            const response = await rpc.request("thread/read", { threadId: prior.threadId, includeTurns: true });
            const thread = response.thread as { turns?: unknown } | undefined;
            if (receivedInHistory(thread?.turns, prior.text)) {
              localStorage.setItem(key, "received");
              await boardLog(job.id, "recibido");
            } else if (!board.includes(receipt + "recepción indeterminada")) {
              await boardLog(job.id, "recepción indeterminada · comprobar el hilo antes de emitir otro identificador");
            }
            continue;
          }
          if (occupied) {
            const status = approvalPending ? "bloqueado por una solicitud de la sesión" : "en cola (sesión ocupada)";
            if (!board.includes(receipt + status)) await boardLog(job.id, status);
            continue;
          }
          let task: string;
          try { task = await invoke<string>("team_task", { rel: job.tarea }); }
          catch {
            if (!board.includes(receipt + "ficha no disponible")) await boardLog(job.id, "ficha no disponible");
            continue;
          }
          if (parseFrontmatter(task.replace(/^\uFEFF/, "")).data.tipo !== "tarea") {
            if (!board.includes(receipt + "ficha no válida")) await boardLog(job.id, "ficha no válida");
            continue;
          }
          if (!alive || occupied) continue;
          const text = assignmentText(job);
          localStorage.setItem(key, JSON.stringify({ threadId, text }));
          try {
            await send(text, job.id);
            localStorage.setItem(key, "received");
            await boardLog(job.id, "recibido");
          } catch {
            if (!board.includes(receipt + "recepción indeterminada")) await boardLog(job.id, "recepción indeterminada · comprobar el hilo");
          }
        }
      } catch (error) { if (alive) setError(String(error)); }
      finally { polling = false; }
    }
    void (async () => {
      namespace = SESSION_PREFIX + await app.platform.vaultDir();
      const sessionKey = namespace + "." + role;
      approvalStorage = sessionKey + ".approvals";
      savedApprovals = JSON.parse(localStorage.getItem(approvalStorage) ?? "{}") as Record<string, SavedApproval>;
      interruptedApprovals = Object.keys(savedApprovals);
      await rpc.request("initialize", { clientInfo: { name: "zinc", title: "Zinc", version: "1" } });
      await rpc.write({ method: "initialized" });
      const saved = localStorage.getItem(sessionKey);
      const thread = (await rpc.request(saved ? "thread/resume" : "thread/start",
        saved ? { threadId: saved } : { ...(model ? { model } : {}), developerInstructions: prompt })).thread as { id?: string; status?: { type: string } };
      if (!thread?.id) throw new Error("Codex no devolvió el identificador de " + role);
      if (!alive) return;
      threadId = thread.id;
      localStorage.setItem(sessionKey, threadId);
      setOccupied(approvalPending || thread.status?.type === "active");
      controls.current = {
        send,
        async approve(id, accept) {
          const key = liveApprovals.get(id);
          if (key && savedApprovals[key]) {
            savedApprovals[key].decisionSent = true;
            persistApprovals();
          }
          await rpc.write({ id, result: { decision: accept ? "accept" : "decline" } });
          if (alive) setApprovals((list) => list.filter((request) => request.id !== id));
        },
      };
      if (!saved && role === "coordinador") {
        await send("Empieza con el objetivo del equipo indicado al abrir esta sesión.");
      }
      interval = setInterval(() => void scan(), 3000);
      void scan();
    })().catch((error) => { if (alive) setError(String(error)); });
    return () => { alive = false; controls.current = null; clearInterval(interval); rpc.close(); };
  }, [role, model, prompt]);

  useEffect(() => { if (active && log.current) log.current.scrollTop = log.current.scrollHeight; }, [active, lines]);
  return (
    <div className={active ? "flex min-h-0 flex-1 flex-col p-3" : "hidden"}>
      <p className="text-xs text-muted" role="status">{busy ? "Sesión ocupada o conectando" : "Sesión disponible"}</p>
      {interruption && <p className="text-xs text-warn" role="status">{interruption}</p>}
      {error && <p className="text-xs text-warn" role="alert">{error}</p>}
      <pre ref={log} className="flex-1 overflow-auto whitespace-pre-wrap break-words text-xs">{lines}</pre>
      {approvals.map((request) => {
        const supported = request.method === "item/commandExecution/requestApproval" || request.method === "item/fileChange/requestApproval";
        return <div key={request.id} className="border border-line p-2 text-xs">
          <p>{supported ? "Codex solicita tu aprobación" : "Solicitud pendiente con interfaz no disponible"}</p>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap">{request.details}</pre>
          {supported && <>
            <Button onClick={() => void controls.current?.approve(request.id, true).catch(reportError)}>Aprobar una vez</Button>
            <Button onClick={() => void controls.current?.approve(request.id, false).catch(reportError)}>Rechazar</Button>
          </>}
        </div>;
      })}
      <form className="flex items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (entry.trim() && controls.current && !busy) {
          void controls.current.send(entry.trim()).then(() => setEntry("")).catch(reportError);
        }
      }}>
        <TextArea rows={2} value={entry} onChange={(event) => setEntry(event.target.value)} aria-label={"Mensaje para " + role} />
        <Button type="submit" disabled={busy || !entry.trim()}>Enviar</Button>
      </form>
    </div>
  );
}
