import { useCallback, useEffect, useRef, useState } from "react";
import { bus, type Topic } from "../core/bus";
import { reportError } from "./store";

/**
 * Loads data and reloads it whenever one of `topics` changes on the bus. Debounced so a burst of
 * writes (imports, syncs) triggers one refresh.
 */
export function useData<T>(load: () => Promise<T>, topics: Topic[], deps: unknown[] = [], delay = 120): { data: T | undefined; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const reload = useCallback(() => {
    const n = ++seq.current;
    setLoading(true);
    loadRef.current().then((d) => { if (n === seq.current) setData(d); }, reportError).finally(() => { if (n === seq.current) setLoading(false); });
  }, []);
  useEffect(() => {
    reload();
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = bus.on((topic) => {
      if (!topics.includes(topic)) return;
      clearTimeout(t);
      t = setTimeout(reload, delay);
    });
    return () => { off(); clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, loading, reload };
}

/** Runs an async action, reporting errors as toasts. Returns [run, busy]. */
export function useAction<A extends unknown[]>(fn: (...a: A) => Promise<unknown>): [(...a: A) => Promise<void>, boolean] {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (...a: A) => {
    setBusy(true);
    try { await fn(...a); } catch (e) { reportError(e); } finally { setBusy(false); }
  }, [fn]);
  return [run, busy];
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Global keyboard shortcut (Ctrl/Cmd + key). */
export function useHotkey(combo: string, handler: (e: KeyboardEvent) => void) {
  const h = useRef(handler);
  h.current = handler;
  useEffect(() => {
    const parts = combo.toLowerCase().split("+");
    const key = parts.at(-1)!;
    const onKey = (e: KeyboardEvent) => {
      // Inside the terminal every key belongs to the shell / Claude Code, except the palette.
      if ((e.target as Element | null)?.closest?.(".xterm") && combo !== "ctrl+k") return;
      if (parts.includes("ctrl") !== (e.ctrlKey || e.metaKey)) return;
      if (parts.includes("shift") !== e.shiftKey) return;
      if (parts.includes("alt") !== e.altKey) return;
      if (e.key.toLowerCase() !== key) return;
      e.preventDefault();
      h.current(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [combo]);
}
