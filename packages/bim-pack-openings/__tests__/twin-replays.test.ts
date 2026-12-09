/** @jest-environment node */
// Batch 13 addition: the two add-on bugs Dot's independent Python twin found (fork branch dot/openings-twin, 2eb88055,
// run at 755dd7db; read only, not merged). The twin's driver writes stored records past the save check, so these are
// read-path replays. Its mutation labels are named per test: "<table>-rows/<label>" appends one row to the fixture
// table. Made-up doors and tables in a synthetic fixture only.
import { runPackLint } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const found = (m: ModelState) =>
  runPackLint(m, set)
    .filter((f) => f.rule.startsWith("openings."))
    .map((f) => [f.rule, f.message] as const);

/** A copy of the model with a saved table's rows replaced by hand, as the twin's driver stores them. */
function storeRows(m: ModelState, type: string, rows: readonly unknown[][]): ModelState {
  const el = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === type);
  if (!el) throw new Error(`no ${type}`);
  const copy = structuredClone(el) as unknown as { entry: Record<string, unknown> };
  copy.entry.rows = rows;
  return withElement(m, copy as unknown as BimElement);
}

/** An unrated exit door D-1, 900 mm, load 60 (the 35-occupant row: 888 mm, swing with egress), swinging with egress. */
const exitDoor = () =>
  apply(set, emptyModel("twin-exit"), [
    level,
    wall("W-1", 0),
    { ...door("D-1", "W-1", {}, 900), side: 1 },
    setValues(["D-1"], { "architecture.door_operation": "SINGLE_SWING_LEFT", "openings.egress_direction": "INWARD", "openings.occupant_load": 60 }),
    saveExitTable(),
  ]);

/** A 45 min door D-1 in a 1 h wall (the table asks 0.6 h, so it passes). */
const ratedDoor = () =>
  apply(set, emptyModel("twin-rating"), [
    level,
    saveTable(),
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", "arch.fire_rating": "45 min" }),
  ]);

const EXIT_ROWS = TEST_EXIT_TABLE.rows.map((r) => [...r]);
const RATING_ROWS = TEST_RATING_TABLE.rows.map((r) => [...r]);

describe("Dot's twin, bug 1: a malformed row the door doesn't use", () => {
  it("both controls are clean with the fixture tables as stored", () => {
    expect(found(storeRows(exitDoor(), "openings.egress_table", EXIT_ROWS))).toStrictEqual([]);
    expect(found(storeRows(ratedDoor(), "openings.rating_table", RATING_ROWS))).toStrictEqual([]);
  });

  it.each([
    ["text-cell", "888"],
    ["null-cell", null],
    ["negative-cell", -1],
    ["boolean-cell", false],
  ])("exit-table-rows/%s: the exit check stops", (_label, cell) => {
    const m = storeRows(exitDoor(), "openings.egress_table", [...EXIT_ROWS, [999, cell, 1]]);
    expect(found(m).map(([r]) => r)).toStrictEqual(["openings.exit_not_checked"]);
    expect(found(m)[0]![1]).toMatch(/^D-1: exit door not checked; exit table Test-only exit table: it can't be read/);
  });

  it.each([
    ["text-cell", "888"],
    ["null-cell", null],
    ["negative-cell", -1],
    ["boolean-cell", false],
  ])("rating-table-rows/%s: the rating check stops", (_label, cell) => {
    const m = storeRows(ratedDoor(), "openings.rating_table", [...RATING_ROWS, [999, cell]]);
    expect(found(m).map(([r]) => r)).toStrictEqual(["openings.rating_not_checked"]);
  });
});

describe("Dot's twin, bug 2: a conflicting duplicate at a threshold the door doesn't use", () => {
  it("exit-table-rows/conflict: rows from 1 occupant that disagree stop the check for a door of 60", () => {
    const m = storeRows(exitDoor(), "openings.egress_table", [...EXIT_ROWS, [1, 778, 0]]);
    expect(found(m)).toStrictEqual([
      ["openings.exit_not_checked", "D-1: exit door not checked; exit table Test-only exit table: rows from 1 occupants disagree."],
    ]);
  });

  it("a duplicate that differs only in its swing flag disagrees too, wherever it sits", () => {
    const m = storeRows(exitDoor(), "openings.egress_table", [[140, 1666, 0], ...EXIT_ROWS]);
    expect(found(m).map(([, msg]) => msg)).toStrictEqual(["D-1: exit door not checked; exit table Test-only exit table: rows from 140 occupants disagree."]);
  });

  it("an exact duplicate at an unused threshold still agrees, and the door is checked", () => {
    expect(found(storeRows(exitDoor(), "openings.egress_table", [...EXIT_ROWS, [1, 777, 0]]))).toStrictEqual([]);
  });

  it("saved through the command, the same conflicting table also stops the check", () => {
    const m = apply(set, emptyModel("twin-exit-saved"), [
      level,
      wall("W-1", 0),
      { ...door("D-1", "W-1", {}, 900), side: 1 },
      setValues(["D-1"], { "architecture.door_operation": "SINGLE_SWING_LEFT", "openings.egress_direction": "INWARD", "openings.occupant_load": 60 }),
      saveExitTable({ ...TEST_EXIT_TABLE, rows: [...EXIT_ROWS, [1, 778, 0]] }),
    ]);
    expect(found(m).map(([r]) => r)).toStrictEqual(["openings.exit_not_checked"]);
  });
});
