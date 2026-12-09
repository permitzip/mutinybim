/** @jest-environment node */
import { runPackLint } from "@permitzip/bim-pack";
import { RULE_IDS } from "../src";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, setValues, wall } from "./helpers/model";

const set = openingsSet();

it("RED on ec7950a4: the 90-hour diagnostic must quote the field that actually supplied 90", () => {
  const model = apply(set, emptyModel("review-rating-source"), [
    level, wall("W", 0),
    door("D", "W", { "arch.fire_resistance": "legacy", "arch.fire_rating": "90" }),
  ]);
  const findings = runPackLint(model, set).filter((f) => f.rule === RULE_IDS.doorRatingUnreadable);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain('"90" (arch.fire_rating)');
});

it("RED on ec7950a4: a negative wall-hour count must make the rating check visibly inconclusive", () => {
  const base = apply(set, emptyModel("review-negative-hours"), [
    level, wall("W", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D", "W", { "arch.fire_rating": "20 min" }), saveTable(),
  ]);
  expect(runPackLint(base, set).map((f) => f.rule)).toContain(RULE_IDS.doorRatingMismatch);
  const edited = apply(set, base, [setValues(["W"], { "arch.fire_resistance": -1 })]);
  expect(runPackLint(edited, set).map((f) => f.rule)).toContain(RULE_IDS.ratingNotChecked);
});

it("RED on ec7950a4: a long table name must leave the reason for a skipped check visible", () => {
  const model = apply(set, emptyModel("review-long-table-name"), [
    level, wall("W", 0, { values: { "arch.fire_resistance": 3 } }),
    door("D", "W", { "arch.fire_rating": "45 min" }),
    saveTable({ ...TEST_RATING_TABLE, name: "Synthetic review table ".repeat(8).trim() }),
  ]);
  const findings = runPackLint(model, set).filter((f) => f.rule === RULE_IDS.ratingNotChecked);
  expect(findings).toHaveLength(1);
  expect(findings[0]!.message.length).toBeLessThanOrEqual(160);
  expect(findings[0]!.message).toMatch(/no row/i);
});
