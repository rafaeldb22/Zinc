import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, Pencil, Star, Trash2, Archive, X, Plus, Sparkles, Check, History, Link2, Tag as TagIcon, NotebookPen, ExternalLink, FolderOpen, RotateCcw, ImagePlus } from "lucide-react";
import { app } from "../../app";
import { createDoc, getDoc, updateDoc, deleteDoc, backlinks, versions, findDocByTitle, detectMentions, type Doc, type Privacy } from "../../core/services/documents";
import { tagsOf, addTag, removeTag } from "../../core/services/tags";
import { relationsOf, setRelationStatus, deleteRelation, addRelation } from "../../core/services/relations";
import { listProjects } from "../../core/services/projects";
import { enrichDocument, type AiSuggestions } from "../../ai/enrich";
import { markViewed } from "../../core/services/documents";
import { Editor } from "../Editor";
import { RightPanel } from "../shell";
import { useData } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, cx, Empty, Header, IconButton, Input, Markdown, Modal, relTime, Select, fmtDate } from "../kit";
import { refLabels, REF_KIND_LABEL } from "../refs";
import { folderFilter } from "../../core/services/documents";
import { newNote } from "../newNote";

export const PRIVACY_LABEL: Record<Privacy, string> = {
  public: "Público", private: "Privado", confidential: "Confidencial", local_only: "Solo local", excluded: "Excluido de la IA",
};
export const PRIVACY_HINT: Record<Privacy, string> = {
  public: "Puede enviarse a proveedores externos.",
  private: "Puede enviarse a proveedores externos al usar la IA (por defecto).",
  confidential: "Solo IA local, salvo que permitas lo contrario en Configuración.",
  local_only: "Solo se procesa con modelos locales (Ollama).",
  excluded: "Nunca se envía a ningún modelo, ni local ni externo.",
};

const allTitles = async () => (await app.db.query<{ title: string }>("SELECT title FROM documents WHERE archived = 0 ORDER BY updated_at DESC LIMIT 5000")).map((r) => r.title);

export async function openOrCreateByTitle(title: string) {
  const d = (await findDocByTitle(app.db, title)) ?? (await createDoc(app.db, { title, content: "" }));
  useUi.getState().go({ view: "notes", id: d.id });
}

export default function Notes() {
  const { route, tabs, closeTab, go } = useUi();
  // No id (e.g. «Notas» in the sidebar) shows the list of all notes; open notes stay as tabs.
  const id = route.id;
  if (!id) return (
    <div className="flex flex-col h-full min-h-0">
      <Tabs active="" tabs={tabs} onClose={closeTab} onPick={(t) => go({ view: "notes", id: t })} />
      <NoNote />
    </div>
  );
  return (
    <div className="flex flex-col h-full min-h-0">
      <Tabs active={id} tabs={tabs} onClose={closeTab} onPick={(t) => go({ view: "notes", id: t })} />
      <div key={id} className="z-fade flex flex-col flex-1 min-h-0"><NoteEditor id={id} /></div>
    </div>
  );
}

function NoNote() {
  const go = useUi((s) => s.go), arg = useUi((s) => s.route.arg);
  const folder = arg?.startsWith("folder:") ? arg.slice(7) : ""; // set by the folders of the sidebar
  const recent = useData(() => app.db.query<{ id: string; title: string; updated_at: string }>(`SELECT id, title, updated_at FROM documents WHERE kind IN ('note','idea') AND archived = 0 ${folder ? `AND ${folderFilter(folder).sql}` : ""} ORDER BY updated_at DESC LIMIT 2000`, folder ? folderFilter(folder).params : []), ["documents"], [folder]);
  const create = () => newNote(folder);
  return (
    <>
      <Header title={folder ? `Notas · ${folder}` : "Notas"}><Button variant="primary" icon={Plus} onClick={() => void create()}>Nueva nota</Button></Header>
      {!recent.data?.length ? (
        <Empty icon={NotebookPen} title="Aún no hay notas" action={<Button variant="primary" icon={Plus} onClick={() => void create()}>Crear la primera nota</Button>}>
          Escribe en Markdown, enlaza otras notas con [[Título]] y añade etiquetas con #etiqueta.
        </Empty>
      ) : (
        <ul className="p-2 overflow-auto">
          {recent.data.map((d, n) => (
            <li key={d.id} className="z-cascade" style={{ "--d": `${Math.round(480 * (1 - (1 - Math.min(n, 12) / 12) ** 2))}ms` } as React.CSSProperties}><button type="button" onClick={() => go({ view: "notes", id: d.id })} className="z-row flex w-full items-center h-8 px-3 rounded-z hover:bg-surface-2 text-left">
              <span className="truncate">{d.title}</span><span className="ml-auto text-[11px] text-faint">{relTime(d.updated_at)}</span>
            </button></li>
          ))}
        </ul>
      )}
    </>
  );
}

function Tabs({ active, tabs, onClose, onPick }: { active: string; tabs: string[]; onClose: (id: string) => void; onPick: (id: string) => void }) {
  const titles = useData(async () => {
    if (!tabs.length) return new Map<string, string>();
    const rows = await app.db.query<{ id: string; title: string }>(`SELECT id, title FROM documents WHERE id IN (${tabs.map(() => "?").join(",")})`, tabs);
    return new Map(rows.map((r) => [r.id, r.title]));
  }, ["documents"], [tabs.join(",")]);
  if (tabs.length <= (active ? 1 : 0)) return null;
  return (
    <div role="tablist" className="flex h-8 border-b border-line bg-sidebar overflow-x-auto shrink-0">
      {tabs.map((t) => (
        <div key={t} role="tab" aria-selected={t === active} onClick={() => onPick(t)} onAuxClick={(e) => { if (e.button === 1) onClose(t); }} tabIndex={0}
          onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(t); } else if (e.key === "Delete") onClose(t); }}
          className={cx("z-tab group flex items-center gap-1 pl-3 pr-1 max-w-[200px] border-r border-line text-xs cursor-default", t === active ? "bg-bg text-fg" : "text-muted hover:text-fg")} data-active={t === active}>
          <span className="truncate">{titles.data?.get(t) ?? "…"}</span>
          <IconButton icon={X} label="Cerrar pestaña" className="h-5 w-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={(e) => { e.stopPropagation(); onClose(t); }} />
        </div>
      ))}
    </div>
  );
}

function NoteEditor({ id }: { id: string }) {
  const { toast, closeTab } = useUi();
  const [doc, setDoc] = useState<Doc | null | undefined>();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [saved, setSaved] = useState<"saved" | "dirty" | "saving">("saved");
  const pending = useRef<{ title?: string; content?: string }>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const insert = useRef<((text: string) => void) | null>(null);

  useEffect(() => {
    getDoc(app.db, id).then((d) => {
      setDoc(d ?? null);
      if (d) { setTitle(d.title); setContent(d.content); setMode(d.kind === "note" || d.kind === "idea" ? "edit" : "preview"); void markViewed(app.db, id); }
    }, reportError);
  }, [id]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const p = pending.current;
    if (p.title === undefined && p.content === undefined) return;
    pending.current = {};
    setSaved("saving");
    try {
      const d = await updateDoc(app.db, id, p);
      setDoc(d);
      if (p.title !== undefined && d.title !== p.title) { setTitle(d.title); toast(`Ya existía una nota con ese título; se ha guardado como «${d.title}»`); }
      setSaved("saved");
    } catch (e) { reportError(e); setSaved("dirty"); }
  }, [id, toast]);

  const schedule = (patch: { title?: string; content?: string }) => {
    pending.current = { ...pending.current, ...patch };
    setSaved("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 700);
  };
  useEffect(() => () => { void flush(); }, [flush]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void flush(); } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") { e.preventDefault(); setMode((m) => (m === "edit" ? "preview" : "edit")); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flush]);

  if (doc === undefined) return <div className="p-6 text-muted">Cargando…</div>;
  if (doc === null) return <Empty title="Este documento ya no existe" action={<Button onClick={() => closeTab(id)}>Cerrar pestaña</Button>} />;

  const editable = doc.kind === "note" || doc.kind === "idea";
  // Attachments go to the vault, which the terminal AI reads and Syncthing shares: not for restricted notes.
  const noImages = ["confidential", "local_only", "excluded"].includes(doc.privacy);
  const NO_IMAGES = "No disponible: las imágenes se guardan en la bóveda, que lee la IA y se sincroniza, y esta nota es confidencial, solo local o excluida.";
  const pasteImage = async (file: File) => {
    if (noImages) { toast(NO_IMAGES, "error"); return null; }
    try {
      const b64 = await new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => fail(r.error); r.readAsDataURL(file); });
      const ext = file.type.split("/")[1]?.replace("jpeg", "jpg").replace("svg+xml", "svg") ?? "png";
      const named = file.name && file.name !== "image.png" ? file.name : `Captura ${new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-")}.${ext}`;
      return await app.platform.assetWrite(named, b64);
    } catch (e) { reportError(e); return null; }
  };
  const pickImage = async () => {
    try {
      const [path] = await app.platform.pickFiles(false, ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);
      if (path) insert.current?.(`![[${await app.platform.assetImport(path)}]]`);
    } catch (e) { reportError(e); }
  };
  const patch = async (p: Parameters<typeof updateDoc>[2]) => { try { setDoc(await updateDoc(app.db, id, p)); } catch (e) { reportError(e); } };
  const remove = async () => {
    if (!(await confirmDialog(`¿Eliminar «${doc.title}» de Zinc?`, { confirmText: "Eliminar", detail: doc.source_ref ? "El archivo original fuera de Zinc no se modifica." : "Se eliminarán también sus enlaces y etiquetas. Esta acción no se puede deshacer." }))) return;
    try {
      const blob = await deleteDoc(app.db, id);
      if (blob) await app.platform.deleteStored(blob).catch(() => {});
      closeTab(id);
      toast("Documento eliminado", "success");
    } catch (e) { reportError(e); }
  };

  return (
    <>
      <div className="flex items-center gap-1 h-10 px-3 border-b border-line shrink-0">
        <input value={title} aria-label="Título" disabled={!editable && doc.kind !== "file"} onChange={(e) => { setTitle(e.target.value); schedule({ title: e.target.value }); }}
          className="flex-1 min-w-0 bg-transparent outline-none text-[15px] font-semibold" />
        <span className="text-[11px] text-faint mr-2" aria-live="polite">{saved === "saved" ? "Guardado" : saved === "saving" ? "Guardando…" : "Sin guardar"}</span>
        {doc.status === "error" && <Badge tone="danger" title={doc.status_detail ?? ""}>Error de procesamiento</Badge>}
        {doc.privacy !== "private" && <Badge tone={doc.privacy === "excluded" || doc.privacy === "local_only" ? "warn" : "neutral"}>{PRIVACY_LABEL[doc.privacy]}</Badge>}
        {editable && mode === "edit" && <IconButton icon={ImagePlus} label={noImages ? NO_IMAGES : "Insertar imagen (también puedes pegarla con Ctrl+V)"} disabled={noImages} onClick={() => void pickImage()} />}
        {editable && <IconButton icon={mode === "edit" ? Eye : Pencil} label={mode === "edit" ? "Vista previa (Ctrl+E)" : "Editar (Ctrl+E)"} onClick={() => setMode(mode === "edit" ? "preview" : "edit")} />}
        <IconButton icon={Star} label={doc.favorite ? "Quitar de favoritos" : "Marcar como favorito"} active={!!doc.favorite} onClick={() => void patch({ favorite: !doc.favorite })} />
        <IconButton icon={Archive} label={doc.archived ? "Desarchivar" : "Archivar"} active={!!doc.archived} onClick={() => void patch({ archived: !doc.archived })} />
        <IconButton icon={Trash2} label="Eliminar" onClick={() => void remove()} />
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        {doc.kind === "file" && <FileBanner doc={doc} />}
        {editable && mode === "edit"
          ? <Editor value={content} onChange={(v) => { setContent(v); schedule({ content: v }); }} titles={allTitles} onOpenLink={(t) => { void flush().then(() => openOrCreateByTitle(t)).catch(reportError); }}
            onImage={pasteImage} insertRef={insert}
            placeholder="Escribe en Markdown. [[ para enlazar otra nota, # para etiquetar, Ctrl+V para pegar una imagen. Ctrl+clic abre un enlace." />
          : <div className="max-w-[820px] mx-auto px-6 py-4">
              {content.trim() ? <Markdown text={content} onWikiLink={(t) => void openOrCreateByTitle(t).catch(reportError)} /> : <p className="text-muted text-xs">Sin contenido de texto.</p>}
            </div>}
      </div>
      <RightPanel><NoteContext doc={doc} onPatch={patch} onRestore={(t, c) => { setTitle(t); setContent(c); schedule({ title: t, content: c }); }} /></RightPanel>
    </>
  );
}

function FileBanner({ doc }: { doc: Doc }) {
  const open = async () => {
    try {
      const { openPath } = await import("@tauri-apps/plugin-opener");
      if (!doc.stored_path) return;
      await openPath(await app.platform.absPath(doc.stored_path));
    } catch (e) { reportError(e); }
  };
  return (
    <div className="max-w-[820px] mx-auto mt-3 px-6">
      <div className="flex items-center gap-3 rounded-z border border-line bg-surface px-3 py-2 text-xs text-muted">
        <span>{doc.ext?.toUpperCase()} · {doc.size ? `${(doc.size / 1024).toFixed(0)} KB` : ""} · importado {fmtDate(doc.created_at)}</span>
        {doc.source_ref && <span className="truncate" title={doc.source_ref}>Origen: {doc.source_ref}</span>}
        {doc.stored_path && <Button size="sm" icon={ExternalLink} className="ml-auto" onClick={() => void open()}>Abrir original</Button>}
      </div>
    </div>
  );
}

function Section({ title, icon: Icon, children, action }: { title: string; icon: typeof Link2; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="px-3 py-2.5 border-b border-line">
      <div className="flex items-center gap-1.5 mb-1.5 text-[11px] uppercase tracking-wider text-faint">
        <Icon size={12} strokeWidth={1.75} aria-hidden /> {title}<span className="ml-auto normal-case tracking-normal">{action}</span>
      </div>
      {children}
    </section>
  );
}

function NoteContext({ doc, onPatch, onRestore }: { doc: Doc; onPatch: (p: Parameters<typeof updateDoc>[2]) => Promise<void>; onRestore: (title: string, content: string) => void }) {
  const r = `doc:${doc.id}`;
  const toast = useUi((s) => s.toast);
  const tags = useData(() => tagsOf(app.db, r), ["tags", "documents"], [r]);
  const back = useData(() => backlinks(app.db, doc.id), ["relations", "documents"], [doc.id]);
  const rels = useData(async () => {
    const list = (await relationsOf(app.db, r)).filter((x) => x.origin !== "wikilink" || x.src !== r);
    const labels = await refLabels(app.db, list.map((x) => (x.src === r ? x.dst : x.src)));
    return list.map((x) => ({ ...x, other: x.src === r ? x.dst : x.src, label: labels.get(x.src === r ? x.dst : x.src) ?? "" }));
  }, ["relations", "documents"], [r]);
  const projects = useData(() => listProjects(app.db), ["projects"]);
  const folders = useData(() => app.db.query<{ folder: string }>("SELECT DISTINCT folder FROM documents WHERE folder <> '' ORDER BY folder"), ["documents"]);
  const [newTag, setNewTag] = useState("");
  const [busyAi, setBusyAi] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [linkTo, setLinkTo] = useState("");
  const ai = (JSON.parse(doc.properties || "{}") as { ai?: AiSuggestions }).ai;

  const runAi = async () => {
    setBusyAi(true);
    try {
      const s = await enrichDocument(app.db, app.platform, doc);
      if (!s) toast(doc.privacy === "excluded" ? "Este documento está excluido de la IA." : "El documento no tiene texto que analizar.");
    } catch (e) { reportError(e); } finally { setBusyAi(false); }
  };
  const findLinks = async () => { try { const n = await detectMentions(app.db, doc.id); toast(n ? `${n} conexiones sugeridas` : "No se encontraron menciones de otros documentos"); } catch (e) { reportError(e); } };
  const link = async () => {
    const target = await findDocByTitle(app.db, linkTo.trim());
    if (!target) { toast("No existe un documento con ese título", "error"); return; }
    try { await addRelation(app.db, r, `doc:${target.id}`, "reference"); setLinkTo(""); } catch (e) { reportError(e); }
  };

  return (
    <div className="text-[13px]">
      <Section title="Propiedades" icon={FolderOpen}>
        <div className="space-y-2">
          <label className="block text-xs text-muted">Privacidad
            <Select value={doc.privacy} onChange={(e) => void onPatch({ privacy: e.target.value as Privacy })} className="mt-0.5">
              {Object.entries(PRIVACY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
            <span className="block text-[11px] text-faint mt-0.5">{PRIVACY_HINT[doc.privacy]}</span>
          </label>
          <label className="block text-xs text-muted">Carpeta
            <Input list="z-folders" defaultValue={doc.folder} placeholder="p. ej. Universidad/Álgebra" className="mt-0.5"
              onBlur={(e) => { if (e.target.value.trim() !== doc.folder) void onPatch({ folder: e.target.value.trim().replace(/^\/+|\/+$/g, "") }); }} />
            <datalist id="z-folders">{folders.data?.map((f) => <option key={f.folder} value={f.folder} />)}</datalist>
          </label>
          <label className="block text-xs text-muted">Proyecto
            <Select value={doc.project_id ?? ""} onChange={(e) => void onPatch({ projectId: e.target.value || null })} className="mt-0.5">
              <option value="">Sin proyecto</option>
              {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </label>
          <div className="text-[11px] text-faint">Creado {fmtDate(doc.created_at, true)} · editado {relTime(doc.updated_at)} · {doc.source}</div>
        </div>
      </Section>

      <Section title="Etiquetas" icon={TagIcon}>
        <div className="flex flex-wrap gap-1 mb-1.5">
          {tags.data?.map((t) => (
            <span key={t.id} className="inline-flex items-center gap-0.5 rounded-[3px] border border-line pl-1.5 text-xs">
              #{t.name}
              <button type="button" aria-label={`Quitar etiqueta ${t.name}`} className="px-1 text-faint hover:text-fg" onClick={() => void removeTag(app.db, r, t.id).catch(reportError)}>×</button>
            </span>
          ))}
          {!tags.data?.length && <span className="text-xs text-faint">Sin etiquetas</span>}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (newTag.trim()) void addTag(app.db, r, newTag).then(() => setNewTag("")).catch(reportError); }}>
          <Input value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="Añadir etiqueta y pulsar Intro" />
        </form>
      </Section>

      <Section title="Enlaces" icon={Link2} action={<button type="button" className="text-accent hover:underline" onClick={() => void findLinks()}>Detectar menciones</button>}>
        <div className="text-[11px] text-faint mb-1">Enlaces entrantes ({back.data?.length ?? 0})</div>
        {back.data?.map((b) => <button key={b.id} type="button" onClick={() => openRef(`doc:${b.id}`)} className="block w-full text-left truncate text-xs py-0.5 hover:text-accent">{b.title}</button>)}
        <div className="text-[11px] text-faint mt-2 mb-1">Relaciones</div>
        {rels.data?.length ? rels.data.map((x) => (
          <div key={x.id} className="flex items-center gap-1 py-0.5 text-xs">
            <button type="button" onClick={() => openRef(x.other)} className="truncate hover:text-accent text-left flex-1" title={x.justification ?? ""}>
              {x.label} <span className="text-faint">· {REF_KIND_LABEL[x.other.split(":")[0]!]}</span>
            </button>
            {x.status === "suggested" ? (
              <>
                <Badge tone="accent" title={x.justification ?? ""}>{x.origin === "ai" ? "IA" : "sugerida"}</Badge>
                <IconButton icon={Check} label="Aceptar relación" className="h-5 w-5" onClick={() => void setRelationStatus(app.db, x.id, "accepted").catch(reportError)} />
                <IconButton icon={X} label="Rechazar relación" className="h-5 w-5" onClick={() => void setRelationStatus(app.db, x.id, "rejected").catch(reportError)} />
              </>
            ) : x.origin !== "wikilink" && x.origin !== "system" && (
              <IconButton icon={X} label="Eliminar relación" className="h-5 w-5" onClick={() => void deleteRelation(app.db, x.id).catch(reportError)} />
            )}
          </div>
        )) : <div className="text-xs text-faint">Ninguna</div>}
        <form className="mt-1.5" onSubmit={(e) => { e.preventDefault(); void link(); }}>
          <Input list="z-titles" value={linkTo} onChange={(e) => setLinkTo(e.target.value)} placeholder="Relacionar con… (título)" />
        </form>
      </Section>

      <Section title="Sugerencias de IA" icon={Sparkles} action={doc.privacy !== "excluded" && <button type="button" disabled={busyAi} className="text-accent hover:underline disabled:opacity-50" onClick={() => void runAi()}>{busyAi ? "Analizando…" : ai ? "Volver a analizar" : "Analizar"}</button>}>
        {doc.privacy === "excluded" ? <p className="text-xs text-faint">Excluido: no se envía a ningún modelo.</p> : !ai ? <p className="text-xs text-faint">Analiza el documento para obtener resumen, etiquetas y conceptos. Nada se aplica sin tu confirmación, salvo los conceptos, que aparecen como relaciones sugeridas.</p> : (
          <div className="space-y-1.5 text-xs">
            <div className="text-[11px] text-faint">{ai.provider}/{ai.model} · {relTime(ai.at)}</div>
            {ai.summary && <p className="text-muted leading-relaxed">{ai.summary}</p>}
            {ai.category && <div>Categoría sugerida: <span className="text-fg">{ai.category}</span>
              {!doc.folder && <button type="button" className="ml-1 text-accent hover:underline" onClick={() => void onPatch({ folder: ai.category! })}>usar como carpeta</button>}</div>}
            {!!ai.tags?.length && <div className="flex flex-wrap gap-1">{ai.tags.filter((t) => !tags.data?.some((x) => x.name.toLowerCase() === t)).map((t) => (
              <button key={t} type="button" title="Añadir etiqueta" className="rounded-[3px] border border-dashed border-accent/50 px-1.5 text-accent hover:bg-surface-2" onClick={() => void addTag(app.db, r, t, "ai").catch(reportError)}>+ #{t}</button>
            ))}</div>}
          </div>
        )}
      </Section>

      <Section title="Versiones" icon={History} action={<button type="button" className="text-accent hover:underline" onClick={() => setShowVersions(true)}>Ver historial</button>}>
        <p className="text-xs text-faint">Cada edición guarda la versión anterior.</p>
      </Section>
      {showVersions && <VersionsModal doc={doc} onClose={() => setShowVersions(false)} onRestore={(t, c) => { onRestore(t, c); setShowVersions(false); }} />}
      <TitlesList />
    </div>
  );
}

function TitlesList() {
  const t = useData(allTitles, ["documents"]);
  return <datalist id="z-titles">{t.data?.slice(0, 500).map((x) => <option key={x} value={x} />)}</datalist>;
}

function VersionsModal({ doc, onClose, onRestore }: { doc: Doc; onClose: () => void; onRestore: (title: string, content: string) => void }) {
  const v = useData(() => versions(app.db, doc.id), ["documents"], [doc.id]);
  const [sel, setSel] = useState<number | null>(null);
  const cur = v.data?.find((x) => x.id === sel);
  return (
    <Modal open wide title={`Historial · ${doc.title}`} onClose={onClose} footer={cur && <Button icon={RotateCcw} variant="primary" onClick={() => onRestore(cur.title, cur.content)}>Restaurar esta versión</Button>}>
      {!v.data?.length ? <Empty icon={History} title="Sin versiones anteriores" /> : (
        <div className="flex gap-3 h-[55vh]">
          <ul className="w-48 shrink-0 overflow-auto border-r border-line pr-2">
            {v.data.map((x) => <li key={x.id}><button type="button" onClick={() => setSel(x.id)} className={cx("w-full text-left px-2 py-1 rounded-z text-xs", sel === x.id ? "bg-surface-2" : "hover:bg-surface-2")}>{fmtDate(x.created_at, true)}<div className="text-faint truncate">{x.title}</div></button></li>)}
          </ul>
          <pre className="flex-1 overflow-auto whitespace-pre-wrap text-xs font-mono text-muted">{cur ? cur.content : "Selecciona una versión."}</pre>
        </div>
      )}
    </Modal>
  );
}
