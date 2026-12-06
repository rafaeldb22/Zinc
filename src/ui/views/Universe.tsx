// "Universo": the knowledge graph in 3D, one cloud of glowing particles per folder or project. Plain WebGL2
// (no 3D engine): a few thousand points and lines need two tiny shaders, not a scene graph.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Crosshair, Network, Pause, Play } from "lucide-react";
import type { GraphData } from "../../core/services/graph";
import { buildGraph, easeToward, hiddenLabels, inLabelView, MAX_LABEL_RADIUS, universeLayout, type GraphSettings, type LabelBox, type Vec3 } from "../graphModel";
import { Empty, IconButton } from "../kit";
import { openRef, useUi } from "../store";
import { token } from "../theme";

type Data = { d: GraphData; tagsByRef: Map<string, string[]>; projectNames: Map<string, string> };
interface Props { settings: GraphSettings; data: Data | null; center: string | null; onChange: (p: Partial<GraphSettings>) => void; onFail: () => void }

const FOV = Math.PI / 4, HALO = 3; // sprites are 3x the node radius so the glow fits inside them
const FONT = "12px Segoe UI Variable Text, Segoe UI, system-ui, sans-serif";

const POINT_VS = `#version 300 es
uniform mat4 u_m; uniform float u_px; uniform float u_t; uniform float u_tw; in vec3 a_pos; in vec4 a_col; in float a_size; out vec4 v_col;
void main() { gl_Position = u_m * vec4(a_pos, 1.0); gl_PointSize = clamp(a_size * u_px / gl_Position.w, 2.0, 128.0);
  v_col = a_col; v_col.a *= 1.0 - u_tw * (0.5 + 0.5 * sin(u_t * 1.6 + a_pos.x * 0.37 + a_pos.y * 0.51 + a_pos.z * 0.29)); }`;
const POINT_FS = `#version 300 es
precision mediump float; in vec4 v_col; out vec4 o;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
  float a = max(smoothstep(0.36, 0.28, d), pow(1.0 - d, 2.2) * 0.6); o = vec4(v_col.rgb, v_col.a * a); }`;
const LINE_VS = `#version 300 es
uniform mat4 u_m; in vec3 a_pos; in vec4 a_col; out vec4 v_col;
void main() { gl_Position = u_m * vec4(a_pos, 1.0); v_col = a_col; }`;
const LINE_FS = `#version 300 es
precision mediump float; in vec4 v_col; out vec4 o; void main() { o = v_col; }`;

/** Clip-space projection of a point with a column-major matrix: [css x, css y, w]. */
const project = (m: Float32Array, x: number, y: number, z: number, W: number, H: number): Vec3 => {
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  return [((m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w * 0.5 + 0.5) * W, (0.5 - (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w * 0.5) * H, w];
};
const rgb = (hex: string): Vec3 => { const n = parseInt(hex.replace("#", "").slice(0, 6), 16) || 0x888888; return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

/** Column-major perspective * lookAt, as WebGL expects. */
function viewProjection(eye: Vec3, target: Vec3, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(FOV / 2), nf = 1 / (near - far);
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
  let xx = zz, xz = -zx; const xl = Math.hypot(xx, xz) || 1; xx /= xl; xz /= xl; // x = up(0,1,0) × z
  const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx; // y = z × x
  const tx = -(xx * eye[0] + xz * eye[2]), ty = -(yx * eye[0] + yy * eye[1] + yz * eye[2]), tz = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  const p0 = f / aspect, p1 = f, p2 = (far + near) * nf, p3 = 2 * far * near * nf;
  return new Float32Array([
    p0 * xx, p1 * yx, p2 * zx, -zx,
    0, p1 * yy, p2 * zy, -zy,
    p0 * xz, p1 * yz, p2 * zz, -zz,
    p0 * tx, p1 * ty, p2 * tz + p3, -tz,
  ]);
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); gl.deleteShader(s); gl.deleteProgram(p); throw new Error(log ?? "shader"); }
    gl.attachShader(p, s); gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { const log = gl.getProgramInfoLog(p); gl.deleteProgram(p); throw new Error(log ?? "link"); }
  return p;
}

export default function Universe({ settings, data, center, onChange, onFail }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const [rotate, setRotate] = useState(!reduced);
  const [focus, setFocus] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const rotateRef = useRef(rotate);
  rotateRef.current = rotate;
  // Camera and focused group outlive a rebuild (data refresh, theme), so the user keeps their view.
  const view = useRef<{ cam: { yaw: number; pitch: number; target: Vec3; dist: number }; focusKey: string | null; shape: string } | null>(null);
  // Where every node was drawn when the last renderer was torn down: a new layout (shape, data) glides from there.
  const lastPos = useRef<Map<string, Vec3> | null>(null);
  const api = useRef<{ fly: (key: string | null, delay?: number) => void; recentre: () => void; setRotate: (on: boolean) => void } | null>(null);
  useEffect(() => { const f = (e: Event) => setTheme((e as CustomEvent<string>).detail); window.addEventListener("zinc-theme", f); return () => window.removeEventListener("zinc-theme", f); }, []);

  const g = useMemo(() => (data ? buildGraph({ data: data.d, settings, tagsByRef: data.tagsByRef, projectNames: data.projectNames, center }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, center, settings.search, settings.orphans, settings.depth, settings.nodeSize]);
  const layout = useMemo(() => (g ? universeLayout(g, settings.universeBy, data?.projectNames, settings.universeShape) : null), [g, settings.universeBy, settings.universeShape, data]);

  useEffect(() => {
    const ov = overlay.current;
    if (!g || !layout || !host.current || !ov) return;
    // A fresh canvas per renderer: a canvas whose context was released (or lost) cannot get a new one.
    const cv = document.createElement("canvas");
    cv.className = "absolute inset-0 h-full w-full touch-none outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--z-accent)]"; cv.style.cursor = "grab"; cv.tabIndex = 0; cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", `Universo 3D: ${g.order} notas en ${layout.groups.length} grupos. Arrastra o usa las flechas para girar, rueda o +/= y - para acercar o alejar, Escape para salir del foco de un grupo.`);
    host.current.appendChild(cv);
    const gl = cv.getContext("webgl2", { antialias: true, premultipliedAlpha: false });
    if (!gl) { cv.remove(); onFail(); return; }
    const ctx = ov.getContext("2d")!;
    const light = theme === "light";
    const keys = g.nodes(), n = keys.length, index = new Map(keys.map((k, i) => [k, i]));
    const groupOf = keys.map((k) => layout.group.get(k)!), colorOf = new Map(layout.groups.map((gr) => [gr.key, rgb(gr.color)]));
    const pos = new Float32Array(n * 3), size = new Float32Array(n), col = new Float32Array(n * 4);
    keys.forEach((k, i) => { pos.set(layout.pos.get(k)!, i * 3); size[i] = (g.getNodeAttribute(k, "size") as number) * HALO; });
    const edges: [number, number][] = [];
    g.forEachEdge((_e, _a, s, t) => edges.push([index.get(s)!, index.get(t)!]));
    const epos = new Float32Array(edges.length * 6), ecol = new Float32Array(edges.length * 8);
    edges.forEach(([s, t], i) => { epos.set(pos.subarray(s * 3, s * 3 + 3), i * 6); epos.set(pos.subarray(t * 3, t * 3 + 3), i * 6 + 3); });

    // Morph: start from the previous positions of the nodes that were already there, end at the new layout.
    const target = pos.slice(), origin = pos.slice();
    let morph: number | null = null;
    if (!reduced && lastPos.current) {
      let moved = false;
      keys.forEach((k, i) => { const p = lastPos.current!.get(k); if (p) { origin.set(p, i * 3); if (Math.hypot(p[0] - target[i * 3]!, p[1] - target[i * 3 + 1]!, p[2] - target[i * 3 + 2]!) > 0.5) moved = true; } });
      if (moved) { pos.set(origin); edges.forEach(([s, t], i) => { epos.set(pos.subarray(s * 3, s * 3 + 3), i * 6); epos.set(pos.subarray(t * 3, t * 3 + 3), i * 6 + 3); }); morph = performance.now(); }
    }

    let pp: WebGLProgram, lp: WebGLProgram;
    try { pp = program(gl, POINT_VS, POINT_FS); lp = program(gl, LINE_VS, LINE_FS); } catch (e) { console.error(e); cv.remove(); onFail(); return; }
    const buffers: WebGLBuffer[] = [];
    const attr = (prog: WebGLProgram, name: string, data: Float32Array, dim: number, dynamic = false) => {
      const b = gl.createBuffer()!; buffers.push(b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, dim, gl.FLOAT, false, 0, 0);
      return b;
    };
    const pvao = gl.createVertexArray()!; gl.bindVertexArray(pvao);
    const posBuf = attr(pp, "a_pos", pos, 3, true); attr(pp, "a_size", size, 1); const colBuf = attr(pp, "a_col", col, 4, true);
    const lvao = gl.createVertexArray()!; gl.bindVertexArray(lvao);
    const eposBuf = attr(lp, "a_pos", epos, 3, true); const ecolBuf = attr(lp, "a_col", ecol, 4, true);
    const extent = Math.max(50, ...layout.groups.map((gr) => Math.hypot(...gr.center) + gr.radius));
    // Decorative dust: faint points scattered around the clouds, so the space is not empty (not nodes, never picked).
    const DUST = 700, dpos = new Float32Array(DUST * 3), dsize = new Float32Array(DUST).fill(2.2), dcol = new Float32Array(DUST * 4);
    for (let i = 0; i < DUST; i++) { // deterministic: same sky every time
      const u = Math.sin(i * 12.9898) * 43758.5453, v = Math.sin(i * 78.233) * 12345.678, w = Math.sin(i * 39.346) * 9876.543;
      const a = (u - Math.floor(u)) * Math.PI * 2, z = (v - Math.floor(v)) * 2 - 1, r = extent * (0.9 + 1.4 * Math.cbrt(w - Math.floor(w))), rho = Math.sqrt(1 - z * z);
      dpos.set([Math.cos(a) * rho * r, z * r, Math.sin(a) * rho * r], i * 3);
      dcol.set([light ? 0.35 : 0.8, light ? 0.35 : 0.85, light ? 0.45 : 1, light ? 0.22 : 0.16], i * 4);
    }
    const dvao = gl.createVertexArray()!; gl.bindVertexArray(dvao);
    attr(pp, "a_pos", dpos, 3); attr(pp, "a_size", dsize, 1); attr(pp, "a_col", dcol, 4);
    gl.bindVertexArray(null);
    const pm = gl.getUniformLocation(pp, "u_m"), ppx = gl.getUniformLocation(pp, "u_px"), put = gl.getUniformLocation(pp, "u_t"), ptw = gl.getUniformLocation(pp, "u_tw"), lm = gl.getUniformLocation(lp, "u_m");
    const bg = rgb(token("graph-bg") || (light ? "#ffffff" : "#050507"));

    // Camera: orbit around `target`. Everything that changes the picture calls request(); nothing renders otherwise.
    const home = { target: [0, 0, 0] as Vec3, dist: (extent / Math.tan(FOV / 2)) * 1.15 };
    const saved = view.current;
    let focusKey = saved?.focusKey && layout.groups.some((gr) => gr.key === saved.focusKey) ? saved.focusKey : null;
    const cam = saved ? { ...saved.cam, target: [...saved.cam.target] as Vec3 } : { yaw: 0.6, pitch: 0.35, target: [...home.target] as Vec3, dist: home.dist };
    if (saved?.focusKey && !focusKey) { cam.target = [...home.target]; cam.dist = home.dist; } // its group is gone
    setFocus(focusKey);
    let clock = 0, hoverIdx = -1, rotating = rotateRef.current, dragging = false, visible = true, raf = 0, last = 0;
    let fly: { t0: number; from: { target: Vec3; dist: number }; to: { target: Vec3; dist: number } } | null = null;
    const screen = new Float32Array(n * 3); // css px x, y and radius of each node in the last frame (w <= 0: behind)
    let W = 1, H = 1, dpr = 1;

    // Colours ease towards their target (focus, hover), so a group lights up and the rest dims smoothly.
    const tcol = new Float32Array(col.length), tecol = new Float32Array(ecol.length);
    let fading = false;
    // Notes the assistant found (Voz view): white and full strength, the rest a little dimmer.
    let litIdx = new Set<number>();
    const syncLit = () => { const refs = new Set(useUi.getState().litRefs); litIdx = new Set(); if (refs.size) keys.forEach((k, i) => { if (refs.has(k)) litIdx.add(i); }); };
    syncLit();
    const paintColours = (instant = false) => {
      for (let i = 0; i < n; i++) {
        const c = litIdx.has(i) ? (light ? [0.1, 0.1, 0.1] : [1, 1, 1]) : colorOf.get(groupOf[i]!)!, on = !focusKey || groupOf[i] === focusKey;
        tcol.set([c[0]!, c[1]!, c[2]!, i === hoverIdx || litIdx.has(i) ? 1 : on ? (litIdx.size ? 0.4 : light ? 0.95 : 0.85) : 0.07], i * 4);
      }
      edges.forEach(([s, t], i) => {
        const c = colorOf.get(groupOf[s]!)!, inside = groupOf[s] === groupOf[t];
        const a = s === hoverIdx || t === hoverIdx ? 0.7 : focusKey ? (inside && groupOf[s] === focusKey ? 0.32 : 0) : inside ? 0.13 : 0.06;
        tecol.set([c[0], c[1], c[2], a, c[0], c[1], c[2], a], i * 8);
      });
      if (instant || reduced) { col.set(tcol); ecol.set(tecol); upload(); } else { fading = true; request(); }
    };
    const upload = () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, col);
      gl.bindBuffer(gl.ARRAY_BUFFER, ecolBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ecol);
    };
    const stepFade = (dt: number) => {
      const k = 1 - Math.exp(-dt / 110);
      const diff = Math.max(easeToward(col, tcol, k), easeToward(ecol, tecol, k));
      if (diff < 0.004) { col.set(tcol); ecol.set(tecol); fading = false; }
      upload();
    };

    const textW = new Map<string, number>();
    ctx.font = FONT;
    const measure = (t: string) => textW.get(t) ?? textW.set(t, ctx.measureText(t).width).get(t)!;
    const drawLabels = (m: Float32Array) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.font = FONT; ctx.textBaseline = "middle";
      const items: (LabelBox & { text: string; strong: boolean })[] = [];
      if (focusKey) {
        for (let i = 0; i < n; i++) if (groupOf[i] === focusKey && screen[i * 3 + 2]! > 0 && inLabelView(screen[i * 3]!, screen[i * 3 + 1]!, W, H)) {
          const text = String(g.getNodeAttribute(keys[i]!, "label"));
          items.push({ key: keys[i]!, x: screen[i * 3]!, y: screen[i * 3 + 1]!, size: screen[i * 3 + 2]! / HALO, width: measure(text), label: true, text, strong: i === hoverIdx });
        }
      } else {
        for (const gr of layout.groups) { // one name per cloud, at its centre
          const [x, y, w] = project(m, ...gr.center, W, H);
          if (w <= 0 || !inLabelView(x, y, W, H)) continue;
          const text = `${gr.key} · ${gr.count}`;
          items.push({ key: `group:${gr.key}`, x: x - measure(text) / 2 - 4, y, size: 0, width: measure(text), label: true, text, strong: false });
        }
      }
      if (hoverIdx >= 0 && screen[hoverIdx * 3 + 2]! > 0 && inLabelView(screen[hoverIdx * 3]!, screen[hoverIdx * 3 + 1]!, W, H) && !items.some((it) => it.key === keys[hoverIdx])) {
        const text = String(g.getNodeAttribute(keys[hoverIdx]!, "title") ?? g.getNodeAttribute(keys[hoverIdx]!, "label"));
        items.unshift({ key: keys[hoverIdx]!, x: screen[hoverIdx * 3]!, y: screen[hoverIdx * 3 + 1]!, size: screen[hoverIdx * 3 + 2]! / HALO, width: measure(text), label: true, text, strong: true });
      }
      items.sort((a, b) => Number(b.strong) - Number(a.strong) || b.size - a.size);
      const hidden = hiddenLabels(items);
      const fg = token("fg"), muted = token("muted");
      ctx.shadowColor = token("graph-bg"); ctx.shadowBlur = 4; // keeps names readable over bright clouds
      for (const it of items) {
        if (hidden.has(it.key) && !it.strong) continue;
        ctx.fillStyle = it.strong ? fg : muted;
        ctx.fillText(it.text, it.x + it.size + 3, it.y);
      }
    };

    const draw = () => {
      const eye: Vec3 = [cam.target[0] + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw), cam.target[1] + cam.dist * Math.sin(cam.pitch), cam.target[2] + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)];
      const m = viewProjection(eye, cam.target, W / H, cam.dist * 0.01, cam.dist + extent * 4);
      const px = (H * dpr) / (2 * Math.tan(FOV / 2));
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, light ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE); // additive glow on dark
      gl.useProgram(lp); gl.uniformMatrix4fv(lm, false, m); gl.bindVertexArray(lvao); gl.drawArrays(gl.LINES, 0, edges.length * 2);
      gl.useProgram(pp); gl.uniformMatrix4fv(pm, false, m); gl.uniform1f(ppx, px);
      gl.uniform1f(put, clock / 1000); gl.uniform1f(ptw, reduced ? 0 : 0.22); // slow shimmer; frozen with the rotation
      gl.bindVertexArray(dvao); gl.drawArrays(gl.POINTS, 0, DUST);
      gl.uniform1f(ptw, reduced ? 0 : 0.12);
      gl.bindVertexArray(pvao); gl.drawArrays(gl.POINTS, 0, n);
      for (let i = 0; i < n; i++) {
        const [x, y, w] = project(m, pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!, W, H);
        screen[i * 3] = x; screen[i * 3 + 1] = y;
        screen[i * 3 + 2] = w > 0 ? Math.min(MAX_LABEL_RADIUS * HALO, Math.max(1, (size[i]! * px) / w / dpr / 2)) : 0;
      }
      drawLabels(m);
    };
    const loop = (t: number) => {
      raf = 0;
      if (!visible) return;
      const dt = last ? Math.min(64, t - last) : 16; last = t;
      if (rotating && !dragging) { cam.yaw += 0.00012 * dt; clock += dt; }
      if (fading) stepFade(dt);
      if (morph !== null) {
        const p = Math.min(1, (t - morph) / 900), e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2; // ease in-out cubic
        for (let j = 0; j < pos.length; j++) pos[j] = origin[j]! + (target[j]! - origin[j]!) * e;
        edges.forEach(([s, t2], i) => { epos.set(pos.subarray(s * 3, s * 3 + 3), i * 6); epos.set(pos.subarray(t2 * 3, t2 * 3 + 3), i * 6 + 3); });
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
        gl.bindBuffer(gl.ARRAY_BUFFER, eposBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, epos);
        if (p >= 1) morph = null;
      }
      if (fly) {
        const p = Math.min(1, Math.max(0, (t - fly.t0) / 700)), e = 1 - (1 - p) ** 3, f = fly.from, to = fly.to;
        cam.target = [0, 1, 2].map((j) => f.target[j]! + (to.target[j]! - f.target[j]!) * e) as Vec3; cam.dist = f.dist + (to.dist - f.dist) * e;
        if (p >= 1) fly = null;
      }
      draw();
      if (rotating || fly || fading || morph !== null) raf = requestAnimationFrame(loop); else last = 0;
    };
    const request = () => { if (!raf && visible) raf = requestAnimationFrame(loop); };

    const flyTo = (to: { target: Vec3; dist: number }, delay = 0) => {
      if (reduced) { cam.target = [...to.target]; cam.dist = to.dist; fly = null; } else fly = { t0: performance.now() + delay, from: { target: [...cam.target], dist: cam.dist }, to };
      request();
    };
    api.current = {
      fly: (key, delay = 0) => {
        focusKey = key; paintColours(); setFocus(key);
        const gr = layout.groups.find((x) => x.key === key);
        flyTo(gr ? { target: gr.center, dist: Math.max(gr.radius, 40) / Math.tan(FOV / 2) * 1.3 } : home, delay);
      },
      recentre: () => api.current?.fly(null),
      setRotate: (on) => { rotating = on; request(); },
    };

    const pick = (x: number, y: number) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < n; i++) {
        const r = screen[i * 3 + 2]!;
        if (r <= 0 || (focusKey && groupOf[i] !== focusKey)) continue;
        const d = Math.hypot(screen[i * 3]! - x, screen[i * 3 + 1]! - y);
        if (d < Math.max(6, r / HALO + 3) && d < bd) { bd = d; best = i; }
      }
      return best;
    };
    let down: { x: number; y: number; moved: boolean } | null = null;
    const local = (e: PointerEvent | MouseEvent) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, moved: false }; dragging = true; cv.setPointerCapture(e.pointerId); };
    const onMove = (e: PointerEvent) => {
      if (down) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
        cam.yaw -= e.movementX * 0.005; cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch + e.movementY * 0.005));
        request(); return;
      }
      const p = local(e), i = pick(p.x, p.y);
      if (i !== hoverIdx) { hoverIdx = i; paintColours(); setHover(i >= 0 ? keys[i]! : null); cv.style.cursor = i >= 0 ? "pointer" : "grab"; request(); }
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      if (down && !down.moved) { const p = local(e), i = pick(p.x, p.y); if (i >= 0) api.current?.fly(groupOf[i]!); }
      down = null;
    };
    const onCancel = () => { dragging = false; down = null; };
    const onDbl = (e: MouseEvent) => { const p = local(e), i = pick(p.x, p.y); if (i >= 0 && !/^(tag|missing|image):/.test(keys[i]!)) openRef(keys[i]!); };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); cam.dist = Math.max(20, Math.min(home.dist * 3, cam.dist * Math.exp(Math.max(-0.4, Math.min(0.4, e.deltaY * 0.0015))))); request(); };
    const onKey = (e: KeyboardEvent) => {
      const step = { ArrowLeft: [0.1, 0], ArrowRight: [-0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
      if (step) { e.preventDefault(); cam.yaw += step[0]!; cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch + step[1]!)); request(); }
      else if (e.key === "+" || e.key === "=" || e.key === "-") { cam.dist *= e.key === "-" ? 1.15 : 0.85; request(); }
      else if (e.key === "Escape" && focusKey) api.current?.fly(null);
    };
    const onLost = (e: Event) => { e.preventDefault(); onFail(); };
    cv.addEventListener("pointerdown", onDown); cv.addEventListener("pointermove", onMove); cv.addEventListener("pointerup", onUp);
    cv.addEventListener("pointercancel", onCancel); cv.addEventListener("lostpointercapture", onCancel);
    cv.addEventListener("dblclick", onDbl); cv.addEventListener("wheel", onWheel, { passive: false }); cv.addEventListener("keydown", onKey);
    cv.addEventListener("webglcontextlost", onLost);

    // Render only while the view is on screen and the window is visible.
    const setVisible = (v: boolean) => { visible = v; if (v) request(); else { cancelAnimationFrame(raf); raf = 0; last = 0; } };
    let inView = true;
    const io = new IntersectionObserver(([en]) => { inView = !!en?.isIntersecting; setVisible(inView && !document.hidden); });
    io.observe(cv);
    const onVis = () => setVisible(inView && !document.hidden);
    document.addEventListener("visibilitychange", onVis);
    const ro = new ResizeObserver(() => {
      dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth || 1; H = cv.clientHeight || 1;
      for (const c of [cv, ov]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      request();
    });
    ro.observe(cv);
    paintColours(true);
    const offLit = useUi.subscribe((s, p) => { if (s.litRefs !== p.litRefs) { syncLit(); paintColours(); } });
    if (saved && saved.shape !== settings.universeShape) api.current?.fly(focusKey, morph !== null ? 450 : 0); // a new arrangement: frame it once the morph is half way, not on top of it
    request();

    return () => {
      offLit(); cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener("visibilitychange", onVis);
      cv.removeEventListener("pointerdown", onDown); cv.removeEventListener("pointermove", onMove); cv.removeEventListener("pointerup", onUp);
      cv.removeEventListener("pointercancel", onCancel); cv.removeEventListener("lostpointercapture", onCancel);
      cv.removeEventListener("dblclick", onDbl); cv.removeEventListener("wheel", onWheel); cv.removeEventListener("keydown", onKey); cv.removeEventListener("webglcontextlost", onLost);
      api.current = null;
      view.current = { cam: { ...cam, target: [...cam.target] }, focusKey, shape: settings.universeShape };
      lastPos.current = new Map(keys.map((k, i) => [k, [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!] as Vec3]));
      for (const b of buffers) gl.deleteBuffer(b);
      gl.deleteVertexArray(pvao); gl.deleteVertexArray(lvao); gl.deleteVertexArray(dvao); gl.deleteProgram(pp); gl.deleteProgram(lp);
      gl.getExtension("WEBGL_lose_context")?.loseContext(); // free the GPU context now, not at GC time
      cv.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, layout, theme]);

  useEffect(() => api.current?.setRotate(rotate), [rotate]);
  const focused = focus ? layout?.groups.find((x) => x.key === focus) : null;

  return (
    <div className="z-graph relative flex-1 min-w-0 min-h-0">
      <div ref={host} className="absolute inset-0" />
      {g && g.order === 0 && <div className="absolute inset-0 grid place-items-center"><Empty icon={Network} title={settings.search ? "Ningún nodo coincide con la búsqueda" : "El universo está vacío"}>Crea notas con [[enlaces]] o revisa los filtros.</Empty></div>}
      <canvas ref={overlay} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />
      <div className="absolute left-3 top-3 flex items-center gap-1 rounded-z border border-line bg-surface/90 p-0.5 backdrop-blur">
        <IconButton icon={Network} label="Vista 2D" onClick={() => onChange({ universe: false })} />
        <IconButton icon={rotate ? Pause : Play} label={rotate ? "Detener el giro" : "Girar"} aria-pressed={rotate} onClick={() => setRotate((r) => !r)} />
        <IconButton icon={Crosshair} label="Ver todo el universo" onClick={() => api.current?.recentre()} />
        <span className="px-2 text-[11px] text-faint font-mono whitespace-nowrap">{g ? `${g.order} notas · ${g.size} enlaces` : "Cargando…"}</span>
      </div>
      {focused && (
        <button type="button" onClick={() => api.current?.fly(null)} className="absolute left-1/2 top-3 -translate-x-1/2 flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-3 h-8 text-xs text-muted hover:text-fg backdrop-blur">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Todo el universo <span className="text-faint">·</span>
          <span className="h-2 w-2 rounded-full" style={{ background: focused.color }} /> <span className="text-fg">{focused.key}</span> <span className="font-mono text-faint">{focused.count} notas</span>
        </button>
      )}
      {layout && layout.groups.length > 1 && (
        <nav aria-label="Grupos del universo" className="absolute left-3 bottom-3 max-h-[45%] w-56 overflow-auto rounded-z border border-line bg-surface/90 p-1 text-xs backdrop-blur">
          {layout.groups.map((gr) => (
            <button key={gr.key} type="button" aria-pressed={focus === gr.key} onClick={() => api.current?.fly(focus === gr.key ? null : gr.key)}
              className={`flex w-full items-center gap-2 rounded-full px-2 h-7 text-left ${focus === gr.key ? "bg-accent text-accent-fg" : "text-muted hover:text-fg hover:bg-surface-2"}`}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: gr.color, boxShadow: `0 0 6px ${gr.color}` }} />
              <span className="flex-1 truncate">{gr.key}</span><span className="font-mono opacity-70">{gr.count}</span>
            </button>
          ))}
        </nav>
      )}
      {hover && <span className="sr-only" aria-live="polite">{String(g?.hasNode(hover) ? g.getNodeAttribute(hover, "title") ?? g.getNodeAttribute(hover, "label") : "")}</span>}
    </div>
  );
}
