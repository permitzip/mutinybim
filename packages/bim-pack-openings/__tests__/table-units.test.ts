/** @jest-environment node */
// Review fix: a table cell means what its column's unit says (minutes, metres), and a unit the add-on can't
// convert is refused when the table is saved. All numbers here are made up.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import type { ModelState } from "@permitzip/bim-kernel";
import { OCCUPANT_LOAD_KEY, RULE_IDS, exitRow } from "../src";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, refusal, wall } from "./helpers/model";

const set = openingsSet();

function ratedDoor(rating: string, ...more: unknown[]): ModelState {
  return apply(set, emptyModel("openings-table-units"), [
    level,
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D-1", "W-1", { "arch.fire_rating": rating }),
    ...more,
  ]);
}

const ratingRules = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D-1")).map((f) => f.rule);

const minutesTable = {
  ...TEST_RATING_TABLE,
  columns: [
    { key: "wall_rating_hr", label: "Wall rating", unit: "min" },
    { key: "min_door_rating_hr", label: "Minimum door rating", unit: "minutes" },
  ],
  rows: [[60, 36], [120, 75]],
};

describe("rating tables in minutes", () => {
  it("compare a 60-minute wall row with a 1-hour wall, and a 36-minute minimum as 0.6 h", () => {
    expect(ratingRules(ratedDoor("45 min", saveTable(minutesTable)))).toEqual([]);
    expect(ratingRules(ratedDoor("20 min", saveTable(minutesTable)))).toEqual([RULE_IDS.doorRatingMismatch]);
  });

  it("refuse a unit that isn't a time when the table is saved, naming the column", () => {
    const odd = { ...TEST_RATING_TABLE, columns: [TEST_RATING_TABLE.columns[0], { ...TEST_RATING_TABLE.columns[1], unit: "fortnights" }] };
    expect(refusal(set, ratedDoor("45 min"), saveTable(odd))).toMatch(/min_door_rating_hr is in \\?"fortnights\\?", which isn't hours or minutes/);
  });
});

describe("exit tables in other lengths", () => {
  const metres = {
    ...TEST_EXIT_TABLE,
    columns: [TEST_EXIT_TABLE.columns[0], { ...TEST_EXIT_TABLE.columns[1], unit: "m" }, TEST_EXIT_TABLE.columns[2]],
    rows: [[1, 0.777, 0], [35, 0.888, 1]],
  };

  it("read a width column in metres as millimetres", () => {
    const m = ratedDoor("45 min", saveExitTable(metres));
    withPackSet(set, () => {
      const row = exitRow(m.elements, 60);
      expect(row.s).toBe("ok");
      if (row.s === "ok") expect(row.minWidthMm).toBeCloseTo(888, 6);
    });
  });

  it("flag a door narrower than a width given in metres", () => {
    const m = apply(set, emptyModel("openings-table-units-exit"), [
      level,
      wall("W-1", 0),
      door("D-1", "W-1", { [OCCUPANT_LOAD_KEY]: 60, "openings.egress_direction": "INWARD" }, 850),
      saveExitTable(metres),
    ]);
    // Batch 13: the finding names the exit table's record beside the door (P5 F1).
    expect(runPackLint(m, set).filter((f) => f.rule === RULE_IDS.exitClearWidth).map((f) => f.elementIds)).toEqual([["D-1", recordIdOf("openings.egress_table", String(metres.id))].sort()]);
  });

  it("refuse a width unit that isn't a length when the table is saved", () => {
    const odd = { ...TEST_EXIT_TABLE, columns: [TEST_EXIT_TABLE.columns[0], { ...TEST_EXIT_TABLE.columns[1], unit: "paces" }, TEST_EXIT_TABLE.columns[2]] };
    expect(refusal(set, ratedDoor("45 min"), saveExitTable(odd))).toMatch(/min_clear_width_mm is in \\?"paces\\?", which isn't a length/);
  });
});
