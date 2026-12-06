/** Pastel colours for folders and groups (pink, orange, amber, lime, green, turquoise, cyan, blue, indigo, violet, magenta). */
export const FOLDER_COLORS = ["#ff8fab", "#ffa86b", "#ffd166", "#c5e86c", "#6fe3a0", "#5eead4", "#67d8f5", "#7cb7ff", "#9aa5ff", "#b794ff", "#f08cff"];

/** The same folder always gets the same colour (hash of its top-level name). */
export function folderColor(name: string): string {
  let h = 0;
  for (const c of name.split("/")[0]!) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FOLDER_COLORS[h % FOLDER_COLORS.length]!;
}

/** Counts notes per top-level folder (subfolders add to their parent), biggest name order alphabetical. */
export function topFolders(rows: { folder: string; n: number }[]): { name: string; n: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) { const top = r.folder.split("/")[0]!; if (top) m.set(top, (m.get(top) ?? 0) + r.n); }
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => a.name.localeCompare(b.name, "es"));
}
