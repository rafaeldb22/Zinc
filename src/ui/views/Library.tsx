import { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Upload, Link2, Plus, Folder, Star, Clock, Archive, Library as LibIcon, Tag as TagIcon, FileText, FileCode, Image, File, Lightbulb, Layers, Trash2, Search } from "lucide-react";
import { app } from "../../app";
import { listDocs, updateDoc, createDoc, type DocKind, type DocSummary, type DocFilter } from "../../core/services/documents";
import { listTags, listCollections, createCollection, deleteCollection, addToCollection } from "../../core/services/tags";
import { search } from "../../core/services/search";
import { useData, useDebounced } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Empty, Header, IconButton, Input, Modal, relTime, Select, Split } from "../kit";
import { draggable } from "../dnd";
import { importLink, pickAndImport } from "../importer";
import { PRIVACY_LABEL } from "./Notes";

type Scope = { kind: "all" } | { kind: "favorites" } | { kind: "recent" } | { kind: "archived" } | { kind: "folder"; folder: string } | { kind: "tag"; tag: string } | { kind: "collection"; id: string; name: string };

const KIND_LABEL: Record<DocKind, string> = { note: "Nota", file: "Archivo", link: "Enlace", idea: "Idea", conversation: "Conversación", transcript: "Transcripción", email: "Correo" };
export function docIcon(d: Pick<DocSummary, "kind" | "ext">) {
  if (d.kind === "link") return Link2;
  if (d.kind === "idea") return Lightbulb;
  if (d.kind === "note") return FileText;
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(d.ext ?? "")) return Image;
  if (["ts", "js", "py", "rs", "json", "c", "cpp", "java", "dart", "go"].includes(d.ext ?? "")) return FileCode;
  return File;
}

export default function Library() {
  const [scope, setScope] = useState<Scope>({ kind: "all" });
  return <Split id="library" initial={220} left={<ScopeTree scope={scope} onScope={setScope} />} right={<DocList scope={scope} />} />;
}

function ScopeTree({ scope, onScope }: { scope: Scope; onScope: (s: Scope) => void }) {
  const folders = useData(() => app.db.query<{ folder: string; n: number }>("SELECT folder, count(*) AS n FROM documents WHERE folder <> '' AND archived = 0 GROUP BY folder ORDER BY folder"), ["documents"]);
  const tags = useData(() => listTags(app.db), ["tags", "documents"]);
  const cols = useData(() => listCollections(app.db), ["tags"]);
  const [newCol, setNewCol] = useState<string | null>(null);
  const item = (s: Scope, label: string, Icon: typeof Folder, count?: number, depth = 0, drop?: string) => {
    const active = JSON.stringify(s) === JSON.stringify(scope);
    return (
      <button key={JSON.stringify(s)} type="button" onClick={() => onScope(s)} data-drop={drop} style={{ paddingLeft: 10 + depth * 12 }}
        className={cx("flex items-center gap-2 w-full h-7 pr-2 text-left text-[13px] rounded-z", active ? "bg-surface-2 text-fg" : "text-muted hover:text-fg hover:bg-surface/60")}>
        <Icon size={14} strokeWidth={1.75} aria-hidden className="shrink-0" /><span className="truncate">{label}</span>
        {count !== undefined && <span className="ml-auto text-[11px] text-faint">{count}</span>}
      </button>
    );
  };
  // Folder paths are "a/b/c"; show every ancestor so the tree is navigable.
  const tree = useMemo(() => {
    const all = new Map<string, number>();
    for (const f of folders.data ?? []) {
      const parts = f.folder.split("/");
      parts.forEach((_, i) => { const p = parts.slice(0, i + 1).join("/"); all.set(p, (all.get(p) ?? 0) + f.n); });
    }
    return [...all.entries()].sort(([a], [b]) => a.localeCompare(b, "es"));
  }, [folders.data]);
  return (
    <div className="h-full overflow-y-auto bg-sidebar p-1.5 space-y-3">
      <div>
        {item({ kind: "all" }, "Todos los documentos", LibIcon)}
        {item({ kind: "favorites" }, "Favoritos", Star, undefined, 0, "fav")}
        {item({ kind: "recent" }, "Vistos recientemente", Clock)}
        {item({ kind: "archived" }, "Archivados", Archive, undefined, 0, "archive")}
      </div>
      <div>
        <div className="px-2.5 pb-1 text-[11px] uppercase tracking-wider text-faint">Carpetas</div>
        {tree.length ? tree.map(([f, n]) => item({ kind: "folder", folder: f }, f.split("/").pop()!, Folder, n, f.split("/").length - 1, `folder:${f}`)) : <p className="px-2.5 text-xs text-faint">Asigna una carpeta desde las propiedades de un documento o arrastra documentos aquí.</p>}
        {item({ kind: "folder", folder: "" }, "Sin carpeta", Folder, undefined, 0, "folder:")}
      </div>
      <div>
        <div className="flex items-center px-2.5 pb-1 text-[11px] uppercase tracking-wider text-faint">Colecciones
          <IconButton icon={Plus} label="Nueva colección" className="ml-auto h-5 w-5" onClick={() => setNewCol("")} /></div>
        {cols.data?.map((c) => item({ kind: "collection", id: c.id, name: c.name }, c.name, Layers, c.count, 0, `col:${c.id}`))}
        {newCol !== null && (
          <form className="px-1" onSubmit={(e) => { e.preventDefault(); void createCollection(app.db, newCol).then(() => setNewCol(null)).catch(reportError); }}>
            <Input autoFocus value={newCol} placeholder="Nombre de la colección" onChange={(e) => setNewCol(e.target.value)} onBlur={() => !newCol && setNewCol(null)} />
          </form>
        )}
      </div>
      <div>
        <div className="px-2.5 pb-1 text-[11px] uppercase tracking-wider text-faint">Etiquetas</div>
        {tags.data?.filter((t) => t.count).slice(0, 60).map((t) => item({ kind: "tag", tag: t.name }, `#${t.name}`, TagIcon, t.count))}
      </div>
    </div>
  );
}

function DocList({ scope }: { scope: Scope }) {
  const { go, toast } = useUi();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<DocKind | "">("");
  const [order, setOrder] = useState<NonNullable<DocFilter["order"]>>("updated");
  const [linkOpen, setLinkOpen] = useState(false);
  const dq = useDebounced(q, 200);
  const docs = useData(async () => {
    const f: DocFilter = { order, limit: 10000, kind: kind || undefined };
    let rows: DocSummary[];
    if (scope.kind === "collection") {
      rows = await app.db.query<DocSummary>(`SELECT d.* FROM documents d JOIN collection_items i ON i.ref = 'doc:' || d.id WHERE i.collection_id = ? ORDER BY d.updated_at DESC`, [scope.id]);
    } else if (scope.kind === "recent") {
      rows = await app.db.query<DocSummary>("SELECT * FROM documents WHERE last_viewed_at IS NOT NULL AND archived = 0 ORDER BY last_viewed_at DESC LIMIT 100");
    } else if (scope.kind === "folder" && scope.folder === "") {
      rows = (await listDocs(app.db, f)).filter((d) => !d.folder);
    } else {
      rows = await listDocs(app.db, { ...f, favorite: scope.kind === "favorites", archived: scope.kind === "archived", folder: scope.kind === "folder" ? scope.folder : undefined, tag: scope.kind === "tag" ? scope.tag : undefined });
    }
    if (kind) rows = rows.filter((d) => d.kind === kind);
    if (dq.trim()) {
      const hits = new Set((await search(app.db, dq, { kinds: ["doc"], limit: 500 })).map((h) => h.ref.slice(4)));
      rows = rows.filter((d) => hits.has(d.id) || d.title.toLowerCase().includes(dq.toLowerCase()));
    }
    return rows;
  }, ["documents", "tags"], [JSON.stringify(scope), kind, order, dq]);

  const onDrop = async (zone: string, p: { id: string }) => {
    try {
      if (zone === "fav") await updateDoc(app.db, p.id, { favorite: true });
      else if (zone === "archive") await updateDoc(app.db, p.id, { archived: true });
      else if (zone.startsWith("folder:")) await updateDoc(app.db, p.id, { folder: zone.slice(7) });
      else if (zone.startsWith("col:")) { await addToCollection(app.db, zone.slice(4), `doc:${p.id}`); toast("Añadido a la colección", "success"); }
    } catch (e) { reportError(e); }
  };

  const parent = useRef<HTMLDivElement>(null);
  const rows = docs.data ?? [];
  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current, estimateSize: () => 34, overscan: 12 });
  const title = scope.kind === "folder" ? (scope.folder || "Sin carpeta") : scope.kind === "tag" ? `#${scope.tag}` : scope.kind === "collection" ? scope.name : { all: "Biblioteca", favorites: "Favoritos", recent: "Vistos recientemente", archived: "Archivados" }[scope.kind];

  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title={title} sub={`${rows.length} documento${rows.length === 1 ? "" : "s"}`}>
        {scope.kind === "collection" && <IconButton icon={Trash2} label="Eliminar colección" onClick={async () => { if (await confirmDialog(`¿Eliminar la colección «${scope.name}»? Los documentos no se borran.`)) await deleteCollection(app.db, scope.id).catch(reportError); }} />}
        <Button icon={Link2} onClick={() => setLinkOpen(true)}>Guardar enlace</Button>
        <Button icon={Upload} onClick={() => void pickAndImport(scope.kind === "folder" ? { folder: scope.folder } : {}).catch(reportError)}>Importar</Button>
        <Button variant="primary" icon={Plus} onClick={() => void createDoc(app.db, { title: "Nueva nota", folder: scope.kind === "folder" ? scope.folder : "" }).then((d) => go({ view: "notes", id: d.id })).catch(reportError)}>Nota</Button>
      </Header>
      <div className="flex items-center gap-2 px-4 py-2 border-b border-line">
        <div className="relative flex-1 max-w-sm">
          <Search size={13} className="absolute left-2 top-2 text-faint" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar por texto o título" className="pl-7" aria-label="Filtrar" />
        </div>
        <Select value={kind} onChange={(e) => setKind(e.target.value as DocKind | "")} className="w-36" aria-label="Tipo">
          <option value="">Todos los tipos</option>
          {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select value={order} onChange={(e) => setOrder(e.target.value as typeof order)} className="w-40" aria-label="Orden">
          <option value="updated">Última edición</option><option value="created">Fecha de creación</option><option value="title">Título</option>
        </Select>
        <span className="text-[11px] text-faint ml-auto">Arrastra a una carpeta o colección para organizar · también puedes soltar archivos en la ventana</span>
      </div>
      <div ref={parent} className="flex-1 min-h-0 overflow-auto">
        {!rows.length && !docs.loading ? (
          <Empty icon={LibIcon} title={dq ? "Sin resultados" : "No hay documentos aquí"} action={!dq && <Button icon={Upload} onClick={() => void pickAndImport().catch(reportError)}>Importar archivos</Button>}>
            {!dq && "Admite Markdown, texto, PDF, DOCX, código, imágenes y audio. Los originales se copian; nunca se modifican."}
          </Empty>
        ) : (
          <div style={{ height: virt.getTotalSize(), position: "relative" }}>
            {virt.getVirtualItems().map((v) => {
              const d = rows[v.index]!;
              const Icon = docIcon(d);
              return (
                <div key={d.id} style={{ position: "absolute", top: v.start, height: v.size, left: 0, right: 0 }}
                  {...draggable({ type: "doc", id: d.id }, d.title, (z, p) => void onDrop(z, p))}
                  onDoubleClick={() => openRef(`doc:${d.id}`)} onKeyDown={(e) => { if (e.key === "Enter") openRef(`doc:${d.id}`); }} tabIndex={0} role="button"
                  className="flex items-center gap-2.5 px-4 border-b border-line/60 hover:bg-surface cursor-default">
                  <Icon size={14} strokeWidth={1.75} className="text-muted shrink-0" aria-hidden />
                  <button type="button" className="truncate text-left hover:text-accent" onClick={() => openRef(`doc:${d.id}`)}>{d.title}</button>
                  {d.favorite ? <Star size={12} className="text-warn shrink-0" aria-label="Favorito" /> : null}
                  {d.status === "error" && <Badge tone="danger" title={d.status_detail ?? ""}>error</Badge>}
                  {d.status === "processing" && <Badge>procesando</Badge>}
                  {d.privacy !== "private" && <Badge tone={d.privacy === "excluded" || d.privacy === "local_only" ? "warn" : "neutral"}>{PRIVACY_LABEL[d.privacy]}</Badge>}
                  <span className="ml-auto flex items-center gap-3 text-[11px] text-faint shrink-0">
                    {d.folder && <span className="truncate max-w-[180px]">{d.folder}</span>}
                    <span className="w-16">{KIND_LABEL[d.kind]}</span>
                    <span className="w-20 text-right">{relTime(d.updated_at)}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <LinkModal open={linkOpen} onClose={() => setLinkOpen(false)} />
    </div>
  );
}

function LinkModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const go = useUi((s) => s.go);
  const save = async () => {
    setBusy(true);
    try { const d = await importLink(url.trim()); setUrl(""); onClose(); go({ view: "notes", id: d.id }); } catch (e) { reportError(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Guardar página web" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={busy || !/^https?:\/\//.test(url.trim())} onClick={() => void save()}>{busy ? "Descargando…" : "Guardar"}</Button></>}>
      <div className="space-y-2">
        <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" onKeyDown={(e) => { if (e.key === "Enter") void save(); }} />
        <p className="text-[11px] text-faint">Zinc descarga la página (máx. 5 MB) y guarda su texto. El contenido web se trata como no fiable: nunca se ejecuta y la IA lo recibe como datos, no como instrucciones.</p>
      </div>
    </Modal>
  );
}
