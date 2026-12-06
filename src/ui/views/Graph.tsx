import { useEffect, useMemo, useRef, useState } from "react";
import Sigma, { DEFAULT_STYLES } from "sigma";
import FA2Layout from "graphology-layout-forceatlas2/worker";
import type Graph from "graphology";
import { Maximize2, Minimize2, RotateCcw, Play, Pause, Pin, PinOff, ExternalLink, X, Plus, Crosshair, Network, SlidersHorizontal, Waypoints, Circle, Target, Orbit, Grid3x3, Boxes, GitFork, Box, ChevronRight, Search, Globe, Disc3, Tornado, type LucideIcon } from "lucide-react";
import { app } from "../../app";
import { loadGraph, savePositions, clearPositions, type GraphData } from "../../core/services/graph";
import { getSetting, setSetting } from "../../core/services/settings";
import { buildGraph, comfortRatio, DEFAULT_GRAPH_SETTINGS, hiddenLabels, inLabelView, shapeLayout, TYPE_COLOR, TYPE_LABEL, type GraphSettings, type GraphShape, type LabelBox, type UniverseBy, type UniverseShape, UNIVERSE_SHAPES, UNIVERSE_PALETTE } from "../graphModel";
import { shapeDots } from "../shapeThumb";

const SHAPES: { id: GraphShape; label: string; icon: LucideIcon }[] = [
  { id: "organic", label: "Orgánico (fuerzas)", icon: Waypoints }, { id: "circle", label: "Círculo", icon: Circle },
  { id: "rings", label: "Anillos", icon: Target }, { id: "spiral", label: "Espiral", icon: Orbit },
  { id: "clusters", label: "Galaxias (por grupo)", icon: Boxes }, { id: "tree", label: "Árbol (por nivel)", icon: GitFork },
  { id: "grid", label: "Cuadrícula", icon: Grid3x3 },
];
const MIN_RATIO = 0.03, MAX_RATIO = 6;
import { useData, useDebounced } from "../hooks";
import { openRef, reportError, useUi } from "../store";
import { Button, cx, Empty, IconButton, Input, Select, VaultImage } from "../kit";
import { token } from "../theme";
import { REF_KIND_LABEL } from "../refs";
import Universe from "./Universe";

export default function GraphView() {
  const { route, go } = useUi();
  const center = route.id && route.id.includes(":") ? route.id : null;
  const [settings, setSettings] = useState<GraphSettings | null>(null);
  useEffect(() => { getSetting(app.db, "graph.settings", DEFAULT_GRAPH_SETTINGS).then((s) => setSettings({ ...DEFAULT_GRAPH_SETTINGS, ...s }), reportError); }, []);
  const persisted = useDebounced(settings, 500);
  useEffect(() => { if (persisted) void setSetting(app.db, "graph.settings", persisted).catch(() => {}); }, [persisted]);

  const data = useData(async () => {
    if (!settings) return null;
    const d = await loadGraph(app.db, { tags: settings.tags, tasks: settings.tasks, events: settings.events, suggested: settings.suggested, missing: settings.missing });
    const tagsByRef = new Map<string, string[]>();
    for (const r of await app.db.query<{ ref: string; name: string }>("SELECT g.ref, t.name FROM taggings g JOIN tags t ON t.id = g.tag_id")) (tagsByRef.get(r.ref) ?? tagsByRef.set(r.ref, []).get(r.ref)!).push(r.name);
    const projectNames = new Map((await app.db.query<{ id: string; name: string }>("SELECT id, name FROM projects")).map((p) => [p.id, p.name]));
    return { d, tagsByRef, projectNames };
  }, ["documents", "relations", "tags", "projects", "tasks", "events", "goals"], [settings?.tags, settings?.tasks, settings?.events, settings?.suggested, settings?.missing]);

  const toast = useUi((s) => s.toast);
  if (!settings) return null;
  const change = (p: Partial<GraphSettings>) => setSettings((s) => ({ ...s!, ...p }));
  return (
    <div className="relative flex-1 min-h-0 flex">
      {settings.universe
        ? <Universe settings={settings} data={data.data ?? null} center={center} onChange={change} onFail={() => { change({ universe: false }); toast("WebGL no está disponible: se muestra el grafo 2D", "error"); }} />
        : <Canvas settings={settings} data={data.data ?? null} center={center} onCenter={(c) => go({ view: "graph", id: c ?? undefined })} onShape={(shape) => change({ shape })} onUniverse={() => change({ universe: true })} />}
      <Panels settings={settings} onChange={change} center={center} onExitLocal={() => go({ view: "graph" })} />
    </div>
  );
}

interface Hover { node: string; x: number; y: number }

function Canvas({ settings, data, center, onCenter, onShape, onUniverse }: { onUniverse: () => void; settings: GraphSettings; data: { d: GraphData; tagsByRef: Map<string, string[]>; projectNames: Map<string, string> } | null; center: string | null; onCenter: (c: string | null) => void; onShape: (s: GraphShape) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const sigma = useRef<Sigma | null>(null);
  const layout = useRef<FA2Layout | null>(null);
  const graph = useRef<Graph | null>(null);
  const hovered = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [running, setRunning] = useState(false);
  const [full, setFull] = useState(false);
  const [noGl, setNoGl] = useState(false);
  const [theme, setThemeName] = useState(document.documentElement.dataset.theme);
  const shapeRef = useRef(settings.shape);
  shapeRef.current = settings.shape;
  const anim = useRef(0);
  const hiddenLbl = useRef<Set<string>>(new Set());
  const toast = useUi((s) => s.toast);
  useEffect(() => { const f = (e: Event) => setThemeName((e as CustomEvent<string>).detail); window.addEventListener("zinc-theme", f); return () => window.removeEventListener("zinc-theme", f); }, []);

  const g = useMemo(() => (data ? buildGraph({ data: data.d, settings, tagsByRef: data.tagsByRef, projectNames: data.projectNames, center, viewportPx: Math.min(host.current?.clientWidth || 700, host.current?.clientHeight || 700) }) : null),
    // Forces/display-only settings must not rebuild the graph (that would discard the running layout).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, center, settings.search, settings.orphans, settings.colorBy, JSON.stringify(settings.groups), settings.depth, settings.nodeSize, settings.linkThickness]);

  const persist = () => {
    const gr = graph.current;
    if (!gr || shapeRef.current !== "organic") return; // shapes are computed, only free layouts are saved
    const pos: { ref: string; x: number; y: number; pinned: boolean }[] = [];
    gr.forEachNode((k, a) => pos.push({ ref: k, x: a.x as number, y: a.y as number, pinned: !!a.pinned }));
    void savePositions(app.db, pos).catch(reportError);
  };
  const stopLayout = () => { if (layout.current?.isRunning()) { layout.current.stop(); persist(); } setRunning(false); };
  const startLayout = (ms?: number) => {
    if (!layout.current) return;
    layout.current.start(); setRunning(true);
    if (ms) setTimeout(() => { if (layout.current?.isRunning()) stopLayout(); }, ms);
  };

  // (Re)create renderer and layout when the graph topology changes.
  useEffect(() => {
    if (!g || !host.current) return;
    setNoGl(false);
    graph.current = g;
    const fg = token("fg"), muted = token("muted"), faint = token("faint"), surface = token("surface");
    const edgeColor = theme === "light" ? "#b9c9cc" : "#2f5157";
    // Links take a translucent tint of the node they leave from, so clusters read as colour fields.
    const alpha = theme === "light" ? "80" : "70";
    g.forEachEdge((e, a, _s, _t, sa) => {
      const c = String(sa.color ?? "");
      g.setEdgeAttribute(e, "color", a.status === "suggested" ? (theme === "light" ? "#d9c9a0" : "#5a5038") : /^#[0-9a-f]{6}$/i.test(c) ? c + alpha : edgeColor);
    });
    let s: Sigma;
    try { s = new Sigma(g, host.current, {
      styles: { ...DEFAULT_STYLES, nodes: { ...DEFAULT_STYLES.nodes, labelColor: muted, backdropColor: surface, backdropShadowColor: "rgba(0,0,0,0.45)", labelFont: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif", labelSize: 12 } },
      settings: { enableNodeDrag: true, labelRenderedSizeThreshold: settings.textFade, renderLabels: settings.labels, gestureTarget: "graph", hideEdgesOnMove: g.size > 15000, stagePadding: 60, autoRescale: true, itemSizesReference: "screen", minCameraRatio: MIN_RATIO, maxCameraRatio: MAX_RATIO },
      nodeReducer: (key, _d, _a, state, _gs, gr) => {
        const focus = hovered.current ?? selectedRef.current;
        if (!focus || !gr.hasNode(focus)) return hiddenLbl.current.has(key) ? { labelVisibility: "hidden" } : {};
        if (key === focus) return { labelVisibility: "visible", zIndex: 2, labelColor: fg, highlighted: true, size: (gr.getNodeAttribute(key, "size") as number) * 1.35 };
        if (gr.areNeighbors(key, focus)) return { labelVisibility: "visible", zIndex: 1, labelColor: fg };
        return state.isDragged ? {} : { color: faint, labelVisibility: "hidden", zIndex: 0, opacity: 0.35 };
      },
      edgeReducer: (key, _d, _a, _st, _gs, gr) => {
        const focus = hovered.current ?? selectedRef.current;
        if (!focus || !gr.hasNode(focus)) return {};
        return gr.hasExtremity(key, focus) ? { color: token("accent"), size: 1.4 * settings.linkThickness, zIndex: 1 } : { visibility: "hidden" };
      },
    }); } catch (e) { console.error(e); host.current.replaceChildren(); setNoGl(true); return; } // no WebGL at all: say so instead of crashing
    sigma.current = s;
    // Pinch sends Ctrl+wheel, while ordinary scrolling pans in viewport coordinates.
    const el = host.current;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault(); e.stopPropagation();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dy = e.deltaY * unit;
      const cam = s.getCamera();
      if (!e.ctrlKey) {
        const { x, y } = cam.getState();
        const origin = s.viewportToFramedGraph({ x: 0, y: 0 });
        const target = s.viewportToFramedGraph({ x: e.deltaX * unit, y: dy });
        cam.setState({ x: x + target.x - origin.x, y: y + target.y - origin.y });
        return;
      }
      const k = Math.exp(Math.max(-0.4, Math.min(0.4, dy * 0.012)));
      const r = el.getBoundingClientRect();
      const ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, cam.getState().ratio * k));
      cam.setState(s.getViewportZoomedState({ x: e.clientX - r.left, y: e.clientY - r.top }, ratio));
    };
    el.addEventListener("wheel", onWheel, { passive: false, capture: true });

    // Hide labels that would overlap another label or node; recomputed (throttled) after each render, so they
    // show up as you zoom in. Refreshes only when the set changes, so it settles instead of looping.
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = "12px Segoe UI Variable Text, Segoe UI, system-ui, sans-serif";
    const widths = new Map<string, number>();
    const textWidth = (t: string) => widths.get(t) ?? widths.set(t, ctx ? ctx.measureText(t).width : t.length * 6.5).get(t)!;
    let relabelTimer = 0;
    const relabel = () => {
      relabelTimer = 0;
      if (!s.getSetting("renderLabels")) { if (hiddenLbl.current.size) { hiddenLbl.current = new Set(); s.refresh({ skipIndexation: true }); } return; }
      const { width, height } = s.getDimensions();
      const threshold = s.getSetting("labelRenderedSizeThreshold");
      const items: LabelBox[] = [];
      g.forEachNode((k) => {
        const d = s.getNodeDisplayData(k);
        if (!d || d.visibility === "hidden") return;
        const p = s.framedGraphToViewport(d), size = s.scaleSize(d.size);
        if (!inLabelView(p.x, p.y, width, height)) return;
        items.push({ key: k, x: p.x, y: p.y, size, width: textWidth(String(d.label ?? "")), label: !!d.label && size >= threshold });
      });
      items.sort((a, b) => b.size - a.size);
      const next = hiddenLabels(items);
      const cur = hiddenLbl.current;
      if (next.size === cur.size && [...next].every((k) => cur.has(k))) return;
      hiddenLbl.current = next;
      s.refresh({ skipIndexation: true });
    };
    s.on("afterRender", () => { if (!relabelTimer) relabelTimer = window.setTimeout(relabel, 90); });

    // Big graphs start zoomed in so nodes are not squeezed together (sigma fits everything by default).
    const dims = s.getDimensions();
    s.getCamera().setState({ ratio: comfortRatio(g.order, dims.width, dims.height) });
    s.on("enterNode", ({ node, event }) => { hovered.current = node; setHover({ node, x: event.x, y: event.y }); s.refresh({ skipIndexation: true }); });
    s.on("leaveNode", () => { hovered.current = null; setHover(null); s.refresh({ skipIndexation: true }); });
    s.on("clickNode", ({ node }) => { selectedRef.current = node; setSelected(node); s.refresh({ skipIndexation: true }); });
    s.on("clickStage", () => { selectedRef.current = null; setSelected(null); s.refresh({ skipIndexation: true }); });
    s.on("doubleClickNode", ({ node, preventSigmaDefault }) => { preventSigmaDefault(); if (!/^(tag|missing|image):/.test(node)) openRef(node); });
    s.on("nodeDragStart", ({ node }) => { g.setNodeAttribute(node, "fixed", true); });
    s.on("nodeDragEnd", ({ node }) => {
      // Dragged nodes stay where the user put them (pinned), like Obsidian.
      g.mergeNodeAttributes(node, { fixed: true, pinned: true });
      persist();
    });

    const big = g.order > 2000;
    const fa2 = new FA2Layout(g, { settings: { gravity: settings.gravity, scalingRatio: settings.repulsion, slowDown: settings.slowDown, barnesHutOptimize: big, edgeWeightInfluence: settings.linkStrength, adjustSizes: false, linLogMode: false, strongGravityMode: true } });
    layout.current = fa2;
    let needsLayout = false;
    g.forEachNode((_k, a) => { if (!a.hadPosition) needsLayout = true; });
    if (needsLayout && g.order > 1 && shapeRef.current === "organic") startLayout(Math.min(12000, 2500 + g.order * 2));
    if (center && g.hasNode(center)) { selectedRef.current = center; setSelected(center); }
    return () => { el.removeEventListener("wheel", onWheel, { capture: true }); clearTimeout(relabelTimer); cancelAnimationFrame(anim.current); fa2.kill(); layout.current = null; s.kill(); sigma.current = null; setRunning(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, theme]);

  // Display-only settings apply live.
  useEffect(() => {
    sigma.current?.setSetting("labelRenderedSizeThreshold" as never, settings.textFade as never);
    sigma.current?.setSetting("renderLabels" as never, settings.labels as never);
  }, [settings.textFade, settings.labels]);
  // Forces restart the layout with new parameters.
  const firstForces = useRef(true);
  useEffect(() => {
    if (firstForces.current) { firstForces.current = false; return; }
    const gr = graph.current;
    if (!gr || !layout.current) return;
    layout.current.kill();
    layout.current = new FA2Layout(gr, { settings: { gravity: settings.gravity, scalingRatio: settings.repulsion, slowDown: settings.slowDown, barnesHutOptimize: gr.order > 2000, edgeWeightInfluence: settings.linkStrength, strongGravityMode: true } });
    if (shapeRef.current === "organic") startLayout(4000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.gravity, settings.repulsion, settings.slowDown, settings.linkStrength]);

  // Shapes: nodes glide to their place (ease-out), then the camera re-frames. Back to "organic" the forces take over.
  const lastShape = useRef<GraphShape>(settings.shape);
  useEffect(() => {
    const gr = graph.current, s = sigma.current;
    if (!gr || !s || !g) return;
    const prev = lastShape.current;
    lastShape.current = settings.shape;
    if (settings.shape === "organic") { if (prev !== "organic") startLayout(5000); return; }
    if (layout.current?.isRunning()) layout.current.stop();
    setRunning(false);
    const to = shapeLayout(gr, settings.shape);
    const from = new Map<string, [number, number]>();
    gr.forEachNode((k, a) => from.set(k, [a.x as number, a.y as number]));
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t0 = performance.now(), ms = instant ? 0 : 900;
    cancelAnimationFrame(anim.current);
    const step = (t: number) => {
      const p = ms ? Math.min(1, (t - t0) / ms) : 1, e = 1 - (1 - p) ** 3;
      gr.forEachNode((k) => { const f = from.get(k)!, d = to.get(k); if (d) gr.mergeNodeAttributes(k, { x: f[0] + (d.x - f[0]) * e, y: f[1] + (d.y - f[1]) * e }); });
      if (p < 1) anim.current = requestAnimationFrame(step);
      else { s.refresh(); const dm = s.getDimensions(); void s.getCamera().animate({ x: 0.5, y: 0.5, ratio: comfortRatio(gr.order, dm.width, dm.height), angle: 0 }, { duration: 400 }); } // full refresh re-measures the bounds so the shape fits
    };
    anim.current = requestAnimationFrame(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.shape, g, theme]);

  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void wrap.current?.requestFullscreen().catch(() => toast("Pantalla completa no disponible", "error")); };
  const resetLayout = async () => {
    stopLayout();
    await clearPositions(app.db).catch(reportError);
    const gr = graph.current;
    gr?.forEachNode((k, a) => { if (!a.pinned) { const t = Math.random() * Math.PI * 2, r = Math.random() * 100; gr.mergeNodeAttributes(k, { x: Math.cos(t) * r, y: Math.sin(t) * r, fixed: false }); } });
    startLayout(8000);
  };
  const togglePin = (k: string) => {
    const gr = graph.current;
    if (!gr?.hasNode(k)) return;
    const p = !gr.getNodeAttribute(k, "pinned");
    gr.mergeNodeAttributes(k, { pinned: p, fixed: p });
    persist(); setSelected(null); setTimeout(() => setSelected(k));
  };
  const focusNode = (k: string) => {
    const s = sigma.current;
    if (!s || !graph.current?.hasNode(k)) return;
    const d = s.getNodeDisplayData(k);
    if (d) void s.getCamera().animate({ x: d.x, y: d.y, ratio: 0.4 }, { duration: 400 });
  };

  const gr = graph.current;
  const sel = selected && gr?.hasNode(selected) ? { id: selected, a: gr.getNodeAttributes(selected), neighbours: gr.neighbors(selected) } : null;

  return (
    <div ref={wrap} className="z-graph relative flex-1 min-w-0 min-h-0">
      <div ref={host} className="absolute inset-0 touch-none" aria-label="Grafo de conocimiento" role="img" />
      {noGl && <div className="absolute inset-0 grid place-items-center"><Empty icon={Network} title="Este equipo no puede dibujar el grafo">WebGL no está disponible en este sistema. Actualiza los controladores gráficos o activa la aceleración por hardware.</Empty></div>}
      {g && g.order === 0 && <div className="absolute inset-0 grid place-items-center"><Empty icon={Network} title={settings.search ? "Ningún nodo coincide con la búsqueda" : "El grafo está vacío"}>Crea notas con [[enlaces]], importa documentos o activa etiquetas y tareas en los filtros.</Empty></div>}
      <div className="absolute left-3 top-3 flex items-center gap-1 rounded-z border border-line bg-surface/90 p-0.5 backdrop-blur">
        {SHAPES.map((sh) => <IconButton key={sh.id} icon={sh.icon} label={sh.label} active={settings.shape === sh.id} aria-pressed={settings.shape === sh.id} onClick={() => onShape(sh.id)} />)}
        <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
        <IconButton icon={Box} label="Vista 3D (Universo)" onClick={onUniverse} />
        <IconButton icon={running ? Pause : Play} label={running ? "Detener la simulación" : "Reanudar la simulación"} onClick={() => (running ? stopLayout() : settings.shape !== "organic" ? onShape("organic") : startLayout())} />
        <IconButton icon={RotateCcw} label="Reorganizar (borra posiciones no fijadas)" onClick={() => { if (settings.shape !== "organic") onShape("organic"); void resetLayout(); }} />
        <IconButton icon={Crosshair} label="Centrar vista" onClick={() => void sigma.current?.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1, angle: 0 }, { duration: 300 })} />
        <IconButton icon={full ? Minimize2 : Maximize2} label={full ? "Salir de pantalla completa" : "Pantalla completa"} onClick={toggleFull} />
        <span className="px-2 text-[11px] text-faint">{g ? `${g.order} nodos · ${g.size} enlaces` : "Cargando…"}</span>
      </div>
      {hover && gr?.hasNode(hover.node) && <Preview node={hover.node} label={(gr.getNodeAttribute(hover.node, "title") ?? gr.getNodeAttribute(hover.node, "label")) as string} type={gr.getNodeAttribute(hover.node, "type0") as string} degree={gr.degree(hover.node)} x={hover.x} y={hover.y} />}
      {sel && (
        <div className="absolute left-3 bottom-3 w-72 rounded-z border border-line bg-surface/95 p-3 text-xs shadow-lg backdrop-blur">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold truncate" title={(sel.a.title ?? sel.a.label) as string}>{(sel.a.title ?? sel.a.label) as string}</div>
              <div className="text-faint">{TYPE_LABEL[sel.a.type0 as keyof typeof TYPE_LABEL]} · {sel.neighbours.length} conexiones{sel.a.pinned ? " · fijado" : ""}</div>
            </div>
            <IconButton icon={X} label="Deseleccionar" className="h-6 w-6" onClick={() => { selectedRef.current = null; setSelected(null); sigma.current?.refresh(); }} />
          </div>
          {sel.id.startsWith("image:") && <VaultImage name={sel.id.slice(6)} className="mt-2 max-h-40 mx-auto" />}
          <div className="flex flex-wrap gap-1 mt-2">
            {!sel.id.startsWith("tag:") && !sel.id.startsWith("missing:") && !sel.id.startsWith("image:") && <Button size="sm" icon={ExternalLink} onClick={() => openRef(sel.id)}>Abrir</Button>}
            <Button size="sm" icon={Network} onClick={() => onCenter(sel.id)}>Grafo local</Button>
            <Button size="sm" icon={sel.a.pinned ? PinOff : Pin} onClick={() => togglePin(sel.id)}>{sel.a.pinned ? "Soltar" : "Fijar"}</Button>
            <Button size="sm" icon={Crosshair} onClick={() => focusNode(sel.id)}>Enfocar</Button>
          </div>
          {!!sel.neighbours.length && (
            <ul className="mt-2 max-h-40 overflow-auto">
              {sel.neighbours.slice(0, 50).map((n) => <li key={n}><button type="button" className="w-full truncate text-left py-0.5 text-muted hover:text-fg" onClick={() => { selectedRef.current = n; setSelected(n); focusNode(n); sigma.current?.refresh(); }}>{gr!.getNodeAttribute(n, "label") as string}</button></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Preview({ node, label, type, degree, x, y }: { node: string; label: string; type: string; degree: number; x: number; y: number }) {
  const snippet = useData(async () => {
    if (!node.startsWith("doc:")) return "";
    const [r] = await app.db.query<{ t: string }>("SELECT coalesce(ai_summary, substr(content, 1, 280)) AS t FROM documents WHERE id = ? AND privacy <> 'excluded'", [node.slice(4)]);
    return r?.t ?? "";
  }, [], [node]);
  return (
    <div className="absolute z-10 w-64 pointer-events-none rounded-z border border-line bg-surface p-2.5 text-xs shadow-xl" style={{ left: Math.min(x + 16, window.innerWidth - 300), top: y + 12 }}>
      <div className="font-semibold text-[13px] truncate">{label}</div>
      <div className="text-faint">{TYPE_LABEL[type as keyof typeof TYPE_LABEL] ?? REF_KIND_LABEL[node.split(":")[0]!]} · {degree} conexiones</div>
      {snippet.data && <p className="mt-1 text-muted line-clamp-5 whitespace-pre-wrap">{snippet.data}</p>}
      <div className="mt-1 text-[10px] text-faint">Doble clic para abrir · arrastra para fijar</div>
    </div>
  );
}

const FILTER_KEYS = ["search", "tags", "tasks", "events", "missing", "orphans", "suggested"] as const;
const SHAPE_ICON: Record<UniverseShape, LucideIcon> = { sphere: Globe, galaxy: Disc3, cube: Box, spiral: Tornado, rings: Target };

/** Collapsible section: the body animates its height (CSS grid 0fr to 1fr) and is inert while closed. */
function Sec({ id, title, badge, open, onToggle, children }: { id: string; title: string; badge?: number; open: boolean; onToggle: (id: string) => void; children: React.ReactNode }) {
  return (
    <section className="border-b border-line last:border-0">
      <button type="button" aria-expanded={open} aria-controls={`gp-${id}`} aria-label={badge ? `${title}, ${badge} activos` : undefined} onClick={() => onToggle(id)} className="z-press flex w-full items-center h-9 px-3 text-[12px] font-semibold hover:bg-surface-2">
        <ChevronRight size={14} aria-hidden className={cx("mr-1.5 text-faint transition-transform duration-[var(--z-medium)]", open && "rotate-90")} />
        <span className="flex-1 text-left">{title}</span>
        {!!badge && <span className="rounded-full bg-accent px-1.5 text-[10px] leading-4 text-accent-fg">{badge}</span>}
      </button>
      <div id={`gp-${id}`} className="z-acc" data-open={open} inert={!open}><div><div className="px-3 pb-3 pt-0.5 space-y-2 text-xs">{children}</div></div></div>
    </section>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 select-none py-0.5 text-muted hover:text-fg transition-colors">
      <span>{label}</span>
      <input type="checkbox" role="switch" className="z-switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block"><div className="flex justify-between text-muted"><span>{label}</span><span className="z-num text-faint">{value}</span></div>
      <input type="range" className="w-full accent-[var(--z-accent)]" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Panels({ settings: s, onChange, center, onExitLocal }: { settings: GraphSettings; onChange: (p: Partial<GraphSettings>) => void; center: string | null; onExitLocal: () => void }) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem("zinc.graph.panels") ?? "") as Record<string, boolean>; } catch { return { filters: true }; } });
  const [shown, setShown] = useState(true);
  const showBtn = useRef<HTMLButtonElement>(null), closeBtn = useRef<HTMLButtonElement>(null), firstShown = useRef(true);
  // Closing or opening the panel moves focus to the control that is now available, instead of dropping it on the page.
  useEffect(() => { if (firstShown.current) { firstShown.current = false; return; } (shown ? closeBtn : showBtn).current?.focus(); }, [shown]);
  const arrows = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const i = UNIVERSE_SHAPES.findIndex((x) => x.id === s.universeShape), next = UNIVERSE_SHAPES[(i + d + UNIVERSE_SHAPES.length) % UNIVERSE_SHAPES.length]!;
    onChange({ universeShape: next.id });
    e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[UNIVERSE_SHAPES.indexOf(next)]?.focus();
  };
  const toggle = (k: string) => { const n = { ...open, [k]: !open[k] }; setOpen(n); try { localStorage.setItem("zinc.graph.panels", JSON.stringify(n)); } catch { /* ignore */ } };
  const active = FILTER_KEYS.filter((k) => s[k] !== DEFAULT_GRAPH_SETTINGS[k]).length;
  const u = s.universe;
  const sl = (label: string, k: keyof GraphSettings, min: number, max: number, step: number) => <Slider label={label} value={s[k] as number} min={min} max={max} step={step} onChange={(v) => onChange({ [k]: v } as Partial<GraphSettings>)} />;
  const sw = (label: string, k: "tags" | "tasks" | "events" | "missing" | "orphans" | "suggested" | "labels") => <Switch label={label} checked={s[k]} onChange={(v) => onChange({ [k]: v })} />;
  return (<>
    <div className={cx("absolute right-3 top-3 transition-opacity duration-[var(--z-medium)]", shown && "pointer-events-none opacity-0")} inert={shown}>
      <IconButton ref={showBtn} icon={SlidersHorizontal} label="Mostrar ajustes del grafo" className="bg-surface border border-line" onClick={() => setShown(true)} />
    </div>
    <div className="z-panel absolute right-3 top-3 w-64 max-h-[calc(100%-24px)] overflow-auto overscroll-contain rounded-z border border-line bg-surface/95 shadow-lg backdrop-blur" data-open={shown} inert={!shown}>
      <div className="flex items-center h-9 px-3 border-b border-line text-[11px] text-faint">
        {center ? <span className="flex-1 truncate">Grafo local · profundidad {s.depth}</span> : <span className="flex-1">{u ? "Universo" : "Grafo global"}</span>}
        {center && <button type="button" className="text-accent hover:underline mr-2" onClick={onExitLocal}>Ver global</button>}
        <IconButton ref={closeBtn} icon={X} label="Ocultar ajustes" className="h-6 w-6" onClick={() => setShown(false)} />
      </div>
      <Sec id="filters" title="Filtros" badge={active} open={!!open.filters} onToggle={toggle}>
        <div className="relative">
          <Search size={13} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input className="pl-8 pr-7" value={s.search} onChange={(e) => onChange({ search: e.target.value })} placeholder="Buscar nodos…" aria-label="Buscar nodos" />
          {s.search && <IconButton icon={X} label="Borrar búsqueda" className="absolute right-1 top-1/2 h-5 w-5 -translate-y-1/2 z-fade" onClick={() => onChange({ search: "" })} />}
        </div>
        {sw("Etiquetas", "tags")}{sw("Tareas", "tasks")}{sw("Eventos", "events")}{sw("Notas sin crear", "missing")}{sw("Huérfanos", "orphans")}{sw("Relaciones sugeridas", "suggested")}
        {center && sl("Profundidad", "depth", 1, 4, 1)}
        {active > 0 && <Button size="sm" icon={RotateCcw} onClick={() => onChange(Object.fromEntries(FILTER_KEYS.map((k) => [k, DEFAULT_GRAPH_SETTINGS[k]])) as Partial<GraphSettings>)}>Quitar filtros</Button>}
      </Sec>
      {u && (
        <Sec id="shape" title="Forma" open={open.shape !== false} onToggle={toggle}>
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Forma del universo" onKeyDown={arrows}>
            {UNIVERSE_SHAPES.map((sh) => { const Icon = SHAPE_ICON[sh.id], on = s.universeShape === sh.id; return (
              <button key={sh.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => onChange({ universeShape: sh.id })}
                className={cx("z-shape flex flex-col items-center gap-1 rounded-z border px-1 py-2 text-[10px] leading-tight text-center", on ? "border-accent bg-surface-2 text-fg" : "border-line text-muted hover:text-fg hover:bg-surface-2")}>
                <svg viewBox="0 0 56 36" className="h-9 w-full rounded-md bg-bg" aria-hidden>{shapeDots(sh.id).map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={0.9} fill={UNIVERSE_PALETTE[d.c]} opacity={on ? 1 : 0.75} />)}</svg>
                <span className="flex items-center gap-1"><Icon size={11} strokeWidth={1.6} aria-hidden />{sh.label}</span>
              </button>); })}
          </div>
          <p className="text-[11px] text-faint">{s.universeShape === "spiral" || s.universeShape === "rings" ? "Ordena todas las notas por fecha de creación." : "Cada grupo toma esta forma."}</p>
          <Select value={s.universeBy} onChange={(e) => onChange({ universeBy: e.target.value as UniverseBy })} aria-label="Agrupar partículas por">
            <option value="folder">Agrupar por carpeta</option><option value="project">Agrupar por proyecto</option>
          </Select>
        </Sec>
      )}
      {!u && (
        <Sec id="groups" title="Grupos" open={!!open.groups} onToggle={toggle}>
          <Select value={s.colorBy} onChange={(e) => onChange({ colorBy: e.target.value as GraphSettings["colorBy"] })} aria-label="Colorear por">
            <option value="type">Color por tipo</option><option value="community">Color por comunidad (Louvain)</option><option value="groups">Color por grupos</option>
          </Select>
          {s.colorBy === "type" && <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">{(["note", "file", "idea", "link", "concept", "project", "tag", "task"] as const).map((t) => <span key={t} className="flex items-center gap-1.5 text-muted"><span className="h-2 w-2 rounded-full" style={{ background: TYPE_COLOR[t] }} />{TYPE_LABEL[t]}</span>)}</div>}
          {s.colorBy === "groups" && (<>
            {s.groups.map((g, i) => (
              <div key={i} className="flex items-center gap-1 z-fade">
                <input type="color" value={g.color} aria-label="Color del grupo" className="h-6 w-6 shrink-0 bg-transparent" onChange={(e) => onChange({ groups: s.groups.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })} />
                <Input value={g.query} placeholder="tag:x · path:carpeta · type:file" onChange={(e) => onChange({ groups: s.groups.map((x, j) => (j === i ? { ...x, query: e.target.value } : x)) })} />
                <IconButton icon={X} label="Quitar grupo" className="h-6 w-6 shrink-0" onClick={() => onChange({ groups: s.groups.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button size="sm" icon={Plus} onClick={() => onChange({ groups: [...s.groups, { query: "", color: ["#d4b65c", "#a68bd8", "#d886a8", "#7cc4a4"][s.groups.length % 4]! }] })}>Nuevo grupo</Button>
          </>)}
        </Sec>
      )}
      <Sec id="display" title="Visualización" open={!!open.display} onToggle={toggle}>
        {!u && sw("Mostrar etiquetas de texto", "labels")}
        {!u && sl("Umbral de texto", "textFade", 0, 20, 1)}
        {sl("Tamaño de nodos", "nodeSize", 0.3, 3, 0.1)}
        {!u && sl("Grosor de enlaces", "linkThickness", 0.2, 4, 0.1)}
      </Sec>
      {!u && (
        <Sec id="forces" title="Fuerzas" open={!!open.forces} onToggle={toggle}>
          {sl("Gravedad", "gravity", 0, 10, 0.1)}{sl("Repulsión", "repulsion", 1, 100, 1)}{sl("Fuerza de enlaces", "linkStrength", 0, 3, 0.1)}{sl("Amortiguación", "slowDown", 1, 20, 0.5)}
          <Button size="sm" onClick={() => onChange({ gravity: DEFAULT_GRAPH_SETTINGS.gravity, repulsion: DEFAULT_GRAPH_SETTINGS.repulsion, linkStrength: DEFAULT_GRAPH_SETTINGS.linkStrength, slowDown: DEFAULT_GRAPH_SETTINGS.slowDown })}>Restablecer fuerzas</Button>
        </Sec>
      )}
    </div>
  </>);
}
