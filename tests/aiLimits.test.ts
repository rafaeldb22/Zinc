import { describe, expect, it } from "vitest";
import { limitWindows, usedNow, type Limits } from "../src/ui/aiLimits";

const d: Limits = {
  claude: { five_hour: { used_percentage: 42.4, resets_at: 2000 }, seven_day: { used_percentage: 10, resets_at: 9000 } },
  codex: { primary: { used_percent: 5, resets_at: 3000 }, secondary: null },
};

describe("aiLimits", () => {
  it("picks the windows of the tab's agent", () => {
    expect(limitWindows(d, "claude").five?.used).toBe(42.4);
    expect(limitWindows(d, "codex").five?.used).toBe(5);
    expect(limitWindows(d, "codex").week).toBeNull();
  });
  it("has nothing without data", () => {
    expect(limitWindows(undefined, "claude")).toEqual({ five: null, week: null });
  });
  it("counts an expired window as 0", () => {
    const { five } = limitWindows(d, "claude");
    expect(usedNow(five, 1000)).toBe(42);
    expect(usedNow(five, 2500)).toBe(0);
  });
});
