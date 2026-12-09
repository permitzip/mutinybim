/** @jest-environment node */
import type { ModelState } from "@permitzip/bim-kernel";
import { runPackLint } from "@permitzip/bim-pack";
import { RATING_TABLE_TYPE, RULE_IDS } from "../src";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, refusal, wall, withElement } from "./helpers/model";

const set = openingsSet();

function ratedWallWithDoor(rating: string, ...commands: unknown[]): ModelState {
  return apply(set, emptyModel("review-rating-tables"), [
    level,
    wall("W", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D", "W", { "arch.fire_rating": rating }),
    ...commands,
  ]);
}

function onDoor(model: ModelState) {
  return runPackLint(model, set).filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D"));
}

it("RED on ec7950a4: a declared 36-minute minimum must not generate a 36-hour mismatch", () => {
  const table = {
    ...TEST_RATING_TABLE,
    columns: [TEST_RATING_TABLE.columns[0], { ...TEST_RATING_TABLE.columns[1], unit: "min" }],
    rows: [[1, 36]],
  };
  const save = saveTable(table);
  const rejected = refusal(set, ratedWallWithDoor("45 min"), save);
  if (rejected !== null) {
    expect(rejected).toMatch(/unit|hour|minute/i);
    return;
  }
  const rules = ["45 min", "20 min"].map((rating) => onDoor(ratedWallWithDoor(rating, save)).map((f) => f.rule));
  // Accept equivalent time units or an explicit unsupported-table diagnostic on both doors.
  expect([[[], [RULE_IDS.doorRatingMismatch]], [[RULE_IDS.ratingNotChecked], [RULE_IDS.ratingNotChecked]]]).toContainEqual(rules);
});

it("RED on ec7950a4: disjoint stage tables select the table for the saved stage", () => {
  const early = { ...TEST_RATING_TABLE, id: "early", stages: ["construction_documents"] };
  const late = { ...TEST_RATING_TABLE, id: "late", stages: ["occupancy"], rows: [[1, 0]] };
  const stage = (currentStageId: string) => ({ type: "set_stage_plan", stageSetId: "default", stageSetVersion: "1", currentStageId });
  const model = ratedWallWithDoor("20 min", saveTable(early), saveTable(late), stage("construction_documents"));
  const later = apply(set, model, [stage("occupancy")]);
  expect([model, later].map((m) => onDoor(m).map((f) => f.rule))).toEqual([[RULE_IDS.doorRatingMismatch], []]);
});

it("RED on ec7950a4: a malformed saved project table must be reported before trusting a permissive firm table", () => {
  const firm = { ...TEST_RATING_TABLE, id: "firm", scope: "firm", rows: [[1, 0]] };
  const model = ratedWallWithDoor("20 min", saveTable(TEST_RATING_TABLE), saveTable(firm));
  expect(onDoor(model).map((f) => f.rule)).toEqual([RULE_IDS.doorRatingMismatch]);
  const project = Object.values(model.elements).find((el) =>
    el.kind === "service_catalog" && el.entry.type === RATING_TABLE_TYPE && el.entry.id === TEST_RATING_TABLE.id);
  if (project?.kind !== "service_catalog" || project.entry.type !== RATING_TABLE_TYPE) throw new Error("Missing project fixture");
  // A saved older record, like the package's own malformed-record fixture.
  const stored = withElement(model, { ...project, entry: { ...project.entry, rows: [[1]] } });
  expect(onDoor(stored).map((f) => f.rule)).toEqual([RULE_IDS.ratingNotChecked]);
});
