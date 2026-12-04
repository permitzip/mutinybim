/** @jest-environment node */
// Batch 10: the builder's own tests for the fixes to the batch 4–6 verify pass (REVIEW-OPENINGS-B4-6.md). The
// reviewer's own red cases are in astra-followup*.test.ts. All values are made up and match no code.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { evaluateFormSchedule, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { EGRESS_DIRECTION_KEY, HARDWARE_SET_FORM, HARDWARE_SET_KEY, OCCUPANT_LOAD_KEY, RULE_IDS } from "../src";
import { hoursPer, millimetresPer } from "../src/units";
import { termHits } from "./helpers/term-match";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, refusal, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;

/** Door D (800 mm, 20 min, outward exit for 35) in a 1 h wall W; both test tables saved. */
const base = apply(set, emptyModel("openings-review-b4-6"), [
  level,
  wall("W", 0, { values: { "arch.fire_resistance": 1 } }),
  door("D", "W", { [OCCUPANT_LOAD_KEY]: 35, [EGRESS_DIRECTION_KEY]: "OUTWARD", "arch.fire_rating": "20 min" }, 800),
  saveTable(),
  saveExitTable(),
]);

const onD = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D"));

/** The model with the stored table of `type` rewritten by hand, skipping the save check. */
function storedRows(type: string, rows: readonly (readonly unknown[])[]): ModelState {
  const el = Object.values(base.elements).find((e) => e.kind === "service_catalog" && e.entry.type === type);
  if (el?.kind !== "service_catalog") throw new Error(`no stored ${type}`);
  return withElement(base, { ...el, entry: { ...el.entry, rows } } as BimElement);
}

describe("high: a table's lookup column holds numbers only", () => {
  it("the base model raises both exit findings and the rating finding on D", () => {
    expect(onD(base).map((f) => f.rule).sort()).toStrictEqual([R.doorRatingMismatch, R.exitClearWidth, R.exitSwingDirection].sort());
  });

  it("an exit table whose min_occupants cell is text is refused at save, naming the column and row", () => {
    const bad = { ...TEST_EXIT_TABLE, rows: [[1, 777, 0], ["35", 888, 1], [140, 1666, 1]] };
    expect(refusal(set, base, saveExitTable(bad))).toMatch(/min_occupants, row 2: the occupant count must be a number of 0 or more/);
  });

  it("a negative or blank min_occupants cell is refused too", () => {
    expect(refusal(set, base, saveExitTable({ ...TEST_EXIT_TABLE, rows: [[-1, 777, 0], [35, 888, 1]] }))).toMatch(/row 1/);
    expect(refusal(set, base, saveExitTable({ ...TEST_EXIT_TABLE, rows: [[1, 777, 0], [null, 888, 1]] }))).toMatch(/row 2/);
  });

  it("a stored exit table with a text min_occupants cell stops the exit check and says which row", () => {
    const m = storedRows(TEST_EXIT_TABLE.type, [[1, 777, 0], ["35", 888, 1], [140, 1666, 1]]);
    const exit = onD(m).filter((f) => f.rule.startsWith("openings.exit_"));
    expect(exit.map((f) => f.rule)).toStrictEqual([R.exitNotChecked]);
    expect(exit[0]!.message).toMatch(/can't be read \(column min_occupants, row 2/);
  });

  it("a rating table whose wall_rating_hr cell is text is refused at save", () => {
    const bad = { ...TEST_RATING_TABLE, rows: [["1", 0.6], [2, 1.25]] };
    expect(refusal(set, base, saveTable(bad))).toMatch(/wall_rating_hr, row 1: the wall rating must be a number of 0 or more/);
  });

  it("a stored rating table with a text wall_rating_hr cell stops the rating check instead of saying there's no row", () => {
    const m = storedRows(TEST_RATING_TABLE.type, [["1", 0.6], [2, 1.25]]);
    const rating = onD(m).filter((f) => f.rule === R.doorRatingMismatch || f.rule === R.ratingNotChecked);
    expect(rating.map((f) => f.rule)).toStrictEqual([R.ratingNotChecked]);
    expect(rating[0]!.message).toMatch(/can't be read \(column wall_rating_hr, row 1/);
  });
});

describe("medium: a unit name is looked up as the table's own entry only", () => {
  const INHERITED = ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"];

  it.each(INHERITED)("unit %s doesn't convert as a time or a length", (unit) => {
    expect(hoursPer(unit)).toBeNull();
    expect(millimetresPer(unit)).toBeNull();
  });

  it.each(INHERITED)("a rating table in %s is refused at save", (unit) => {
    const table = { ...TEST_RATING_TABLE, columns: [TEST_RATING_TABLE.columns[0], { ...TEST_RATING_TABLE.columns[1], unit }] };
    expect(refusal(set, base, saveTable(table))).toMatch(/min_door_rating_hr is in/);
  });

  it.each(INHERITED)("an exit table whose width is in %s is refused at save", (unit) => {
    const table = { ...TEST_EXIT_TABLE, columns: [TEST_EXIT_TABLE.columns[0], { ...TEST_EXIT_TABLE.columns[1], unit }, TEST_EXIT_TABLE.columns[2]] };
    expect(refusal(set, base, saveExitTable(table))).toMatch(/min_clear_width_mm is in/);
  });

  it("the documented spellings still convert", () => {
    expect([hoursPer(undefined), hoursPer(" Minutes "), millimetresPer("FT"), millimetresPer("")]).toStrictEqual([1, 1 / 60, 304.8, 1]);
  });
});

describe("medium: tables saved only for other stages aren't reported as absent", () => {
  const stage = (currentStageId: string) => ({ type: "set_stage_plan", stageSetId: "default", stageSetVersion: "1", currentStageId });
  const onlyAt = (...stages: string[]) => [saveTable({ ...TEST_RATING_TABLE, stages }), saveExitTable({ ...TEST_EXIT_TABLE, stages })];
  const bare = apply(set, emptyModel("openings-review-b4-6-stages"), [
    level,
    wall("W", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D", "W", { [OCCUPANT_LOAD_KEY]: 35, [EGRESS_DIRECTION_KEY]: "OUTWARD", "arch.fire_rating": "20 min" }, 800),
  ]);
  const why = (m: ModelState) => onD(m).filter((f) => f.rule === R.ratingNotChecked || f.rule === R.exitNotChecked).map((f) => f.message).sort();

  it("says no table applies at the current stage, and how many are saved for others", () => {
    const m = apply(set, bare, [...onlyAt("occupancy"), stage("construction_documents")]);
    expect(why(m)).toStrictEqual([
      "D: exit door not checked; no exit table applies at stage construction_documents (1 saved for other stages).",
      "D: fire rating not checked; no rating table applies at stage construction_documents (1 saved for other stages).",
    ]);
  });

  it("with no table saved at all, still says none is saved", () => {
    expect(why(apply(set, bare, [stage("construction_documents")]))).toStrictEqual([
      "D: exit door not checked; no exit table is saved in this model.",
      "D: fire rating not checked; no rating table is saved in this model for the 1-hour wall W.",
    ]);
  });
});

describe("low and medium: a door names a set by its exact id, and only such doors follow a rename", () => {
  const SET = "openings.hardware_set";
  const named = (...doors: [string, string][]) => apply(set, emptyModel("openings-review-b4-6-ids"), [
    level,
    wall("W", 0),
    ...doors.map(([id], i) => ({ ...door(id, "W"), s: 500 + 1000 * i })),
    saveSet("HW-1"),
    ...doors.map(([id, v]) => setValues([id], { [HARDWARE_SET_KEY]: v })),
  ]);
  const missing = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule === R.hardwareSetMissing);
  const valueOf = (m: ModelState, id: string) => (m.elements[id] as BimElement & { values?: Record<string, unknown> }).values?.[HARDWARE_SET_KEY];

  it("a different letter case matches no saved set, and the finding names the saved spelling", () => {
    const found = missing(named(["D-1", "hw-1"]));
    expect(found.map((f) => f.message)).toStrictEqual(['D-1: hardware set "hw-1" matches no saved set as written (saved as "HW-1").']);
  });

  it("a different run of inner spaces matches no saved set either", () => {
    const m = apply(set, named(), [saveSet("HW 2"), { ...door("D-2", "W"), s: 600 }, setValues(["D-2"], { [HARDWARE_SET_KEY]: "HW  2" })]);
    expect(missing(m).map((f) => f.message)).toStrictEqual(['D-2: hardware set "HW  2" matches no saved set as written (saved as "HW 2").']);
  });

  it("the exact id still resolves", () => {
    expect(missing(named(["D-1", "HW-1"]))).toStrictEqual([]);
  });

  it("a rename follows onto the door that names the set exactly, and leaves the others as they were", () => {
    const m = apply(set, named(["D-1", "HW-1"], ["D-2", " HW-1 "], ["D-3", "hw-1"]), [saveSet("HW-2", {}, "HW-1")]);
    expect(["D-1", "D-2", "D-3"].map((id) => valueOf(m, id))).toStrictEqual(["HW-2", " HW-1 ", "hw-1"]);
    expect(missing(m).map((f) => f.elementIds[0]).sort()).toStrictEqual(["D-2", "D-3"]);
  });

  it("deleting a set is refused while a door names it exactly, and allowed when no door does", () => {
    const del = { type: "delete_catalog_entry", entryType: SET, name: "HW-1" };
    expect(refusal(set, named(["D-1", "HW-1"]), del)).not.toBeNull();
    expect(refusal(set, named(["D-2", " HW-1 "], ["D-3", "hw-1"]), del)).toBeNull();
  });

  it("a rename that changes only letter case doesn't reach the doors (the kernel calls it the same name), so they are flagged", () => {
    const m = apply(set, named(["D-1", "HW-1"]), [saveSet("hw-1", {}, "HW-1")]);
    expect(valueOf(m, "D-1")).toBe("HW-1");
    expect(missing(m).map((f) => f.message)).toStrictEqual(['D-1: hardware set "HW-1" matches no saved set as written (saved as "hw-1").']);
  });
});

describe("medium: the hardware-set form checks the stored record as a whole", () => {
  const withSet = apply(set, emptyModel("openings-review-b4-6-form"), [saveSet("H", { electrifiedLock: "fail_secure", egressSide: "held_when_locked" })]);
  const heads = HARDWARE_SET_FORM.template!.body.columns.map((c) => c.heading);
  /** The form's cells for the stored set H with `fields` written over its stored entry by hand. */
  const cells = (fields: Record<string, unknown>, drop: readonly string[] = []) => {
    const rec = Object.values(withSet.elements).find((el) => el.kind === "service_catalog");
    if (rec?.kind !== "service_catalog") throw new Error("no stored set");
    const entry: Record<string, unknown> = { ...rec.entry, ...fields };
    for (const k of drop) delete entry[k];
    const m = withElement(withSet, { ...rec, entry } as BimElement);
    const row = withPackSet(set, () => evaluateFormSchedule(m, { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! })).grid.rows[0]!;
    return (heading: string) => row[heads.indexOf(heading)];
  };

  it("an egress side without an electrified lock is marked invalid, not shown as an ordinary value", () => {
    const c = cells({}, ["electrifiedLock"]);
    expect([c("ELECTRIFIED"), c("EGRESS SIDE")]).toStrictEqual(["none", 'invalid ("held_when_locked")']);
  });

  it("an electrified lock without an egress side shows the egress side as missing", () => {
    const c = cells({}, ["egressSide"]);
    expect([c("ELECTRIFIED"), c("EGRESS SIDE")]).toStrictEqual(["fail_secure", "missing"]);
  });

  it("an explicit null is unreadable, not blank", () => {
    expect(cells({ electrifiedLock: null })("ELECTRIFIED")).toBe("unreadable (null)");
  });

  it("a value outside the field's choices is marked invalid", () => {
    expect(cells({ closingDevice: "telepathy" })("CLOSING")).toBe('invalid ("telepathy")');
  });

  it("a set saved before the lock fields shows none and a blank egress side; a valid set shows its values", () => {
    const legacy = cells({}, ["electrifiedLock", "egressSide"]);
    expect([legacy("ELECTRIFIED"), legacy("EGRESS SIDE"), legacy("MECHANICAL LOCK")]).toStrictEqual(["none", "", "none"]);
    const ok = cells({});
    expect([ok("ELECTRIFIED"), ok("EGRESS SIDE"), ok("CLOSING")]).toStrictEqual(["fail_secure", "held_when_locked", "closer"]);
  });
});

describe("medium: a long stored mark never pushes a finding's outcome out of the message", () => {
  const LONG = "Q".repeat(160);
  const longMark = (m: ModelState, id: string) => withElement(m, { ...m.elements[id]!, mark: LONG } as BimElement);

  it("door names in messages are cut to the 40 characters a command allows", () => {
    const messages = runPackLint(longMark(base, "D"), set).filter((f) => f.elementIds.includes("D")).map((f) => f.message);
    expect(messages.length).toBeGreaterThan(0);
    for (const m of messages) {
      expect(m.length).toBeLessThanOrEqual(160);
      expect(m.startsWith(`${"Q".repeat(39)}…: `)).toBe(true);
    }
  });

  it("a 40-character mark from a command is shown whole", () => {
    const forty = "M".repeat(40);
    const m = withElement(base, { ...base.elements.D!, mark: forty } as BimElement);
    const messages = runPackLint(m, set).filter((f) => f.elementIds.includes("D")).map((f) => f.message);
    expect(messages.every((x) => x.startsWith(`${forty}: `))).toBe(true);
  });
});

describe("objection: a row applies from its stated occupant count, not a hair before", () => {
  const exitOn = (load: number) => {
    const m = apply(set, base, [setValues(["D"], { [OCCUPANT_LOAD_KEY]: load })]);
    return onD(m).filter((f) => f.rule.startsWith("openings.exit_")).map((f) => f.rule).sort();
  };

  it("a load just under a row's count uses the row below", () => {
    expect(exitOn(34.9999995)).toStrictEqual([]);
    expect(exitOn(35)).toStrictEqual([R.exitClearWidth, R.exitSwingDirection].sort());
  });

  it("a load just under the first row's count has no row", () => {
    expect(exitOn(0.9999995)).toStrictEqual([R.exitNotChecked]);
    expect(exitOn(1)).toStrictEqual([]);
  });
});

describe("objection: a damaged project table with a blank stage id still stops the check", () => {
  const firm = saveTable({ ...TEST_RATING_TABLE, id: "test-only-firm-table", name: "Test-only firm table", scope: "firm" });
  const damaged = (stages: unknown) => {
    const m = apply(set, base, [firm]);
    const el = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === TEST_RATING_TABLE.type && (e.entry as { scope?: string }).scope === "project");
    if (el?.kind !== "service_catalog") throw new Error("no stored project table");
    return withElement(m, { ...el, entry: { ...el.entry, rows: [[1]], stages } } as BimElement);
  };
  const rating = (m: ModelState) => onD(m).filter((f) => f.rule === R.doorRatingMismatch || f.rule === R.ratingNotChecked).map((f) => f.rule);

  it("stages [\"\"] reads as unknown stages (every stage), so the firm table doesn't take over", () => {
    expect(rating(damaged([""]))).toStrictEqual([R.ratingNotChecked]);
    expect(rating(damaged(["  "]))).toStrictEqual([R.ratingNotChecked]);
  });

  it("controls: a well-formed stage list for another stage still excludes the damaged record; a non-list stops it", () => {
    expect(rating(damaged(["occupancy"]))).toStrictEqual([R.doorRatingMismatch]);
    expect(rating(damaged("occupancy"))).toStrictEqual([R.ratingNotChecked]);
  });
});

describe("objection: an operation that doesn't say how the door moves isn't called a non-swinging door", () => {
  const withOp = (op: string) => {
    const m = apply(set, base, [setValues(["D"], { "architecture.door_operation": op })]);
    return onD(m).filter((f) => f.rule === R.exitNotChecked).map((f) => f.message);
  };

  it.each(["USERDEFINED", "NOTDEFINED", "SOMETHING_NEW"])("%s gets an unknown-operation reason", (op) => {
    expect(withOp(op)).toStrictEqual([`D: exit door not checked; operation ${op} doesn't say how the door moves, so its swing can't be checked.`]);
  });

  it.each(["SLIDING_TO_LEFT", "DOUBLE_DOOR_FOLDING", "REVOLVING", "ROLLINGUP", "LIFTING_HORIZONTAL"])("%s is still a door that doesn't swing", (op) => {
    expect(withOp(op)).toStrictEqual([`D: exit door not checked; operation ${op} isn't a swinging door, so its swing can't be checked.`]);
  });
});

describe("objection: a term that is one number matches only that whole number", () => {
  it("666 doesn't match inside 1666, and still matches on its own", () => {
    expect(termHits("666", "    [140, 1666, 1],")).toBe(false);
    expect(termHits("666", "a 666 b")).toBe(true);
    expect(termHits("666", "x-666-y")).toBe(true);
  });

  it("controls: separator and compact spellings of a word term still match", () => {
    expect(termHits("test-only-second", "a test only second b")).toBe(true);
    expect(termHits("d-f8", "door df8 here")).toBe(true);
  });
});
