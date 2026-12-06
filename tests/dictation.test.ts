import { describe, expect, it } from "vitest";
import { encodeWav, toBase64 } from "../src/ui/dictation";

describe("encodeWav", () => {
  it("writes a 16 kHz mono PCM header and clamps samples", () => {
    const w = encodeWav(new Float32Array([0, 1, -1, 2]), 16000);
    const v = new DataView(w.buffer);
    expect(String.fromCharCode(...w.slice(0, 4))).toBe("RIFF");
    expect(w.length).toBe(44 + 8);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint16(22, true)).toBe(1);
    expect([v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)]).toEqual([32767, -32767, 32767]);
  });
  it("base64 of RIFF starts with UklG", () => {
    expect(toBase64(encodeWav(new Float32Array(1))).startsWith("UklGR")).toBe(true);
  });
});
