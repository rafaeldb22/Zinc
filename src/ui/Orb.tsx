import { useEffect, useRef, useState } from "react";
import { ORB_LABEL, RING, type OrbState } from "../ai/steps";
import { ICON } from "./StepCards";

export const STAGE_H = 232, ORB_R = 44, RING_R = 84, CY = 104;
const N = 360, GOLD = Math.PI * (3 - Math.sqrt(5));
const PTS = Array.from({ length: N }, (_, i) => { const y = 1 - 2 * (i + 0.5) / N, r = Math.sqrt(1 - y * y), a = i * GOLD; return { x: Math.cos(a) * r, y, z: Math.sin(a) * r, a }; });
// Per state: spin speed, radial displacement, size pulse and floor wave height.
const TARGET: Record<OrbState, { spin: number; disp: number; pulse: number; floor: number }> = {
  idle: { spin: 0.25, disp: 0, pulse: 0.02, floor: 2 },
  listening: { spin: 0.35, disp: 0, pulse: 0.07, floor: 6 },
  thinking: { spin: 1.1, disp: 0.08, pulse: 0.02, floor: 3 },
  speaking: { spin: 0.4, disp: 0.1, pulse: 0.03, floor: 8 },
};

/** Dot sphere over a wave floor on a 2D canvas, with the assistant's tools in a circle around it. */
export function OrbStage({ state, lit, onTap, level, tapLabel = "Ir al cuadro de mensaje", hideLabel = false, scale = 1, bare = false }: { scale?: number; bare?: boolean; state: OrbState; lit: string | null; onTap: () => void; level?: { current: number }; tapLabel?: string; hideLabel?: boolean }) {
  const H = STAGE_H * scale, R0 = ORB_R * scale, RR = RING_R * scale, CY0 = CY * scale; // `scale` makes the stage bigger in the Voz view
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(state);
  live.current = state;
  const [size, setSize] = useState(0);
  const redrawRef = useRef<(() => void) | null>(null);
  // Reduced motion has no loop: redraw once per state change (static shape).
  useEffect(() => { redrawRef.current?.(); }, [state]);

  useEffect(() => {
    const cv = canvas.current!, ctx = cv.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, raf = 0, visible = true, t = 0, last = 0, colour = "#fff", colourAt = -1e4;
    const cur = { ...TARGET.idle };
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      w = cv.clientWidth; cv.width = w * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, 1 * dpr, 0, 0);
      setSize(w); draw(0);
    };
    const draw = (dt: number) => {
      const s = live.current, g = TARGET[s], k = Math.min(1, dt * 4);
      (Object.keys(g) as (keyof typeof g)[]).forEach((p) => { cur[p] += (g[p] - cur[p]) * (dt ? k : 1); });
      t += dt;
      // Re-read the theme colour about once a second so a theme switch shows up.
      if (performance.now() - colourAt > 1000) { colour = getComputedStyle(cv).getPropertyValue("--z-fg").trim() || "#fff"; colourAt = performance.now(); }
      ctx.clearRect(0, 0, w, H);
      ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = 1;
      // Floor: rows of sine waves that get closer together with distance.
      for (let row = 0; row < 7; row++) {
        const f = row / 6, y0 = CY0 + R0 + 14 + f * f * (H - CY0 - R0 - 24), half = w * (0.18 + f * 0.3);
        ctx.globalAlpha = 0.05 + f * 0.1; ctx.beginPath();
        for (let x = -half; x <= half; x += 6) { const y = y0 + Math.sin(x * 0.035 + t * 1.6 - row) * cur.floor * (0.4 + f); x === -half ? ctx.moveTo(w / 2 + x, y) : ctx.lineTo(w / 2 + x, y); }
        ctx.stroke();
      }
      const audio = s === "listening" ? (level ? 0.25 + level.current * 1.5 : 0.5 + 0.5 * Math.sin(t * 7) * Math.sin(t * 2.3)) : 1; // real microphone volume when there is one
      const sc = R0 * (1 + cur.pulse * (s === "listening" ? audio : Math.sin(t * 1.5)));
      const ry = t * cur.spin, cr = Math.cos(ry), sr = Math.sin(ry), tilt = 0.35, ct = Math.cos(tilt), st = Math.sin(tilt);
      for (const p of PTS) {
        const d = 1 + cur.disp * Math.sin(p.y * 7 - t * (s === "speaking" ? 9 : 5)) * (s === "speaking" ? 0.5 + 0.5 * Math.sin(t * 3) : 1);
        const x = (p.x * cr + p.z * sr) * d, z0 = (-p.x * sr + p.z * cr) * d, y = p.y * d * ct - z0 * st, z = p.y * d * st + z0 * ct;
        const q = 1 / (1 - z * 0.25), depth = (z + 1) / 2;
        ctx.globalAlpha = 0.15 + 0.75 * depth; ctx.beginPath(); ctx.arc(w / 2 + x * sc * q, CY0 + y * sc * q, (0.7 + 1.1 * depth) * Math.sqrt(scale), 0, 6.2832); ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    const frame = (ts: number) => {
      raf = 0;
      if (!visible || document.hidden) { last = 0; return; }
      draw(last ? Math.min(0.05, (ts - last) / 1000) : 0); last = ts;
      raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!reduced && !raf) raf = requestAnimationFrame(frame); };
    const ro = new ResizeObserver(resize); ro.observe(cv);
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; kick(); }); io.observe(cv);
    document.addEventListener("visibilitychange", kick);
    resize(); kick();
    redrawRef.current = reduced ? () => { colourAt = -1e4; draw(0); } : null;
    return () => { redrawRef.current = null; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", kick); };
  }, [scale]);

  return (
    <div className={"relative w-full flex-none overflow-hidden" + (bare ? "" : " border-b border-line")} style={{ height: H }}>
      <canvas ref={canvas} className="absolute inset-0 w-full h-full" aria-hidden />
      {size > 0 && RING.map((r, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / RING.length, Icon = ICON[r.icon], on = lit === r.id;
        return <span key={r.id} title={r.label} data-lit={on || undefined} className="z-ring-node" style={{ left: size / 2 + Math.cos(a) * RR - 14, top: CY0 + Math.sin(a) * RR - 14 }}><Icon size={13} aria-hidden /><span className="sr-only">{r.label}{on ? " (en uso)" : ""}</span></span>;
      })}
      <button type="button" data-orb onClick={onTap} aria-label={tapLabel} className="absolute rounded-full focus-visible:outline-2 focus-visible:outline-accent" style={{ left: size / 2 - R0, top: CY0 - R0, width: R0 * 2, height: R0 * 2 }} />
      {!hideLabel && <div role="status" aria-live="polite" className="absolute inset-x-0 bottom-2 text-center text-xs text-muted tracking-wide">{ORB_LABEL[state]}</div>}
    </div>
  );
}
