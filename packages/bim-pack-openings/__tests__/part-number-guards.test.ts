/** @jest-environment node */
// Review fixes on #437: a part-code lookup reads only the tables' own entries, and a register lock model keeps its
// register flag when it reads as series, function and suffix. All strings are made up or the library's own.
import { readPart } from "../src/library/part-number";

describe("reading a part number", () => {
  it.each(["constructor", "toString", "hasOwnProperty", "__proto__"])("never takes an inherited member for %s", (word) => {
    const r = readPart(`L9080P ${word}`);
    for (const s of r.segments) expect(typeof s.meaning === "string" || s.meaning === null).toBe(true);
    expect(r.paragraph).not.toMatch(/\[native code\]|Object\(\)|\[object /);
  });

  it.each(["L9080P", "L9485", "L9492"])("keeps the register flag for %s, which reads as series, function and suffix", (model) => {
    const r = readPart(model);
    expect(r.segments.some((s) => s.role === "series")).toBe(true);
    expect(r.flags.some((f) => f.startsWith(`${model}: `))).toBe(true);
    expect(r.paragraph).toContain("The workbook's register says");
  });

  it("doesn't flag a register model the text doesn't name", () => {
    expect(readPart("L9050P").flags.some((f) => f.startsWith("L9080P"))).toBe(false);
  });
});
