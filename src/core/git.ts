// Pure helpers for the GitHub view: `git status --porcelain=v1 -b` and unified diffs.

export interface ChangedFile { path: string; code: string; untracked: boolean }
export interface GitStatus { branch: string; upstream: string | null; ahead: number; behind: number; files: ChangedFile[] }

/** Parses `git status --porcelain=v1 -b -uall`. */
export function parseStatus(text: string): GitStatus {
  const st: GitStatus = { branch: "", upstream: null, ahead: 0, behind: 0, files: [] };
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith("## ")) {
      const head = line.slice(3);
      const m = head.match(/^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/);
      if (m) {
        st.branch = m[1]!;
        st.upstream = m[2] ?? null;
        st.ahead = Number(m[3]?.match(/ahead (\d+)/)?.[1] ?? 0);
        st.behind = Number(m[3]?.match(/behind (\d+)/)?.[1] ?? 0);
      }
      continue;
    }
    const code = line.slice(0, 2);
    let path = line.slice(3);
    if (path.includes(" -> ")) path = path.split(" -> ").pop()!; // renames: show the new name
    if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1); // git quotes unusual names
    st.files.push({ path, code, untracked: code === "??" });
  }
  return st;
}

/** One letter and a tone for a porcelain code. */
export function changeKind(code: string): { letter: string; label: string; tone: "ok" | "warn" | "danger" | "accent" } {
  if (code === "??" || code.includes("A")) return { letter: "A", label: "nuevo", tone: "ok" };
  if (code.includes("D")) return { letter: "D", label: "borrado", tone: "danger" };
  if (code.includes("R")) return { letter: "R", label: "renombrado", tone: "accent" };
  return { letter: "M", label: "modificado", tone: "warn" };
}

export type DiffLine = { kind: "add" | "del" | "hunk" | "meta" | "ctx"; text: string };

/** Classifies the lines of a unified diff (or a GitHub `patch`) for colouring. */
export function diffLines(patch: string): DiffLine[] {
  return patch.replace(/\n$/, "").split(/\r?\n/).map((text) => ({
    text,
    kind: text.startsWith("@@") ? "hunk"
      : /^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/.test(text) ? "meta"
      : text.startsWith("+") ? "add" : text.startsWith("-") ? "del" : "ctx",
  }));
}
