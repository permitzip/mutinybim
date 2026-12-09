/** @jest-environment node */
// Batch 18 (#437 review, Low): the clear-width sentence never shows numbers that contradict its own comparison. The
// rule compares raw millimetres (within 1e-6 mm); the display snaps to 1 mm or 1/16", so a deduction equal to the
// width, or a shortfall far under one display step, could print "the 901 mm deduction equals the 900 mm width" or
// "888 mm clear ... short of the 888 mm". All values are made up and match no code.
import { runPackLint } from "@permitzip/bim-pack";
import type { ModelState } from "@permitzip/bim-kernel";
import { OCCUPANT_LOAD_KEY, RULE_IDS } from "../src";
import { TEST_EXIT_TABLE, saveExitTable, withDeduction } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall } from "./helpers/model";

type Units = "imperial" | "metric";
const set = openingsSet();
/** 1/16" in mm: an imperial display step. */
const STEP_IN = 25.4 / 16;

/** One exit door D-1 for 60 occupants (row from 35) that swings with egress; only its width and the table vary. */
function exitDoor(widthMm: number, table: Record<string, unknown>, unitSystem: Units): ModelState {
  const empty = emptyModel("b18-clear-width");
  return apply(set, { ...empty, settings: { ...empty.settings, unitSystem } }, [
    level,
    wall("W-1", 0),
    { ...door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", [OCCUPANT_LOAD_KEY]: 60, "openings.egress_direction": "INWARD" }, widthMm), side: 1 },
    saveSet("HW-1"),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
    saveExitTable(table),
  ]);
}

/** The exit table with the 35-occupant row's minimum clear width set to `minMm`, and an optional deduction. */
function tableWithMin(minMm: number, deductionMm?: number): Record<string, unknown> {
  const t = deductionMm === undefined ? TEST_EXIT_TABLE : withDeduction([deductionMm, deductionMm, deductionMm]);
  return { ...t, rows: (t.rows as readonly (readonly unknown[])[]).map((r) => (r[0] === 35 ? [r[0], minMm, ...r.slice(2)] : r)) };
}

function widthMessage(m: ModelState): string {
  const f = runPackLint(m, set).filter((x) => x.rule === RULE_IDS.exitClearWidth);
  expect(f).toHaveLength(1);
  return f[0]!.message;
}

/** Where the sentence's shown numbers contradict its words. Empty when it reads true. */
function contradictions(msg: string): string[] {
  const out: string[] = [];
  const eq = /the (.+?) deduction equals the (.+?) width/.exec(msg);
  if (eq && eq[1] !== eq[2]) out.push(`"${eq[1]}" deduction said to equal the "${eq[2]}" width`);
  const ex = /the (.+?) deduction exceeds the (.+?) width/.exec(msg);
  if (ex && ex[1] === ex[2]) out.push(`"${ex[1]}" deduction said to exceed the same "${ex[2]}" width`);
  const clear = /^D-1: (.+?) (?:clear|wide)\b/.exec(msg);
  const min = /short of the (.+?) that \d+ occupants need/.exec(msg);
  if (clear && min && clear[1] === min[1]) out.push(`"${clear[1]}" shown as short of the same "${min[1]}"`);
  return out;
}

describe("the clamp: a deduction equal to the width", () => {
  it.each<[Units, RegExp]>([
    ["metric", /\(the deduction equals the 900\.2 mm width\)/],
    ["imperial", /\(the deduction equals the 35\.441" width\)/],
  ])("%s: 900.2 mm less 900.2 mm says 'equals' with one number", (units, shown) => {
    const msg = widthMessage(exitDoor(900.2, withDeduction([900.2, 900.2, 900.2]), units));
    expect(contradictions(msg)).toEqual([]);
    expect(msg).toMatch(shown);
  });

  it.each<[Units, number]>([
    ["metric", 900],
    ["imperial", 576 * STEP_IN],
  ])("%s: a deduction a hair over an on-step width says it just exceeds it", (units, w) => {
    const msg = widthMessage(exitDoor(w, withDeduction([w + 5e-7, w + 5e-7, w + 5e-7]), units));
    expect(contradictions(msg)).toEqual([]);
    expect(msg).toMatch(/\(the deduction just exceeds the \S.* width\)/);
  });

  it("a deduction well over the width keeps both numbers, in order", () => {
    const msg = widthMessage(exitDoor(900, withDeduction([950, 950, 950]), "metric"));
    expect(contradictions(msg)).toEqual([]);
    expect(msg).toMatch(/\(the 950 mm deduction exceeds the 900 mm width\)/);
  });
});

describe("a near-step failure: short by far less than a display step", () => {
  it.each<[Units, number, number | undefined, string]>([
    // clear 887.9999991 mm against 888.0000009 mm, on nominal width and with a deduction
    ["metric", 887.9999991, undefined, "0.1 mm"],
    ["metric", 925, 37.0000009, "0.1 mm"],
    // the same about 35" (560 sixteenths)
    ["imperial", 560 * STEP_IN - 9e-7, undefined, '0.001"'],
    ["imperial", 560 * STEP_IN + 37, 37.0000009, '0.001"'],
  ])("%s: width %d, deduction %s", (units, width, deduction, fine) => {
    const minMm = units === "metric" ? 888.0000009 : 560 * STEP_IN + 9e-7;
    const msg = widthMessage(exitDoor(width, tableWithMin(minMm, deduction), units));
    expect(contradictions(msg)).toEqual([]);
    expect(msg).toContain(`just short of the `);
    expect(msg).toContain(`by less than ${fine}`);
  });

  it("an ordinary shortfall keeps its numbers (metric and imperial)", () => {
    expect(widthMessage(exitDoor(900, withDeduction([37, 37, 37]), "metric"))).toBe(
      "D-1: 863 mm clear (900 mm wide, less 37 mm), 25 mm short of the 888 mm that 60 occupants need (Test-only exit table).",
    );
    const imp = widthMessage(exitDoor(900, withDeduction([37, 37, 37]), "imperial"));
    expect(contradictions(imp)).toEqual([]);
    expect(imp).toMatch(/^D-1: \S.* clear \(\S.* wide, less \S.*\), \S.* short of the \S.* that 60 occupants need \(Test-only exit table\)\.$/);
  });
});
