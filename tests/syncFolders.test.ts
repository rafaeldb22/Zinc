import { describe, expect, it } from "vitest";
import { folderMismatches } from "../src/core/sync";

describe("work folders between devices", () => {
  const all = {
    A: { name: "PC", folder: String.raw`C:\Users\rafae\Documents\Zinc\vault` },
    B: { name: "Portátil", folder: String.raw`c:\users\rafae\documents\zinc\vault\ `.trim() },
    C: { name: "Otro", folder: String.raw`D:\Zinc` },
  };
  it("ignores this device, case and trailing slashes; reports real differences", () => {
    expect(folderMismatches(all, "A", all.A.folder).map((m) => m.name)).toEqual(["Otro"]);
    expect(folderMismatches({ A: all.A, B: all.B }, "A", all.A.folder)).toEqual([]);
  });
});
