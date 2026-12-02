// Obsidian-style YAML frontmatter. Only the subset Zinc and Obsidian properties use:
// scalars (string/number/boolean/null), inline lists `[a, b]` and block lists `- a`.
// shortcut: no nested maps or multi-line strings; upgrade to a YAML library if properties need them.

export type FmValue = string | number | boolean | null | string[];
export type Frontmatter = Record<string, FmValue>;

const FENCE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function scalar(raw: string): FmValue {
  const v = raw.trim();
  if (v === "" || v === "~" || v === "null") return null;
  if (v === "true" || v === "false") return v === "true";
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v[0] === '"' ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\") : inner.replace(/''/g, "'");
  }
  return v;
}

export function parseFrontmatter(text: string): { data: Frontmatter; body: string } {
  const m = FENCE.exec(text);
  if (!m) return { data: {}, body: text };
  const data: Frontmatter = {};
  let listKey: string | null = null;
  for (const line of m[1]!.split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) { (data[listKey] as string[]).push(String(scalar(item[1]!))); continue; }
    const kv = /^([^:#\s][^:]*):(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!.trim(), rest = kv[2]!.trim();
    listKey = null;
    if (rest === "") { data[key] = []; listKey = key; continue; }
    if (rest.startsWith("[") && rest.endsWith("]") && !rest.startsWith("[[")) {
      data[key] = rest.slice(1, -1).split(",").map((s) => String(scalar(s))).filter(Boolean);
      continue;
    }
    data[key] = scalar(rest);
  }
  // An empty block list (`key:` with no items) is really an empty value.
  for (const [k, v] of Object.entries(data)) if (Array.isArray(v) && !v.length) data[k] = null;
  return { data, body: text.slice(m[0].length).replace(/^(\r?\n)+/, "") };
}

function quote(s: string): string {
  return /^[\wÀ-ɏ][\wÀ-ɏ .\/-]*$/.test(s) && !/^(true|false|null|-?\d+(\.\d+)?)$/.test(s)
    ? s : `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function stringifyFrontmatter(data: Frontmatter, body: string): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined || v === "") continue;
    if (Array.isArray(v)) { if (v.length) lines.push(`${k}:`, ...v.map((x) => `  - ${quote(x)}`)); continue; }
    lines.push(`${k}: ${typeof v === "string" ? quote(v) : String(v)}`);
  }
  const b = body.replace(/^\r?\n+/, "");
  return lines.length ? `---\n${lines.join("\n")}\n---\n\n${b}` : b;
}

/** `[[Name]]`, `[[Name|alias]]` or plain `Name` → `Name`. */
export function linkTarget(v: FmValue | undefined): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const m = /^\[\[([^\]|#]+)/.exec(v.trim());
  return (m ? m[1]! : v).trim() || null;
}
