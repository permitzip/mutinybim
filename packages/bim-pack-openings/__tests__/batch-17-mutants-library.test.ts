/** @jest-environment node */
// Batch 17: tests that kill the library-family mutants that survived the mutation sweep (VERIFICATION.md, Batch 17).
// Made-up openings only; the library codes are the library's own.
import { bucketOf, checkOpening, hasToken, isUnresolved, type ComponentRow, type GateKey, type OpeningInput } from "../src";

const ALL_NO = { fire: "no", egress: "no", accessible: "no", electrified: "no", securityDevices: "no", weathering: "no" } as const;
const result = (input: OpeningInput, gate: GateKey) => checkOpening(input).results.find((r) => r.gate === gate);
const has = (input: OpeningInput, gate: GateKey) => result(input, gate) !== undefined;

describe("bucketOf: how a component line counts", () => {
  const row = (status: string, includeBase: string, separatePrice: string): ComponentRow => ({ code: "C-1", family: "F-1", description: "made-up part", unit: "EA", manufacturer: "", model: "", finish: "", status, includeBase, separatePrice, evidence: "" });

  it.each([
    ["a held status, whatever else it says", row("Blocked", "No", "Yes"), "blocked"],
    ["a separate price, even on a base line", row("Base", "Yes", "Yes"), "option"],
    ["an optional status without a separate price", row("Optional", "Yes", "No"), "option"],
    ["a conditional status on a base line", row("Conditional", "Yes", "No"), "conditional"],
    ["an allowance in the include-in-base column", row("Base", "Allowance", "No"), "conditional"],
    ["a plain base line", row("Base", "Yes", "No"), "base"],
    ["a line left out of the base", row("Base", "No", "No"), "excluded"],
    ["a line that doesn't say", row("Base", "", "No"), "unresolved"],
  ])("%s", (_label, r, want) => {
    expect(bucketOf(r)).toBe(want);
  });
});

describe("set_unknown names which way the set is missing", () => {
  it("no set at all", () => {
    expect(result({ ...ALL_NO }, "set_unknown")?.text).toBe("no library hardware set");
  });
  it("a set the library doesn't have", () => {
    expect(result({ ...ALL_NO, hardwareSet: "HW-NOT-IN-LIBRARY" }, "set_unknown")?.text).toBe("library hardware set HW-NOT-IN-LIBRARY isn't in the library");
  });
});

describe("not_assignable counts a blocked component line under a set that isn't itself held", () => {
  it("HW-BR-LISTED-TBD's blocked hardware line is named", () => {
    expect(result({ ...ALL_NO, hardwareSet: "HW-BR-LISTED-TBD" }, "not_assignable")?.text).toBe("HARDWARE-BR-LISTED: held by its library status (blocked, suspended, non-assignable or non-procurement)");
  });
});

describe("compatibility_review needs a set, a door type and a frame type, all three", () => {
  const base = { ...ALL_NO, hardwareSet: "HW-OFC-MOR-STOR", doorType: "DT-HM-INS", frameType: "FT-HM-UTILITY", securityType: "SEC-NONE" };
  it("all three: review", () => expect(has(base, "compatibility_review")).toBe(true));
  it("no frame type: no review", () => expect(has({ ...base, frameType: "" }, "compatibility_review")).toBe(false));
  it("no door type: no review", () => expect(has({ ...base, doorType: "" }, "compatibility_review")).toBe(false));
  it("no set: no review", () => expect(has({ ...base, hardwareSet: "" }, "compatibility_review")).toBe(false));
});

describe("conditional_review counts only the lines that aren't base, excluded or blocked", () => {
  it("a set whose lines are all base has none", () => {
    const input = { ...ALL_NO, hardwareSet: "HW-F15-4041", securityType: "SEC-NONE" };
    expect(checkOpening(input).lines.length).toBeGreaterThan(0);
    expect(checkOpening(input).lines.every((l) => l.bucket === "base")).toBe(true);
    expect(has(input, "conditional_review")).toBe(false);
  });
  it("the weathering set's three conditional lines are counted, and its base lines aren't", () => {
    const input = { ...ALL_NO, hardwareSet: "HW-F15-4041", securityType: "SEC-NONE", weatheringSet: "WT-EXT-01", weathering: "yes" };
    const conditional = checkOpening(input).lines.filter((l) => ["THRESHOLD", "WEATHERSEAL", "SWEEP"].includes(l.component.code));
    expect(conditional.map((l) => l.bucket)).toEqual(["conditional", "conditional", "conditional"]);
    expect(result(input, "conditional_review")?.text).toBe("3 component lines conditional, optional or unclassed: allowances until resolved");
  });
});

describe("electrified_review: either requirement alone is enough", () => {
  it("electrified alone", () => expect(has({ ...ALL_NO, electrified: "yes" }, "electrified_review")).toBe(true));
  it("security devices alone", () => expect(has({ ...ALL_NO, securityDevices: "yes" }, "electrified_review")).toBe(true));
  it("neither, and no electrified records", () => expect(has({ ...ALL_NO }, "electrified_review")).toBe(false));
});

describe("a set's own lock names its actuator, by function or by model", () => {
  // Neither set has a component line that names an actuator, and SEC-A's lock isn't electrified, so only the set speaks.
  it.each([
    ["by lock function (HW-AC-STC46-L9492-EPT)", "HW-AC-STC46-L9492-EPT"],
    ["by lock model (HW-A5-L9492)", "HW-A5-L9492"],
  ])("%s", (_label, hardwareSet) => {
    expect(has({ ...ALL_NO, hardwareSet, securityType: "SEC-A", electrified: "yes" }, "electrified_no_actuator")).toBe(false);
  });
});

describe("the library's word readers", () => {
  it.each([
    ["LCN 4041 closer", true],
    ["4041", true],
    ["X4041", false],
    ["4041X", false],
    ["14041 and 40411", false],
    ["40411 then 4041", true],
  ])("hasToken(%j, 4041) is %s", (text, want) => {
    expect(hasToken(text, "4041")).toBe(want);
  });

  it.each([
    ["", true],
    ["   ", true],
    ["TBD", true],
    ["4040XP series or approved current equivalent", true],
    ["LCN 4040XP", false],
    ["L9485 06B", false],
  ])("isUnresolved(%j) is %s", (text, want) => {
    expect(isUnresolved(text)).toBe(want);
  });
});
