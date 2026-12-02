import { useState } from "react";
import { Plug, FolderOpen, RefreshCw, Trash2, CalendarDays, Mail, HardDrive, GitBranch, Check, Unlink, Link2, Info } from "lucide-react";
import { app } from "../../app";
import { listIntegrations, saveIntegration, removeIntegration, syncHistory, scan, importItems, syncIntegration, syncIcsUrl, unlinkItem, relinkItem, type ConnectorKind, type Integration, type FolderConfig, type ScanItem } from "../../integrations/connectors";
import { makeEnricher } from "../../ai/enrich";
import { getSetting } from "../../core/services/settings";
import { useData } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Badge, Button, confirmDialog, Field, Header, Input, Modal, Toggle, fmtDate, relTime } from "../kit";

const KIND_LABEL: Record<ConnectorKind, string> = { oganesson: "Oganesson", local_folder: "Carpeta local", obsidian: "Bóveda de Obsidian", ics_url: "Calendario ICS (URL)", github: "GitHub" };
const STATE_LABEL = { new: "Nuevo", changed: "Modificado", unchanged: "Sin cambios", unlinked: "Desvinculado" } as const;

async function enricher() { return makeEnricher(app.db, app.platform, { ai: await getSetting(app.db, "ai.autoEnrich", false) }); }

export default function Integrations() {
  const list = useData(() => listIntegrations(app.db), ["integrations"]);
  const [adding, setAdding] = useState<ConnectorKind | null>(null);
  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title="Integraciones" sub="Todas las fuentes son de solo lectura: Zinc copia o enlaza, nunca modifica ni borra los originales." />
      <div className="flex-1 overflow-auto p-4 space-y-6 max-w-4xl">
        <section>
          <h2 className="text-xs text-muted mb-2">Conectadas</h2>
          {!list.data?.length ? <p className="text-xs text-faint">Ninguna todavía.</p> : <div className="space-y-2">{list.data.map((i) => <IntegrationCard key={i.id} integ={i} />)}</div>}
        </section>
        <section>
          <h2 className="text-xs text-muted mb-2">Añadir</h2>
          <div className="grid grid-cols-2 gap-2">
            <AddCard icon={Plug} title="Oganesson" desc="Importa las notas que exportes desde Oganesson a una carpeta de intercambio (con manifiesto zinc-manifest.json o archivos sueltos). No accede a su base de datos." onClick={() => setAdding("oganesson")} />
            <AddCard icon={FolderOpen} title="Carpeta local" desc="Vigila una carpeta y detecta archivos nuevos o modificados." onClick={() => setAdding("local_folder")} />
            <AddCard icon={FolderOpen} title="Obsidian" desc="Importa los Markdown de una bóveda; los [[enlaces]] y #etiquetas se convierten en relaciones." onClick={() => setAdding("obsidian")} />
            <AddCard icon={CalendarDays} title="Calendario por URL (ICS)" desc="Suscripción de solo lectura, p. ej. la «dirección secreta en formato iCal» de Google Calendar." onClick={() => setAdding("ics_url")} />
          </div>
        </section>
        <section>
          <h2 className="text-xs text-muted mb-2">Requieren configuración adicional</h2>
          <div className="grid grid-cols-2 gap-2">
            <Blocked icon={CalendarDays} title="Google Calendar (API)" desc="Necesita un cliente OAuth propio de Google Cloud. Mientras tanto, usa la suscripción ICS de solo lectura." />
            <Blocked icon={Mail} title="Gmail" desc="Necesita OAuth y una selección explícita de etiquetas o remitentes: Zinc nunca indexará el buzón completo." />
            <Blocked icon={HardDrive} title="Google Drive" desc="Necesita OAuth. Alternativa disponible: sincroniza Drive para escritorio y conecta esa carpeta como «Carpeta local»." />
            <Blocked icon={GitBranch} title="GitHub" desc="Disponible por proyecto (pestaña GitHub) para repositorios públicos. Los privados necesitan un token (pendiente)." />
          </div>
          <p className="text-[11px] text-faint mt-2 flex items-center gap-1"><Info size={11} aria-hidden />Los detalles y requisitos están en DEVELOPMENT_STATUS.md.</p>
        </section>
      </div>
      {adding && <AddModal kind={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function AddCard({ icon: Icon, title, desc, onClick }: { icon: typeof Plug; title: string; desc: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-left rounded-z border border-line bg-surface p-3 hover:border-accent/50">
      <div className="flex items-center gap-2 font-medium"><Icon size={14} strokeWidth={1.75} aria-hidden />{title}</div>
      <p className="text-xs text-muted mt-1">{desc}</p>
    </button>
  );
}
function Blocked({ icon: Icon, title, desc }: { icon: typeof Plug; title: string; desc: string }) {
  return (
    <div className="rounded-z border border-dashed border-line p-3 opacity-80">
      <div className="flex items-center gap-2 font-medium text-muted"><Icon size={14} strokeWidth={1.75} aria-hidden />{title}<Badge>No disponible</Badge></div>
      <p className="text-xs text-faint mt-1">{desc}</p>
    </div>
  );
}

function AddModal({ kind, onClose }: { kind: ConnectorKind; onClose: () => void }) {
  const toast = useUi((s) => s.toast);
  const [name, setName] = useState(KIND_LABEL[kind]);
  const [cfg, setCfg] = useState<FolderConfig>({ root: "", recursive: true, autoImport: kind === "obsidian", folder: kind === "oganesson" ? "Oganesson" : kind === "obsidian" ? "Obsidian" : "" });
  const [url, setUrl] = useState("");
  const isIcs = kind === "ics_url";
  const save = async () => {
    try {
      const id = await saveIntegration(app.db, kind, name.trim() || KIND_LABEL[kind], isIcs ? { url: url.trim() } : cfg);
      const [integ] = (await listIntegrations(app.db)).filter((i) => i.id === id);
      onClose();
      if (integ && isIcs) { const r = await syncIcsUrl(app.db, app.platform, integ); toast(`Calendario sincronizado: ${r.added} eventos`, "success"); }
      else if (integ) { const r = await syncIntegration(app.db, app.platform, integ, await enricher()); toast(`${r.added} importados${r.pendingReview ? `, ${r.pendingReview} pendientes de revisión` : ""}`, "success"); }
    } catch (e) { reportError(e); }
  };
  return (
    <Modal open title={`Conectar ${KIND_LABEL[kind]}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={isIcs ? !/^https:\/\//.test(url.trim()) : !cfg.root} onClick={() => void save()}>Conectar</Button></>}>
      <div className="space-y-3">
        <Field label="Nombre"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {isIcs ? (
          <Field label="URL del calendario (https)" hint="La URL se guarda en la base de datos local. Trátala como una contraseña: quien la tenga puede leer el calendario.">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/basic.ics" />
          </Field>
        ) : (<>
          <Field label="Carpeta" hint={kind === "oganesson" ? "La carpeta donde exportas desde Oganesson. Ver OGANESSON_INTEGRATION.md para el formato del manifiesto." : undefined}>
            <div className="flex gap-2"><Input readOnly value={cfg.root} placeholder="Ninguna carpeta seleccionada" /><Button icon={FolderOpen} onClick={() => void app.platform.pickFolder().then((d) => d && setCfg({ ...cfg, root: d })).catch(reportError)}>Elegir…</Button></div>
          </Field>
          <Toggle checked={cfg.recursive} onChange={(v) => setCfg({ ...cfg, recursive: v })} label="Incluir subcarpetas" />
          <Toggle checked={cfg.autoImport} onChange={(v) => setCfg({ ...cfg, autoImport: v })} label="Importar automáticamente los archivos nuevos (si no, quedan pendientes de revisión)" />
          <Field label="Carpeta de destino en Zinc"><Input value={cfg.folder} onChange={(e) => setCfg({ ...cfg, folder: e.target.value })} /></Field>
        </>)}
      </div>
    </Modal>
  );
}

function IntegrationCard({ integ }: { integ: Integration }) {
  const toast = useUi((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<ScanItem[] | null>(null);
  const [showLog, setShowLog] = useState(false);
  const log = useData(() => (showLog ? syncHistory(app.db, integ.id) : Promise.resolve([])), ["integrations"], [showLog, integ.id]);
  const cfg = JSON.parse(integ.config) as Partial<FolderConfig> & { url?: string };
  const isIcs = integ.kind === "ics_url";
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } catch (e) { reportError(e); } finally { setBusy(false); } };
  const sync = () => run(async () => {
    if (isIcs) { const r = await syncIcsUrl(app.db, app.platform, integ); toast(`${r.added} nuevos, ${r.updated} actualizados`, "success"); return; }
    const r = await syncIntegration(app.db, app.platform, integ, await enricher());
    toast(`${r.added} importados, ${r.updated} actualizados${r.pendingReview ? `, ${r.pendingReview} pendientes de revisión` : ""}${r.manifestErrors.length ? ` · ${r.manifestErrors.length} avisos del manifiesto` : ""}`, r.manifestErrors.length ? "info" : "success");
  });
  const openReview = () => run(async () => { const r = await scan(app.db, app.platform, integ); setReview(r.items); if (r.errors.length) toast(r.errors.slice(0, 3).join(" · "), "error"); });
  const remove = async () => {
    if (!(await confirmDialog(`¿Desconectar «${integ.name}»?`, { confirmText: "Desconectar", danger: false, detail: "Los archivos originales no se tocan. A continuación puedes elegir si conservar los documentos ya importados." }))) return;
    const purge = await confirmDialog("¿Eliminar también de Zinc los documentos y eventos importados desde esta fuente?", { confirmText: "Eliminar importados", detail: "Si cancelas, se conservan como documentos normales." });
    await run(async () => { await removeIntegration(app.db, app.platform, integ.id, purge); if (cfg.root) await app.platform.revokeFolder(cfg.root).catch(() => {}); toast("Integración desconectada", "success"); });
  };
  return (
    <div className="rounded-z border border-line bg-surface p-3">
      <div className="flex items-center gap-2">
        <span className="font-medium">{integ.name}</span><Badge>{KIND_LABEL[integ.kind]}</Badge>
        {integ.last_error ? <Badge tone="danger" title={integ.last_error}>Error</Badge> : integ.last_sync_at ? <Badge tone="ok">Sincronizada</Badge> : null}
        <div className="ml-auto flex gap-1.5">
          {!isIcs && <Button size="sm" disabled={busy} onClick={() => void openReview()}>Revisar</Button>}
          <Button size="sm" icon={RefreshCw} disabled={busy} onClick={() => void sync()}>{busy ? "Sincronizando…" : "Sincronizar"}</Button>
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void remove()}>Desconectar</Button>
        </div>
      </div>
      <p className="text-[11px] text-faint mt-1 truncate">{isIcs ? "URL privada configurada" : cfg.root}{integ.last_sync_at ? ` · última sincronización ${relTime(integ.last_sync_at)}` : ""}</p>
      {integ.last_error && <p className="text-xs text-danger mt-1">{integ.last_error}</p>}
      <button type="button" className="text-[11px] text-accent hover:underline mt-1" onClick={() => setShowLog(!showLog)}>{showLog ? "Ocultar historial" : "Ver historial"}</button>
      {showLog && (
        <table className="w-full text-[11px] mt-1">
          <tbody>{log.data?.map((l) => <tr key={l.id} className="border-t border-line"><td className="py-0.5">{fmtDate(l.started_at, true)}</td><td>{l.status}</td><td>+{l.added} ~{l.updated} ={l.skipped} ✕{l.errors}</td><td className="truncate max-w-[240px] text-faint" title={l.detail ?? ""}>{l.detail}</td></tr>)}</tbody>
        </table>
      )}
      {review && <ReviewModal integ={integ} items={review} onClose={() => setReview(null)} />}
    </div>
  );
}

function ReviewModal({ integ, items, onClose }: { integ: Integration; items: ScanItem[]; onClose: () => void }) {
  const toast = useUi((s) => s.toast);
  const [sel, setSel] = useState<Set<string>>(() => new Set(items.filter((i) => i.state === "new" || i.state === "changed").map((i) => i.externalId)));
  const [busy, setBusy] = useState(false);
  const imp = async () => {
    setBusy(true);
    try { const r = await importItems(app.db, app.platform, integ, items.filter((i) => sel.has(i.externalId)), await enricher()); toast(`${r.added} importados, ${r.updated} actualizados`, "success"); onClose(); } catch (e) { reportError(e); } finally { setBusy(false); }
  };
  return (
    <Modal open wide title={`Revisar · ${integ.name}`} onClose={onClose} footer={<><span className="mr-auto text-xs text-muted self-center">{sel.size} seleccionados</span><Button onClick={onClose}>Cerrar</Button><Button variant="primary" icon={Check} disabled={busy || !sel.size} onClick={() => void imp()}>{busy ? "Importando…" : "Importar seleccionados"}</Button></>}>
      {!items.length ? <p className="text-xs text-muted">No se encontraron archivos compatibles.</p> : (
        <ul className="divide-y divide-line max-h-[55vh] overflow-auto">
          {items.map((it) => (
            <li key={it.externalId} className="flex items-center gap-2 py-1.5 text-[13px]">
              <input type="checkbox" className="accent-[var(--z-accent)]" aria-label={`Seleccionar ${it.title}`} disabled={it.state === "unlinked"} checked={sel.has(it.externalId)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(it.externalId); else n.delete(it.externalId); setSel(n); }} />
              <span className="flex-1 truncate" title={it.rel}>{it.title}<span className="text-[11px] text-faint ml-2">{it.rel}</span></span>
              <Badge tone={it.state === "new" ? "accent" : it.state === "changed" ? "warn" : "neutral"}>{STATE_LABEL[it.state]}</Badge>
              {it.documentId && <button type="button" className="text-[11px] text-accent hover:underline" onClick={() => openRef(`doc:${it.documentId}`)}>abrir</button>}
              {it.documentId && it.state !== "unlinked" && <button type="button" title="Desvincular: la copia se queda en Zinc y no se vuelve a sincronizar" className="text-faint hover:text-fg" onClick={() => void unlinkItem(app.db, integ.id, it.externalId).then(onClose).catch(reportError)}><Unlink size={13} aria-label="Desvincular" /></button>}
              {it.state === "unlinked" && <button type="button" title="Volver a vincular" className="text-faint hover:text-fg" onClick={() => void relinkItem(app.db, integ.id, it.externalId).then(onClose).catch(reportError)}><Link2 size={13} aria-label="Volver a vincular" /></button>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
