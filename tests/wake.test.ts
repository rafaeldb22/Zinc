import { describe, expect, it } from "vitest";
import { AWAKE_MS, decideWake, recheckWake, WAKE_MISSES, WAKE_REST_MS, WakeGate } from "../src/ui/wake";
import { watchDevice } from "../src/ui/vad";

const d = (text: string, standby = true, small = "base", main = "small") => decideWake({ text, standby, now: 1000, small, main });

describe("decideWake", () => {
  it("ignores phrases that do not start with the wake word", () => {
    expect(d("qué tiempo hace hoy")).toEqual({ kind: "ignore" });
    expect(d("ayer hablé con Jarvis")).toEqual({ kind: "ignore" });
  });
  it("a bare «Ok Jarvis» opens a 10 s window", () => {
    expect(d("Ok Jarvis.")).toEqual({ kind: "arm", until: 1000 + AWAKE_MS });
  });
  it("sends the request and asks for a second hearing only when the models differ", () => {
    expect(d("Ok Jarvis, resume mis tareas")).toEqual({ kind: "send", text: "resume mis tareas", recheck: true });
    expect(d("Ok Jarvis, resume mis tareas", true, "small", "small")).toEqual({ kind: "send", text: "resume mis tareas", recheck: false });
  });
  it("inside the window everything is a request", () => {
    expect(d("qué tiempo hace hoy", false)).toEqual({ kind: "send", text: "qué tiempo hace hoy", recheck: false });
  });
  it("keeps the first hearing when the second one lost the wake word", () => {
    expect(recheckWake("Ok Jarvis, resume mis tareas de hoy", "resume mis tareas")).toBe("resume mis tareas de hoy");
    expect(recheckWake("resume mis tareas de hoy", "resume mis tareas")).toBe("resume mis tareas");
  });
});

describe("WakeGate", () => {
  it("rests after too many misses in a row and a hit resets the count", () => {
    const g = new WakeGate();
    for (let i = 0; i < WAKE_MISSES - 1; i++) g.miss(0);
    g.hit();
    for (let i = 0; i < WAKE_MISSES - 1; i++) g.miss(0);
    expect(g.allow(1)).toBe(true);
    g.miss(0);
    expect(g.allow(WAKE_REST_MS - 1)).toBe(false);
    expect(g.allow(WAKE_REST_MS)).toBe(true);
  });
});

describe("watchDevice", () => {
  const mk = (state = "running", resume = async () => {}) => {
    const dev = { tracks: [{ onended: null as (() => void) | null }], ctx: { state, onstatechange: null as (() => void) | null, resume } };
    let lost = 0; watchDevice(dev, () => lost++); return { dev, lost: () => lost };
  };
  it("reports an unplugged microphone", () => { const w = mk(); w.dev.tracks[0]!.onended!(); expect(w.lost()).toBe(1); });
  it("tries to resume a suspended context and reports it only if it stays suspended", async () => {
    const ok = mk("suspended", async () => { ok.dev.ctx.state = "running"; });
    ok.dev.ctx.onstatechange!(); await Promise.resolve(); await Promise.resolve();
    expect(ok.lost()).toBe(0);
    const bad = mk("suspended"); bad.dev.ctx.onstatechange!(); await Promise.resolve(); await Promise.resolve();
    expect(bad.lost()).toBe(1);
    const err = mk("suspended", async () => { throw new Error("x"); }); err.dev.ctx.onstatechange!(); await Promise.resolve(); await Promise.resolve();
    expect(err.lost()).toBe(1);
  });
  it("reports a closed context", () => { const w = mk("closed"); w.dev.ctx.onstatechange!(); expect(w.lost()).toBe(1); });
});
