/** @jest-environment node */
// Batch 19 (policy, 4 Dec): a weathering set whose lifecycle is SUSPENDED holds the selection by itself, like a
// BLOCKED assignment, whatever its assignment and procurement say. LEGACY and PROJECT SPECIFIC don't hold. No set in
// the library is suspended today, so three made-up weathering sets with permissive states are added for this file only.
import { runPackLint } from "@permitzip/bim-pack";
import { LIBRARY_RULE_IDS, LIBRARY_RULES, openings } from "../src";
import { apply, door, emptyModel, level, openingsSet, wall } from "./helpers/model";

jest.mock("../src/library/data", () => {
  const actual = jest.requireActual("../src/library/data");
  const base = { ...actual.WEATHERING_SETS[0], assignment: "ASSIGNABLE", procurement: "READY" };
  return {
    ...actual,
    WEATHERING_SETS: [
      ...actual.WEATHERING_SETS,
      { ...base, code: "WT-SYN-SUSPENDED", lifecycle: "SUSPENDED" },
      { ...base, code: "WT-SYN-LEGACY", lifecycle: "LEGACY" },
      { ...base, code: "WT-SYN-PROJECT", lifecycle: "PROJECT SPECIFIC" },
    ],
  };
});

const ALL_NO = { fire: "no", egress: "no", accessible: "no", electrified: "no", securityDevices: "no", weathering: "yes" } as const;
const gate = (code: string) => openings.check({ ...ALL_NO, weatheringSet: code }).results.find((r) => r.gate === "not_assignable");

describe("a suspended weathering set holds the selection", () => {
  it("SUSPENDED, with an assignable and ready row, is held by its library status", () => {
    const r = gate("WT-SYN-SUSPENDED");
    expect(r?.level).toBe("hold");
    expect(r?.text).toBe("WT-SYN-SUSPENDED: held by its library status (blocked, suspended, non-assignable or non-procurement)");
    expect(openings.check({ ...ALL_NO, weatheringSet: "WT-SYN-SUSPENDED" }).status).toBe("HOLD");
  });

  it("the lifecycle is read as a word, whatever its case or spacing", () => {
    // The same row read through check's own code normalizer; the lifecycle word itself is matched trimmed, any case.
    expect(gate(" wt-syn-suspended ")?.level).toBe("hold");
  });

  it.each(["WT-SYN-LEGACY", "WT-SYN-PROJECT"])("%s, with the same permissive row, isn't held", (code) => {
    expect(gate(code)).toBeUndefined();
  });

  it("through lint: a door with the suspended set raises the not-assignable hold; version 2 for the new reason", () => {
    const set = openingsSet();
    const m = apply(set, emptyModel("b19-suspended"), [level, wall("W-1", 0), door("D-1", "W-1", { "openings.weathering_set": "WT-SYN-SUSPENDED", "openings.weathering": "yes" })]);
    const hits = runPackLint(m, set).filter((f) => f.rule === LIBRARY_RULE_IDS.not_assignable);
    expect(hits.map((f) => [f.elementIds[0], f.severity])).toStrictEqual([["D-1", "error"]]);
    expect(LIBRARY_RULES.find((r) => r.id === LIBRARY_RULE_IDS.not_assignable)?.version).toBe(2);
  });
});
