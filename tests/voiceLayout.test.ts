import { describe, expect, it } from "vitest";
import { fmtMs, saidWords, todaySlots, wordsOf } from "../src/ui/voiceLayout";
import { describeStep } from "../src/ai/steps";

describe("voice layout helpers", () => {
  it("formats durations", () => { expect(fmtMs(320)).toBe("320 ms"); expect(fmtMs(900)).toBe("900 ms"); expect(fmtMs(1250)).toBe("1.3 s"); expect(fmtMs()).toBe(""); });
  it("splits words keeping spacing and reveals them at a steady pace", () => {
    expect(wordsOf("Hola  mundo ya").join("")).toBe("Hola  mundo ya");
    expect(saidWords(100, 0)).toBe(0);
    expect(saidWords(100, 1000)).toBe(2);
    expect(saidWords(3, 60_000)).toBe(3);
    expect(saidWords(100, 1000, 2)).toBeGreaterThan(saidWords(100, 1000, 1));
  });
  it("buckets only today's timestamps into slots of the day", () => {
    const now = new Date(2026, 11, 6, 15, 0), at = (h: number, d = 6) => new Date(2026, 11, d, h, 5).toISOString();
    expect(todaySlots([at(1), at(2), at(9), at(23), at(10, 5)], now)).toEqual([2, 0, 1, 0, 0, 1]);
  });
  it("keeps an excerpt for each note a search found", () => {
    const c = describeStep({ id: "1", tool: "search_documents", args: { query: "zinc" }, state: "done", result: JSON.stringify([{ ref: "doc:a", titulo: "Zinc", fragmento: "un <b>texto</b>  largo con [[marcado]] y [[otro]]" }]) });
    expect(c.hits).toEqual([{ ref: "doc:a", title: "Zinc", excerpt: "un texto largo con marcado y otro" }]);
  });
});
