/** @jest-environment node */
// Batch 14: edges of the fixes for Dot's independent check of batch 13 (F1, F2, F4, F8). Made-up doors and tables only.
import { runPackLint } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { RULE_IDS } from "../src";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const found = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings.")).map((f) => [f.rule, f.message] as const);
const stage = (currentStageId: string) => ({ type: "set_stage_plan", stageSetId: "default", stageSetVersion: "1", currentStageId });

/** A 45 min door D-1 in a 1 h wall, with a closer and latch, and the given rating table. */
const rated = (table: Record<string, unknown> = TEST_RATING_TABLE, ...more: unknown[]) =>
  apply(set, emptyModel("b14"), [
    level,
    saveTable(table),
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", "arch.fire_rating": "45 min" }),
    ...more,
  ]);

describe("F8: rating rows that disagree anywhere", () => {
  it("in a minutes column, the wall rating is named in hours", () => {
    const columns = [{ key: "wall_rating_hr", label: "Wall", unit: "min" }, { key: "min_door_rating_hr", label: "Door", unit: "min" }];
    const m = rated({ ...TEST_RATING_TABLE, columns, rows: [[60, 36], [180, 75], [180, 90]] });
    expect(found(m)).toStrictEqual([[RULE_IDS.ratingNotChecked, "D-1: fire rating not checked; rating table Test-only rating table: rows for a 3 h wall disagree."]]);
  });

  it("rows within the tolerance of each other agree, wherever they sit", () => {
    expect(found(rated({ ...TEST_RATING_TABLE, rows: [[3, 1.5], [1, 0.6], [3, 1.5 + 0.5e-6]] }))).toStrictEqual([]);
  });

  it("the smallest wall rating that disagrees is named", () => {
    const m = rated({ ...TEST_RATING_TABLE, rows: [[4, 2], [1, 0.6], [4, 3], [3, 1], [3, 2]] });
    expect(found(m).map(([, msg]) => msg)).toStrictEqual(["D-1: fire rating not checked; rating table Test-only rating table: rows for a 3 h wall disagree."]);
  });
});

describe("F2: a stage plan stored but damaged", () => {
  const staged = { ...TEST_RATING_TABLE, stages: ["occupancy"] };

  it("a sound plan still picks its stage's table", () => {
    expect(found(rated(staged, stage("occupancy")))).toStrictEqual([]);
  });

  it.each([
    ["the wrong kind", (plan: Record<string, unknown>) => ({ ...plan, kind: "not_a_stage_plan" })],
    ["no stage list", (plan: Record<string, unknown>) => ({ ...plan, plan: { currentStageId: "occupancy" } })],
    ["a blank current stage", (plan: Record<string, unknown>) => ({ ...plan, plan: { ...(plan.plan as object), currentStageId: "" } })],
  ])("%s can't be read", (_label, damage) => {
    const m = rated(staged, stage("occupancy"));
    const damaged = withElement(m, damage(m.elements.stage_plan as unknown as Record<string, unknown>) as unknown as BimElement);
    expect(found(damaged)).toStrictEqual([[RULE_IDS.ratingNotChecked, expect.stringContaining("current stage can't be read")]]);
  });

  it("with no staged table, a damaged plan can't matter", () => {
    const m = rated(TEST_RATING_TABLE, stage("occupancy"));
    const plan = m.elements.stage_plan as unknown as Record<string, unknown>;
    expect(found(withElement(m, { ...plan, plan: 42 } as unknown as BimElement))).toStrictEqual([]);
  });
});

describe("F4 and F1: pair operations by name, one claim per rule", () => {
  const withOp = (operation: string, pairHardware: string) =>
    apply(set, emptyModel("b14-pair"), [
      level,
      wall("W-1", 0),
      door("D-1", "W-1", { "architecture.door_operation": operation, "openings.hardware_set": "HW-1" }, 1800),
      saveSet("HW-1", { pairHardware }),
    ]);

  it.each(["DOUBLE_DOOR_SINGLE_SWING", "DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_LEFT", "DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_RIGHT", "DOUBLE_DOOR_DOUBLE_SWING", "DOUBLE_DOOR_SLIDING", "DOUBLE_DOOR_FOLDING", "DOUBLE_DOOR_LIFTING_VERTICAL"])(
    "%s is a pair",
    (op) => {
      expect(found(withOp(op, "none")).map(([r]) => r)).toStrictEqual([RULE_IDS.pairHardwareMissing]);
      expect(found(withOp(op, "coordinator"))).toStrictEqual([]);
    },
  );

  it("a lower-case IFC name still reads, as before", () => {
    expect(found(withOp("double_door_sliding", "none")).map(([r]) => r)).toStrictEqual([RULE_IDS.pairHardwareMissing]);
  });

  it("each direction is its own rule, so the finding ids differ for the same door and set", () => {
    const pair = runPackLint(withOp("DOUBLE_DOOR_SLIDING", "none"), set).find((f) => f.rule.startsWith("openings."))!;
    const single = runPackLint(apply(set, withOp("DOUBLE_DOOR_SLIDING", "none"), [setValues(["D-1"], { "architecture.door_operation": "SLIDING_TO_LEFT" }), saveSet("HW-1", { pairHardware: "coordinator" }, "HW-1")]), set).find((f) => f.rule.startsWith("openings."))!;
    expect([pair.rule, single.rule]).toStrictEqual([RULE_IDS.pairHardwareMissing, RULE_IDS.pairHardwareOnSingle]);
    expect(pair.elementIds).toStrictEqual(single.elementIds);
    expect(pair.id).not.toBe(single.id);
  });
});
