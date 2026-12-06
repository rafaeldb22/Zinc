import { describe, expect, it } from "vitest";
import { speakable } from "../src/ui/speech";

describe("speakable", () => {
  it("drops code and markup, keeps the words", () => {
    const md = "## Título\n\n- uno **dos** con [[Nota enlazada]] y [web](http://x.y)\n\n```ts\nconst a = 1;\n```\nFin `ok`.";
    expect(speakable(md)).toBe("Título uno dos con Nota enlazada y web Fin ok.");
  });
  it("says «enlace» for bare URLs and skips table rows", () => {
    expect(speakable(["Mira https://a.b/c?d=1 ya", "| a | b |", "|---|---|", "Fin"].join("\n"))).toBe("Mira enlace ya Fin");
  });
});
