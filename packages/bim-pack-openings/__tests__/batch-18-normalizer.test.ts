/** @jest-environment node */
// Batch 18 (#437 review, Low): `records` and `check` read a code the same way. One made-up door type whose code has an
// internal space is added to the library for this file only.
import { libraryCode, openings } from "../src";

jest.mock("../src/library/data", () => {
  const actual = jest.requireActual("../src/library/data");
  return { ...actual, DOOR_TYPES: [...actual.DOOR_TYPES, { ...actual.DOOR_TYPES[0], code: "DT-SYN TEST" }] };
});

describe("one code normalizer for records and check", () => {
  it.each(["DT-SYN TEST", "dt-syn test", "  DT-SYN   TEST  "])("%j finds the made-up door type in both", (code) => {
    expect(openings.records(code).map((h) => [h.table, h.record.code])).toEqual([["DOOR_TYPES", "DT-SYN TEST"]]);
    expect(openings.check({ doorType: code }).results.map((r) => r.gate)).not.toContain("door_type_unknown");
  });

  it("a code both readers miss is missed by both", () => {
    expect(openings.records("DT-SYN-TEST")).toEqual([]);
    expect(openings.check({ doorType: "DT-SYN-TEST" }).results.map((r) => r.gate)).toContain("door_type_unknown");
  });

  it("a code that isn't text finds nothing, as check reads it as blank", () => {
    expect(openings.records(undefined as unknown as string)).toEqual([]);
    expect(libraryCode(undefined)).toBe("");
  });
});
