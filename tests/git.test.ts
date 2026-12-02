import { describe, expect, it } from "vitest";
import { changeKind, diffLines, parseStatus } from "../src/core/git";

describe("git helpers", () => {
  it("reads branch, upstream, ahead/behind and files", () => {
    const st = parseStatus("## main...origin/main [ahead 2, behind 1]\n M src/a.ts\n?? docs/new file.md\nR  old.txt -> new.txt\n D gone.md\n");
    expect(st).toMatchObject({ branch: "main", upstream: "origin/main", ahead: 2, behind: 1 });
    expect(st.files.map((f) => f.path)).toEqual(["src/a.ts", "docs/new file.md", "new.txt", "gone.md"]);
    expect(st.files[1]!.untracked).toBe(true);
    expect(st.files.map((f) => changeKind(f.code).letter)).toEqual(["M", "A", "R", "D"]);
  });

  it("handles a branch without upstream and a fresh repo", () => {
    expect(parseStatus("## feature\n")).toMatchObject({ branch: "feature", upstream: null, ahead: 0, files: [] });
    expect(parseStatus("## No commits yet on main\n?? a\n")).toMatchObject({ branch: "main", files: [{ path: "a", untracked: true }] });
  });

  it("colours diff lines", () => {
    const kinds = diffLines("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n uno\n-dos\n+tres\n").map((l) => l.kind);
    expect(kinds).toEqual(["meta", "meta", "meta", "hunk", "ctx", "del", "add"]);
  });
});
