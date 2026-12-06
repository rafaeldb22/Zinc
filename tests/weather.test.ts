import { describe, expect, it } from "vitest";
import { loadWeather, weatherText, type Weather } from "../src/core/weather";

describe("weatherText", () => {
  it("maps WMO codes", () => {
    expect(weatherText(0)).toBe("Despejado");
    expect(weatherText(63)).toBe("Lluvia");
    expect(weatherText(81)).toBe("Lluvia");
    expect(weatherText(73)).toBe("Nieve");
    expect(weatherText(96)).toBe("Tormenta");
    expect(weatherText(999)).toBe("Tormenta");
  });
});

describe("loadWeather", () => {
  it("reuses the answer for the same city until the TTL passes", async () => {
    let calls = 0;
    const fetchIt = async () => { calls++; return { name: "X" } as Weather; };
    await loadWeather(fetchIt, "Madrid", 1000);
    await loadWeather(fetchIt, "Madrid", 1000 + 60_000);
    expect(calls).toBe(1);
    await loadWeather(fetchIt, "Sevilla", 2000);
    await loadWeather(fetchIt, "Sevilla", 2000 + 21 * 60_000);
    expect(calls).toBe(3);
  });
});
