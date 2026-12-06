import { UNIVERSE_PALETTE, type UniverseShape } from "./graphModel";

/** Dots (x, y in a 56 x 36 box, plus a palette index) that sketch a universe shape for its thumbnail. Deterministic: no randomness. */
const memo = new Map<string, { x: number; y: number; c: number }[]>(); // the picker redraws often: compute each shape once
export function shapeDots(shape: UniverseShape, n = 70): { x: number; y: number; c: number }[] {
  const hit = memo.get(`${shape}/${n}`); if (hit) return hit;
  const out: { x: number; y: number; c: number }[] = [];
  const cx = 28, cy = 18;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, g = i * 2.399963; // golden angle: an even scatter
    const c = i % UNIVERSE_PALETTE.length;
    if (shape === "sphere") { const r = 14 * Math.sqrt(t); out.push({ x: cx + r * Math.cos(g), y: cy + r * Math.sin(g), c }); }
    else if (shape === "galaxy") { const arm = i % 3, a = t * 7 + (arm * 2 * Math.PI) / 3, r = 6 + t * 22; out.push({ x: cx + r * Math.cos(a), y: cy + 0.38 * r * Math.sin(a), c }); }
    else if (shape === "cube") { const u = (Math.cos(g) + 1) / 2, v = (Math.sin(g * 1.3) + 1) / 2, f = i % 2 ? 6 : 0; out.push({ x: 14 + f + u * 22, y: 6 + (f ? 0 : 6) + v * 18, c }); }
    else if (shape === "spiral") { const a = t * 20, r = 5 + t * 12; out.push({ x: cx + r * Math.sin(a), y: 33 - t * 30 + 2 * Math.cos(a), c }); }
    else { const ring = i % 4, r = 4 + ring * 3.5, a = g * 3; out.push({ x: cx + r * 1.5 * Math.cos(a), y: cy + r * 0.62 * Math.sin(a), c }); }
  }
  memo.set(`${shape}/${n}`, out);
  return out;
}
