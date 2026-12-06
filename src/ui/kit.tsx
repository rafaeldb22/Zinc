// Reusable UI primitives. Flat, dense, token-driven; no component hardcodes colours.
import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { openUrl } from "@tauri-apps/plugin-opener";
import { X, type LucideIcon } from "lucide-react";
import { createRoot } from "react-dom/client";
import { useUi } from "./store";
import { app } from "../app";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "ghost" | "danger"; size?: "sm" | "md"; icon?: LucideIcon };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "default", size = "md", icon: Icon, className, children, type = "button", ...p }, ref) {
  return (
    <button ref={ref} type={type} {...p}
      className={cx("z-press inline-flex items-center gap-1.5 rounded-full border select-none whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none",
        size === "sm" ? "h-6 px-2.5 text-xs" : "h-7 px-3 text-[13px]",
        variant === "primary" && "bg-accent text-accent-fg border-transparent hover:brightness-90",
        variant === "default" && "bg-surface border-line-control hover:bg-surface-2",
        variant === "ghost" && "border-transparent bg-transparent hover:bg-surface-2 text-muted hover:text-fg",
        variant === "danger" && "bg-transparent border-line-control text-danger hover:bg-surface-2",
        className)}>
      {Icon && <Icon size={size === "sm" ? 13 : 14} strokeWidth={1.75} aria-hidden />}
      {children}
    </button>
  );
});

export function IconButton({ icon: Icon, label, active, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; active?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button type="button" aria-label={label} title={label} {...p}
      className={cx("z-press inline-flex h-7 w-7 items-center justify-center rounded-full text-muted hover:text-fg hover:bg-surface-2 disabled:opacity-40", active && "text-fg bg-surface-2", className)}>
      <Icon size={15} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

const field = "w-full rounded-z border border-line-control bg-surface px-2 h-7 text-[13px] placeholder:text-faint focus:border-accent focus:outline-none";
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={cx(field, className)} />;
});
export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ className, ...p }, ref) {
  return <textarea ref={ref} {...p} className={cx(field, "h-auto py-1.5 leading-relaxed resize-y", className)} />;
});
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cx(field, "pr-6", className)}>{children}</select>;
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx("flex flex-col gap-1", className)}>
      <span className="text-xs text-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx("flex items-center gap-2 select-none", disabled && "opacity-50")}>
      <input type="checkbox" className="accent-[var(--z-accent)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Badge({ children, tone = "neutral", title }: { children: ReactNode; tone?: "neutral" | "accent" | "warn" | "danger" | "ok"; title?: string }) {
  return (
    <span title={title} className={cx("inline-flex items-center gap-1 rounded-[3px] border px-1.5 text-[11px] leading-[18px] whitespace-nowrap",
      tone === "neutral" && "border-line text-muted", tone === "accent" && "border-accent/40 text-accent",
      tone === "warn" && "border-warn/40 text-warn", tone === "danger" && "border-danger/40 text-danger", tone === "ok" && "border-ok/40 text-ok")}>
      {children}
    </span>
  );
}

export function Empty({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 px-6 text-center text-muted">
      {Icon && <Icon size={22} strokeWidth={1.5} className="text-faint" aria-hidden />}
      <div className="text-fg text-[13px]">{title}</div>
      {children && <div className="text-xs max-w-sm leading-relaxed">{children}</div>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function Header({ title, children, sub }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 h-11 px-4 border-b border-line shrink-0">
      <div className="min-w-0">
        <h1 className="text-[14px] font-semibold truncate">{title}</h1>
        {sub && <div className="text-[11px] text-muted truncate -mt-0.5">{sub}</div>}
      </div>
      <div className="ml-auto flex items-center gap-1.5">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: LucideIcon }[] }) {
  return (
    <div role="tablist" className="inline-flex rounded-full border border-line-control bg-surface p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={cx("inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-xs whitespace-nowrap", value === o.value ? "bg-fg text-bg" : "text-muted hover:text-fg")}>
          {o.icon && <o.icon size={13} strokeWidth={1.75} aria-hidden />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={cx("m-auto rounded-z border border-line bg-surface text-fg p-0 backdrop:bg-black/50 shadow-xl", wide ? "w-[760px]" : "w-[480px]", "max-w-[94vw] max-h-[88vh]")}>
      {open && (
        <div className="z-pop flex flex-col max-h-[88vh]">
          <div className="flex items-center h-10 px-4 border-b border-line">
            <h2 className="text-[13px] font-semibold">{title}</h2>
            <IconButton icon={X} label="Cerrar" className="ml-auto" onClick={onClose} />
          </div>
          <div className="p-4 overflow-auto">{children}</div>
          {footer && <div className="flex justify-end gap-2 px-4 py-3 border-t border-line">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

/** Promise-based confirmation for destructive actions. */
export function confirmDialog(message: string, { confirmText = "Confirmar", danger = true, detail }: { confirmText?: string; danger?: boolean; detail?: string } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (v: boolean) => { resolve(v); root.unmount(); host.remove(); };
    function C() {
      return (
        <Modal open title="Confirmar" onClose={() => done(false)} footer={<>
          <Button onClick={() => done(false)}>Cancelar</Button>
          <Button variant={danger ? "danger" : "primary"} autoFocus onClick={() => done(true)}>{confirmText}</Button>
        </>}>
          <p className="text-[13px]">{message}</p>
          {detail && <p className="text-xs text-muted mt-2 whitespace-pre-wrap">{detail}</p>}
        </Modal>
      );
    }
    root.render(<C />);
  });
}

/** Horizontal split with a draggable divider; the width persists per `id`. */
export function Split({ id, left, right, initial = 280, min = 180, max = 640, side = "left" }: { id: string; left: ReactNode; right: ReactNode; initial?: number; min?: number; max?: number; side?: "left" | "right" }) {
  const [w, setW] = useState(() => { try { return Number(localStorage.getItem(`zinc.split.${id}`)) || initial; } catch { return initial; } });
  const drag = (e: React.PointerEvent) => {
    const startX = e.clientX, startW = w;
    const move = (ev: PointerEvent) => setW(Math.max(min, Math.min(max, startW + (side === "left" ? 1 : -1) * (ev.clientX - startX))));
    const up = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      setW((cur) => { try { localStorage.setItem(`zinc.split.${id}`, String(cur)); } catch { /* ignore */ } return cur; });
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const handle = (
    <div role="separator" aria-orientation="vertical" tabIndex={0} onPointerDown={drag}
      onKeyDown={(e) => { if (e.key === "ArrowLeft") setW((x) => Math.max(min, x - 16)); if (e.key === "ArrowRight") setW((x) => Math.min(max, x + 16)); }}
      className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-accent/40 border-l border-line" />
  );
  return side === "left" ? (
    <div className="flex h-full min-h-0">
      <div style={{ width: w }} className="shrink-0 min-h-0 h-full overflow-hidden">{left}</div>
      {handle}
      <div className="flex-1 min-w-0 min-h-0 h-full">{right}</div>
    </div>
  ) : (
    <div className="flex h-full min-h-0">
      <div className="flex-1 min-w-0 min-h-0 h-full">{left}</div>
      {handle}
      <div style={{ width: w }} className="shrink-0 min-h-0 h-full overflow-hidden">{right}</div>
    </div>
  );
}

// ---------- Markdown ----------
const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const assetCache = new Map<string, Promise<string>>();
const MIME: Record<string, string> = { jpg: "jpeg", svg: "svg+xml" };

/** An image from the vault's `Adjuntos/` folder, shown inline (base64 data URL; SVG in <img> never runs scripts). */
export function VaultImage({ name, className }: { name: string; className?: string }) {
  const [src, setSrc] = useState<string | null | undefined>();
  useEffect(() => {
    let live = true;
    const ext = name.split(".").pop()!.toLowerCase();
    if (!assetCache.has(name)) assetCache.set(name, app.platform.assetRead(name).then((b) => `data:image/${MIME[ext] ?? ext};base64,${b}`));
    assetCache.get(name)!.then((s) => live && setSrc(s), () => { assetCache.delete(name); if (live) setSrc(null); });
    return () => { live = false; };
  }, [name]);
  if (src === null) return <span className="text-muted">[no se encuentra la imagen «{name}» en Adjuntos]</span>;
  return src ? <img src={src} alt={name} className={cx("max-w-full rounded-z", className)} /> : <span className="text-faint">Cargando imagen…</span>;
}

const wikiToLinks = (md: string) => md.replace(/!\[\[([^\]\n|#]+)(?:\|[^\]\n]*)?\]\]/g, (m, t: string) =>
  IMAGE_RE.test(t.trim()) ? `![${t.trim().replace(/[[\]]/g, "")}](zinc:img/${encodeURIComponent(t.trim()).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})` : m.slice(1)).replace(/\[\[([^\]\n|#]+)(?:#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g, (_m, t: string, alias?: string) =>
  `[${(alias ?? t).replace(/[[\]]/g, "")}](zinc:wiki/${encodeURIComponent(t.trim())})`);

/**
 * Safe Markdown: raw HTML is never rendered (react-markdown escapes it), URLs are limited to
 * http(s)/mailto/zinc, external links open in the system browser, `[[wiki]]` links navigate in-app.
 */
export function Markdown({ text, onWikiLink, className }: { text: string; onWikiLink?: (title: string) => void; className?: string }) {
  return (
    <div className={cx("z-prose", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        urlTransform={(url) => (url.startsWith("zinc:wiki/") || url.startsWith("zinc:img/") ? url : defaultUrlTransform(url))}
        components={{
          a: ({ href, children }) => (
            <a href={href} onClick={(e) => {
              e.preventDefault();
              if (!href) return;
              if (href.startsWith("zinc:wiki/")) onWikiLink?.(decodeURIComponent(href.slice(10)));
              else if (/^(https?:|mailto:)/.test(href)) void openUrl(href).catch(() => useUi.getState().toast("No se pudo abrir el enlace", "error"));
            }}>{children}</a>
          ),
          img: ({ src, alt }) => typeof src === "string" && src.startsWith("zinc:img/") ? <VaultImage name={decodeURIComponent(src.slice(9))} /> : <span className="text-muted">[imagen: {alt}]</span>,
        }}
      >{wikiToLinks(text)}</ReactMarkdown>
    </div>
  );
}

export function Toaster() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismiss);
  return (
    <div aria-live="polite" className="fixed bottom-8 right-4 z-50 flex flex-col gap-2 w-80">
      {toasts.map((t) => (
        <div key={t.id} role={t.level === "error" ? "alert" : "status"}
          className={cx("z-toast flex items-start gap-2 rounded-z border bg-surface px-3 py-2 text-[13px] shadow-lg", t.level === "error" ? "border-danger/50" : t.level === "success" ? "border-ok/50" : "border-line")}>
          <span className="flex-1 break-words">{t.text}</span>
          <IconButton icon={X} label="Cerrar" className="h-5 w-5 -mr-1" onClick={() => dismiss(t.id)} />
        </div>
      ))}
    </div>
  );
}

export function fmtDate(iso: string | null | undefined, withTime = false) {
  if (!iso) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso);
  return d.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) });
}
export function relTime(iso: string | null | undefined) {
  if (!iso) return "";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "ahora";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 7) return `hace ${Math.floor(s / 86400)} d`;
  return fmtDate(iso);
}
