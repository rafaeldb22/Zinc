import { useState } from "react";
import { Inbox as InboxIcon, NotebookPen, SquareCheck, Calendar, Trash2, Link2, Lightbulb, FileText, Check, Undo2 } from "lucide-react";
import { app } from "../../app";
import { listInbox, resolveInbox, reopenInbox, addInbox, type InboxItem } from "../../core/services/personal";
import { createDoc } from "../../core/services/documents";
import { createTask } from "../../core/services/tasks";
import { createEvent } from "../../core/services/events";
import { useData } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Badge, Button, cx, Empty, Header, Segmented, TextArea, relTime } from "../kit";
import { draggable } from "../dnd";
import { importLink } from "../importer";

const KIND_ICON = { text: FileText, link: Link2, file: FileText, task: SquareCheck, idea: Lightbulb, audio: FileText, transcript: FileText } as const;
const KIND_LABEL = { text: "Texto", link: "Enlace", file: "Archivo", task: "Tarea", idea: "Idea", audio: "Audio", transcript: "Transcripción" } as const;

type Dest = "note" | "task" | "event" | "link" | "discard";

export async function processInbox(item: InboxItem, dest: Dest) {
  const firstLine = (item.title || item.content.split("\n")[0] || "Sin título").slice(0, 120);
  if (dest === "note") {
    const d = await createDoc(app.db, { kind: item.kind === "idea" ? "idea" : "note", title: firstLine, content: item.content, source: "inbox" });
    await resolveInbox(app.db, item.id, "processed");
    return `doc:${d.id}`;
  }
  if (dest === "task") {
    const t = await createTask(app.db, { title: firstLine, description: item.content.split("\n").slice(1).join("\n"), source_ref: item.document_id ? `doc:${item.document_id}` : null });
    await resolveInbox(app.db, item.id, "processed");
    return `task:${t.id}`;
  }
  if (dest === "event") {
    const s = new Date(); s.setDate(s.getDate() + 1); s.setHours(9, 0, 0, 0);
    const e = await createEvent(app.db, { title: firstLine, description: item.content, start_at: s.toISOString(), end_at: new Date(s.getTime() + 3600_000).toISOString() });
    await resolveInbox(app.db, item.id, "processed");
    return `event:${e.id}`;
  }
  if (dest === "link") {
    const url = item.content.match(/https?:\/\/\S+/)?.[0];
    if (!url) throw new Error("El elemento no contiene una URL");
    const d = await importLink(url);
    await resolveInbox(app.db, item.id, "processed");
    return `doc:${d.id}`;
  }
  await resolveInbox(app.db, item.id, "discarded");
  return null;
}

export default function Inbox() {
  const toast = useUi((s) => s.toast);
  const [status, setStatus] = useState<InboxItem["status"]>("new");
  const [text, setText] = useState("");
  const items = useData(() => listInbox(app.db, status), ["inbox"], [status]);
  const process = async (item: InboxItem, dest: Dest) => {
    try {
      const r = await processInbox(item, dest);
      toast(dest === "discard" ? "Descartado" : "Procesado", "success");
      if (r && dest !== "task") openRef(r);
    } catch (e) { reportError(e); }
  };
  const capture = async () => {
    if (!text.trim()) return;
    try { await addInbox(app.db, /^https?:\/\/\S+$/.test(text.trim()) ? "link" : "text", text.trim()); setText(""); } catch (e) { reportError(e); }
  };
  const zones: { id: Dest; label: string; icon: typeof NotebookPen }[] = [
    { id: "note", label: "Nota", icon: NotebookPen }, { id: "task", label: "Tarea", icon: SquareCheck }, { id: "event", label: "Evento", icon: Calendar }, { id: "discard", label: "Descartar", icon: Trash2 },
  ];
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Bandeja de entrada" sub="Todo lo que capturas llega aquí hasta que decides su destino">
        <Segmented value={status} onChange={setStatus} options={[{ value: "new", label: "Pendientes" }, { value: "processed", label: "Procesados" }, { value: "discarded", label: "Descartados" }]} />
      </Header>
      <div className="px-4 py-3 border-b border-line">
        <TextArea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Captura una idea, texto o enlace… (Ctrl+Intro)" onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey) void capture(); }} aria-label="Capturar" />
      </div>
      {status === "new" && !!items.data?.length && (
        <div className="grid grid-cols-4 gap-2 px-4 py-2 border-b border-line">
          {zones.map((z) => <div key={z.id} data-drop={z.id} className="flex items-center justify-center gap-1.5 h-9 rounded-z border border-dashed border-line text-xs text-muted"><z.icon size={13} aria-hidden />{z.label}</div>)}
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-auto">
        {!items.data?.length ? <Empty icon={InboxIcon} title={status === "new" ? "Bandeja vacía" : "Nada por aquí"}>{status === "new" && "Usa Ctrl+Mayús+N desde cualquier lugar para capturar algo rápidamente."}</Empty> : (
          <ul className="p-3 space-y-2 max-w-4xl">
            {items.data.map((it) => {
              const Icon = KIND_ICON[it.kind];
              return (
                <li key={it.id} {...(status === "new" ? draggable({ type: "inbox", id: it.id }, it.title || it.content.slice(0, 40), (z) => void process(it, z as Dest)) : {})}
                  className={cx("rounded-z border border-line bg-surface p-3", status === "new" && "cursor-grab")}>
                  <div className="flex items-start gap-2">
                    <Icon size={14} strokeWidth={1.75} className="text-muted mt-0.5 shrink-0" aria-hidden />
                    <div className="flex-1 min-w-0">
                      {it.title && <div className="font-medium truncate">{it.title}</div>}
                      <p className="text-[13px] whitespace-pre-wrap break-words line-clamp-4 text-muted">{it.content}</p>
                      <div className="flex items-center gap-2 mt-1 text-[11px] text-faint">
                        <Badge>{KIND_LABEL[it.kind]}</Badge>{relTime(it.created_at)}
                        {it.document_id && <button type="button" className="text-accent hover:underline" onClick={() => openRef(`doc:${it.document_id}`)}>ver documento de origen</button>}
                      </div>
                    </div>
                  </div>
                  {status === "new" ? (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      <Button size="sm" icon={NotebookPen} onClick={() => void process(it, "note")}>Nota</Button>
                      <Button size="sm" icon={SquareCheck} onClick={() => void process(it, "task")}>Tarea</Button>
                      <Button size="sm" icon={Calendar} onClick={() => void process(it, "event")}>Evento</Button>
                      {/https?:\/\//.test(it.content) && <Button size="sm" icon={Link2} onClick={() => void process(it, "link")}>Guardar página</Button>}
                      <Button size="sm" icon={Check} onClick={() => void resolveInbox(app.db, it.id, "processed").catch(reportError)}>Hecho</Button>
                      <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void process(it, "discard")}>Descartar</Button>
                    </div>
                  ) : (
                    <div className="mt-2"><Button size="sm" icon={Undo2} onClick={() => void reopenInbox(app.db, it.id).catch(reportError)}>Devolver a pendientes</Button></div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
