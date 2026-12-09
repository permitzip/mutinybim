/** @jest-environment node */
import { runPackLint } from "@permitzip/bim-pack";
import { EGRESS_DIRECTION_KEY, HARDWARE_SET_KEY, OCCUPANT_LOAD_KEY, RULE_IDS } from "../src";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, refusal, saveSet, setValues, wall } from "./helpers/model";

const set = openingsSet();
const base = apply(set, emptyModel("synthetic-followup"), [
  level, wall("W", 0, { values: { "arch.fire_resistance": 1 } }),
  door("D", "W", { [OCCUPANT_LOAD_KEY]: 35, [EGRESS_DIRECTION_KEY]: "OUTWARD", "arch.fire_rating": "20 min" }, 800),
]);
const findings = (...commands: unknown[]) => runPackLint(apply(set, base, commands), set)
  .filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D"));

it("RED on 2f44e270: a text load boundary must not silently select a lower exit row", () => {
  const exitRules = (entry: Record<string, unknown>) => findings(saveExitTable(entry))
    .map((f) => f.rule).filter((id) => id.startsWith("openings.exit_")).sort();
  expect(exitRules(TEST_EXIT_TABLE)).toEqual([RULE_IDS.exitClearWidth, RULE_IDS.exitSwingDirection].sort());
  const bad = { ...TEST_EXIT_TABLE, rows: [[1, 777, 0], ["35", 888, 1], [140, 1666, 1]] };
  // Either refusing the save or issuing an inconclusive diagnostic protects this boundary.
  if (refusal(set, base, saveExitTable(bad)) === null) {
    expect(exitRules(bad)).toEqual([RULE_IDS.exitNotChecked]);
  }
});

it("RED on 2f44e270: saved tables limited to another stage must not be reported absent", () => {
  const stage = (currentStageId: string) => ({ type: "set_stage_plan", stageSetId: "default", stageSetVersion: "1", currentStageId });
  const tables = [
    saveTable({ ...TEST_RATING_TABLE, stages: ["occupancy"] }),
    saveExitTable({ ...TEST_EXIT_TABLE, stages: ["occupancy"] }),
  ];
  expect(findings(...tables, stage("occupancy")).map((f) => f.rule).sort()).toEqual(
    [RULE_IDS.doorRatingMismatch, RULE_IDS.exitClearWidth, RULE_IDS.exitSwingDirection].sort(),
  );
  const inactive = findings(...tables, stage("construction_documents"));
  expect(inactive.map((f) => f.rule).sort()).toEqual([RULE_IDS.ratingNotChecked, RULE_IDS.exitNotChecked].sort());
  expect(inactive.map((f) => f.message)).toEqual([expect.stringMatching(/stage|appl/i), expect.stringMatching(/stage|appl/i)]);
});

it("RED on 2f44e270: an unsupported time unit must be refused before the table is saved", () => {
  const table = { ...TEST_RATING_TABLE, columns: [TEST_RATING_TABLE.columns[0], { ...TEST_RATING_TABLE.columns[1], unit: "constructor" }] };
  expect(refusal(set, base, saveTable(TEST_RATING_TABLE))).toBeNull();
  expect(refusal(set, base, saveTable(table))).toEqual(expect.stringContaining("min_door_rating_hr"));
});

it("RED on 2f44e270: a different case spelling must not pass the documented exact hardware ID match", () => {
  const missing = (id: string) => findings(saveSet("HW-1"), setValues(["D"], { [HARDWARE_SET_KEY]: id }))
    .filter((f) => f.rule === RULE_IDS.hardwareSetMissing);
  expect(missing("HW-1")).toHaveLength(0);
  expect(missing("hw-1")).toHaveLength(1);
});

it("RED on 2f44e270: renaming a set must not attach an unresolved padded reference", () => {
  const commands = [saveSet("HW-1"), setValues(["D"], { [HARDWARE_SET_KEY]: " HW-1 " })];
  const unresolved = (...extra: unknown[]) => findings(...commands, ...extra).filter((f) => f.rule === RULE_IDS.hardwareSetMissing);
  expect(unresolved()).toHaveLength(1);
  expect(unresolved(saveSet("HW-2", {}, "HW-1"))).toHaveLength(1);
});
