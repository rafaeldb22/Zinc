import { describe, expect, it } from "vitest";
import { Vad } from "../src/ui/vad";

const run = (v: Vad, levels: number[], boost = 1) => levels.map((l) => v.step(l, boost));
const rep = (x: number, n: number) => Array<number>(n).fill(x);

describe("Vad", () => {
  const mk = () => new Vad({ frameMs: 64 });
  it("starts after sustained speech and ends after a pause", () => {
    const r = run(mk(), [...rep(0.003, 10), ...rep(0.1, 15), ...rep(0.003, 25)]);
    expect(r.filter(Boolean)).toEqual(["start", "end"]);
  });
  it("ignores a click and drops speech that is too short", () => {
    expect(run(mk(), [...rep(0.003, 10), 0.3, 0.3, ...rep(0.003, 30)]).filter(Boolean)).toEqual([]);
    expect(run(mk(), [...rep(0.003, 10), ...rep(0.1, 4), ...rep(0.003, 30)]).filter(Boolean)).toEqual(["start", "drop"]);
  });
  it("does not trigger on steady room noise it learned during calibration", () => {
    expect(run(mk(), rep(0.02, 80)).filter(Boolean)).toEqual([]);
  });
  it("a pause inside a sentence does not end it", () => {
    const r = run(mk(), [...rep(0.003, 10), ...rep(0.1, 10), ...rep(0.003, 8), ...rep(0.1, 10), ...rep(0.003, 25)]);
    expect(r.filter(Boolean)).toEqual(["start", "end"]);
  });
  it("a higher boost keeps quiet speech from starting (assistant talking)", () => {
    expect(run(mk(), [...rep(0.003, 10), ...rep(0.03, 20)], 2.5).filter(Boolean)).toEqual([]);
    expect(run(mk(), [...rep(0.003, 10), ...rep(0.03, 20)], 1).filter(Boolean)).toEqual(["start"]);
  });
  it("cuts an utterance that never stops", () => {
    expect(run(new Vad({ frameMs: 64, maxMs: 2000 }), [...rep(0.003, 10), ...rep(0.1, 60)]).filter(Boolean).slice(0, 2)).toEqual(["start", "end"]); // then carries on with a new one
  });
});

import { keepFrames } from "../src/ui/vad";
describe("keepFrames", () => {
  it("keeps the speech and a short tail of the closing silence", () => {
    expect(keepFrames(40, 19)).toBe(26);
    expect(keepFrames(10, 3)).toBe(10);
    expect(keepFrames(3, 50)).toBe(1);
  });
});
