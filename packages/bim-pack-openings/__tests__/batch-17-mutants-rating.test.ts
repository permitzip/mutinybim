/** @jest-environment node */
// Batch 17: tests that kill the rating-family mutants that survived the mutation sweep (VERIFICATION.md, Batch 17).
// Made-up walls, doors and a made-up rating table only.
import { runPackLint } from "@permitzip/bim-pack";
import type { ModelState } from "@permitzip/bim-kernel";
import { RULE_IDS } from "../src";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall } from "./helpers/model";

const set = openingsSet();

/** A made-up table whose 30-minute wall needs no door rating at all (0 h). */
const ZERO_ROW = { ...TEST_RATING_TABLE, rows: [[0.5, 0], [1, 0.6], [2, 1.25]] };

function oneDoor(wallHours: number, rating: string | null): ModelState {
  return apply(set, emptyModel("b17-rating"), [
    level,
    saveTable(ZERO_ROW),
    wall("W-1", 0, { values: { "arch.fire_resistance": wallHours } }),
    door("D-1", "W-1", { ...(rating === null ? {} : { "arch.fire_rating": rating }), "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LH" }),
    saveSet("HW-1"),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
  ]);
}

const ratingRules = (m: ModelState) =>
  runPackLint(m, set)
    .filter((f) => [RULE_IDS.doorRatingMismatch, RULE_IDS.ratingNotChecked, RULE_IDS.doorRatingUnreadable].includes(f.rule as never))
    .map((f) => f.rule);

describe("a wall whose table row asks for no door rating", () => {
  it("an unrated door in it is not below the requirement", () => {
    expect(ratingRules(oneDoor(0.5, null))).toEqual([]);
  });
  it("the same unrated door in a 1-hour wall still is", () => {
    expect(ratingRules(oneDoor(1, null))).toEqual([RULE_IDS.doorRatingMismatch]);
  });
});
