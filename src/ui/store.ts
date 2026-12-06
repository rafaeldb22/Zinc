// UI state: navigation (with back/forward history), open document tabs, layout and transient toasts.
import { create } from "zustand";

export type View =
  | "terminal" | "voice" | "home" | "inbox" | "brain" | "graph" | "library" | "notes" | "calendar" | "tasks" | "projects"
  | "goals" | "github" | "assistant" | "automations" | "integrations" | "stats" | "settings";
export interface Route { view: View; id?: string; arg?: string }

export interface Toast { id: number; text: string; level: "info" | "error" | "success" }

interface UiState {
  route: Route;
  back: Route[];
  forward: Route[];
  tabs: string[];            // open document ids
  sidebarCollapsed: boolean;
  rightPanel: boolean;
  paletteOpen: boolean;
  quickCapture: boolean;
  toasts: Toast[];
  go(r: Route): void;
  goBack(): void;
  goForward(): void;
  openTab(id: string): void;
  closeTab(id: string): void;
  toggleSidebar(): void;
  toggleRight(): void;
  /** What the microphone is doing for «Llamar» / «Ok Jarvis» (published by the Voz view) and whether it may continue in other views. */
  listening: "off" | "call" | "wake";
  keepListening: boolean;
  /** Increments when something outside the Voz view (title bar, tray) asks to turn the microphone off. */
  listenOff: number;
  /** Notes the assistant is talking about (refs): the universe lights them up. */
  litRefs: string[];
  setLitRefs(r: string[]): void;
  setListening(l: "off" | "call" | "wake", keep: boolean): void;
  requestListenOff(): void;
  setPalette(open: boolean): void;
  setQuickCapture(open: boolean): void;
  toast(text: string, level?: Toast["level"]): void;
  dismiss(id: number): void;
}

const same = (a: Route, b: Route) => a.view === b.view && a.id === b.id && a.arg === b.arg;
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
let toastSeq = 0;

export const useUi = create<UiState>((set, get) => ({
  route: { view: "terminal" },
  back: [],
  forward: [],
  tabs: load<string[]>("zinc.tabs", []),
  sidebarCollapsed: load("zinc.sidebarCollapsed", false),
  rightPanel: load("zinc.rightPanel", true),
  paletteOpen: false,
  quickCapture: false,
  toasts: [],
  go(r) {
    const cur = get().route;
    if (same(cur, r)) return;
    set({ route: r, back: [...get().back.slice(-50), cur], forward: [] });
    if (r.view === "notes" && r.id) get().openTab(r.id);
  },
  goBack() {
    const { back, route, forward } = get();
    const prev = back.at(-1);
    if (prev) set({ route: prev, back: back.slice(0, -1), forward: [route, ...forward] });
  },
  goForward() {
    const { back, route, forward } = get();
    const next = forward[0];
    if (next) set({ route: next, back: [...back, route], forward: forward.slice(1) });
  },
  openTab(id) {
    const tabs = get().tabs.includes(id) ? get().tabs : [...get().tabs, id].slice(-12);
    set({ tabs }); save("zinc.tabs", tabs);
  },
  closeTab(id) {
    const tabs = get().tabs.filter((t) => t !== id);
    set({ tabs }); save("zinc.tabs", tabs);
    const r = get().route;
    if (r.view === "notes" && r.id === id) set({ route: { view: "notes", id: tabs.at(-1) } });
  },
  toggleSidebar() { const v = !get().sidebarCollapsed; set({ sidebarCollapsed: v }); save("zinc.sidebarCollapsed", v); },
  listening: "off", keepListening: false, listenOff: 0, litRefs: [],
  setLitRefs(litRefs) { set({ litRefs }); },
  setListening(listening, keepListening) { if (get().listening !== listening || get().keepListening !== keepListening) set({ listening, keepListening }); },
  requestListenOff() { set((s) => ({ listenOff: s.listenOff + 1 })); },
  toggleRight() { const v = !get().rightPanel; set({ rightPanel: v }); save("zinc.rightPanel", v); },
  setPalette(open) { set({ paletteOpen: open }); },
  setQuickCapture(open) { set({ quickCapture: open }); },
  toast(text, level = "info") {
    const id = ++toastSeq;
    set({ toasts: [...get().toasts.slice(-4), { id, text, level }] });
    setTimeout(() => get().dismiss(id), level === "error" ? 7000 : 3500);
  },
  dismiss(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },
}));

/** Navigates to any entity reference ("doc:…", "task:…", …). */
export function openRef(r: string) {
  const i = r.indexOf(":");
  const type = r.slice(0, i), id = r.slice(i + 1);
  const go = useUi.getState().go;
  switch (type) {
    case "doc": return go({ view: "notes", id });
    case "task": return go({ view: "tasks", id });
    case "project": return go({ view: "projects", id });
    case "goal": return go({ view: "goals", id });
    case "event": return go({ view: "calendar" });
    case "entity": case "tag": case "missing": case "image": return go({ view: "graph", id: r });
    case "automation": return go({ view: "automations", id });
    case "integration": return go({ view: "integrations", id });
  }
}

/** Reports an error to the user without swallowing it silently. */
export function reportError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(e);
  useUi.getState().toast(msg, "error");
}
