import { useEffect, useState, type RefObject } from "react";

interface Line { id: number; d: string; run: boolean }

/** Overlay that measures the real positions of the orb and the step cards (`[data-orb-link]`) and joins them with thin curves. */
export function OrbLinks({ root, watch }: { root: RefObject<HTMLElement | null>; watch: unknown }) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let raf = 0, frames = 0;
    const measure = () => {
      const box = el.getBoundingClientRect(), orb = el.querySelector("[data-orb]")?.getBoundingClientRect(), view = el.querySelector("[data-scroll]")?.getBoundingClientRect();
      if (!orb || !view) return setLines([]);
      const cx = orb.left + orb.width / 2 - box.left, cy = orb.top + orb.height / 2 - box.top, r = orb.width / 2;
      const next: Line[] = [];
      el.querySelectorAll<HTMLElement>("[data-orb-link]").forEach((c, id) => {
        const b = c.getBoundingClientRect(), y = b.top + 20;
        if (y < view.top || y > view.bottom) return; // card scrolled out of view
        const x1 = b.left - box.left, y1 = y - box.top, a = Math.atan2(y1 - cy, x1 - cx);
        next.push({ id, run: c.dataset.orbLink === "running", d: `M${x1},${y1} Q${x1},${(y1 + cy) / 2} ${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}` });
      });
      setLines((prev) => (prev.length === next.length && prev.every((l, i) => l.d === next[i]!.d && l.run === next[i]!.run) ? prev : next));
    };
    // Cards slide in, so keep measuring for a moment after any change.
    const burst = () => { frames = 60; if (!raf) raf = requestAnimationFrame(loop); };
    const loop = () => { measure(); raf = --frames > 0 ? requestAnimationFrame(loop) : 0; };
    burst();
    const ro = new ResizeObserver(burst); ro.observe(el);
    el.addEventListener("scroll", burst, true);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); el.removeEventListener("scroll", burst, true); };
  }, [root, watch]);
  if (!lines.length) return null;
  return <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden>{lines.map((l) => <path key={l.id} d={l.d} pathLength={1} className="z-link" data-run={l.run || undefined} />)}</svg>;
}
