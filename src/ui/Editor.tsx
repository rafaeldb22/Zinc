// Markdown editor (CodeMirror 6) with [[wiki link]] autocomplete, link/tag highlighting and Ctrl+click navigation.
import { useEffect, useRef, type MutableRefObject } from "react";
import { EditorView, keymap, Decoration, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate, placeholder as cmPlaceholder } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { autocompletion, type CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

const style = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.45em", fontWeight: "600" },
  { tag: t.heading2, fontSize: "1.25em", fontWeight: "600" },
  { tag: t.heading3, fontSize: "1.1em", fontWeight: "600" },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: "600" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.monospace], fontFamily: "var(--font-mono)", fontSize: "0.92em" },
  { tag: [t.link, t.url], color: "var(--z-accent)" },
  { tag: [t.processingInstruction, t.meta, t.quote], color: "var(--z-muted)" },
]);

const decorate = (re: RegExp, cls: string) => {
  const md = new MatchDecorator({ regexp: re, decoration: Decoration.mark({ class: cls }) });
  return ViewPlugin.fromClass(class {
    deco: DecorationSet;
    constructor(v: EditorView) { this.deco = md.createDeco(v); }
    update(u: ViewUpdate) { this.deco = md.updateDeco(u, this.deco); }
  }, { decorations: (v) => v.deco });
};

export interface EditorProps {
  value: string;
  onChange: (v: string) => void;
  titles: () => Promise<string[]>;
  onOpenLink: (title: string) => void;
  placeholder?: string;
  /** Saves a pasted image and returns the attachment name to embed, or null to skip. */
  onImage?: (file: File) => Promise<string | null>;
  /** Filled with a function that inserts text at the cursor (for toolbar buttons). */
  insertRef?: MutableRefObject<((text: string) => void) | null>;
}

const insertAt = (v: EditorView, text: string) => {
  const { from, to } = v.state.selection.main;
  v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
  v.focus();
};

export function Editor({ value, onChange, titles, onOpenLink, placeholder, onImage, insertRef }: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef({ onChange, titles, onOpenLink, onImage });
  cb.current = { onChange, titles, onOpenLink, onImage };

  useEffect(() => {
    const wikiComplete = async (ctx: CompletionContext) => {
      const m = ctx.matchBefore(/\[\[[^\]\n]*/);
      if (!m) return null;
      const q = m.text.slice(2).toLowerCase();
      const all = await cb.current.titles();
      return {
        from: m.from + 2,
        options: all.filter((x) => x.toLowerCase().includes(q)).slice(0, 50).map((label) => ({ label, apply: `${label}]]` })),
        validFor: /^[^\]\n]*$/,
      };
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(style),
          EditorView.lineWrapping,
          autocompletion({ override: [wikiComplete], icons: false }),
          decorate(/\[\[[^\]\n]+\]\]/g, "cm-z-wikilink"),
          decorate(/(?<![\w#])#[\p{L}\p{N}_/-]+/gu, "cm-z-tag"),
          cmPlaceholder(placeholder ?? ""),
          EditorView.contentAttributes.of({ "aria-label": "Contenido de la nota", spellcheck: "true", lang: "es" }),
          EditorView.updateListener.of((u) => { if (u.docChanged) cb.current.onChange(u.state.doc.toString()); }),
          EditorView.domEventHandlers({
            paste(e, v) {
              const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
              if (!file || !cb.current.onImage) return false;
              e.preventDefault();
              void cb.current.onImage(file).then((name) => { if (name) insertAt(v, `![[${name}]]`); });
              return true;
            },
            mousedown(e, v) {
              if (!(e.ctrlKey || e.metaKey)) return false;
              const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
              if (pos == null) return false;
              const line = v.state.doc.lineAt(pos);
              for (const m of line.text.matchAll(/\[\[([^\]\n|#]+)[^\]\n]*\]\]/g)) {
                const s = line.from + m.index!, end = s + m[0].length;
                if (pos >= s && pos <= end) { e.preventDefault(); cb.current.onOpenLink(m[1]!.trim()); return true; }
              }
              return false;
            },
          }),
        ],
      }),
    });
    view.current = v;
    if (insertRef) insertRef.current = (text) => insertAt(v, text);
    return () => { v.destroy(); view.current = null; if (insertRef) insertRef.current = null; };
    // The editor is created once per mount; external value changes are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />;
}
