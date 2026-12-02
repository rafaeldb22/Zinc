// Pointer-based drag and drop. HTML5 DnD is unavailable in WebView2 while native file drop is enabled
// (Tauri dragDropEnabled), so draggable items use pointer events and drop zones are found by
// `data-drop` attributes under the cursor.
import type React from "react";

export interface DragPayload { type: string; id: string }

let ghost: HTMLDivElement | null = null;

/** Spread onto a draggable element: `<div {...draggable({type:"task", id}, label, onDrop)} />`. */
export function draggable(payload: DragPayload, label: string, onDrop: (zone: string, payload: DragPayload, e: PointerEvent) => void) {
  return {
    onPointerDown(e: React.PointerEvent) {
      if (e.button !== 0 || (e.target as HTMLElement).closest("button, input, textarea, select, a")) return;
      const sx = e.clientX, sy = e.clientY;
      let active = false;
      let over: HTMLElement | null = null;
      const move = (ev: PointerEvent) => {
        if (!active && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        if (!active) {
          active = true;
          ghost = document.createElement("div");
          ghost.textContent = label;
          ghost.className = "fixed z-[100] pointer-events-none rounded-z border border-accent bg-surface px-2 py-1 text-xs shadow-lg max-w-[240px] truncate";
          document.body.appendChild(ghost);
          document.body.style.userSelect = "none";
        }
        ghost!.style.left = `${ev.clientX + 10}px`;
        ghost!.style.top = `${ev.clientY + 6}px`;
        const zone = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-drop]") ?? null;
        if (zone !== over) { over?.removeAttribute("data-over"); zone?.setAttribute("data-over", ""); over = zone; }
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        ghost?.remove(); ghost = null;
        document.body.style.userSelect = "";
        over?.removeAttribute("data-over");
        if (active && over?.dataset.drop) onDrop(over.dataset.drop, payload, ev);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
  };
}
