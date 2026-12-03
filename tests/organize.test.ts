import { describe, expect, it } from "vitest";
import { validPlacement, withMapEntry, withParentLine } from "../src/automations/organize";

describe("graph organiser", () => {
  it("puts the parent line under the title, once", () => {
    expect(withParentLine("# Idea\nTexto", "Zinc")).toBe("# Idea\n\n↑ [[Zinc]]\n\nTexto");
    expect(withParentLine("Texto", "Zinc")).toBe("↑ [[Zinc]]\n\nTexto");
    expect(withParentLine("↑ [[Otra]]\n\nTexto", "Zinc")).toBe("↑ [[Otra]]\n\nTexto");
  });
  it("adds to the Mapa section, keeping what follows and skipping duplicates", () => {
    expect(withMapEntry("Intro", "Hija", "detalle")).toBe("Intro\n\n## Mapa\n\n- [[Hija]] · detalle\n");
    const body = "Intro\n\n## Mapa\n\n- [[A]] · detalle\n\n## Registro\n\n- x\n";
    const out = withMapEntry(body, "B", "subtema");
    expect(out).toBe("Intro\n\n## Mapa\n\n- [[A]] · detalle\n- [[B]] · subtema\n\n## Registro\n\n- x\n");
    expect(withMapEntry(out, "B", "subtema")).toBe(out);
  });
  it("accepts only a listed parent and a valid level", () => {
    const parents = [{ title: "Zinc", level: "principal", about: "" }];
    expect(validPlacement({ padre: "[[zinc]]", nivel: "detalle" }, parents)?.parent.title).toBe("Zinc");
    expect(validPlacement({ padre: "Otra", nivel: "detalle" }, parents)).toBeNull();
    expect(validPlacement({ padre: "Zinc", nivel: "central" }, parents)).toBeNull();
    expect(validPlacement("x", parents)).toBeNull();
  });
});
