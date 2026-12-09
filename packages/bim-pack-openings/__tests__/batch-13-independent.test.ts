/** @jest-environment node */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { currentStageIdOf } from "@permitzip/bim-kernel/lifecycle";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { saveExitTable, TEST_EXIT_TABLE } from "./fixtures/exit-table";
import { saveTable, TEST_RATING_TABLE } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, refusal, saveSet, setValues, wall, withElement } from "./helpers/model";

jest.mock("@permitzip/bim-kernel/lifecycle", () => {
  const actual = jest.requireActual("@permitzip/bim-kernel/lifecycle");
  return { ...actual, currentStageIdOf: jest.fn(actual.currentStageIdOf) };
});

const packs = openingsSet();
const realStageIdOf = jest.requireActual("@permitzip/bim-kernel/lifecycle").currentStageIdOf as typeof currentStageIdOf;
afterEach(() => jest.mocked(currentStageIdOf).mockImplementation(realStageIdOf));
const doorId = "D-1";
const rated = "openings.door_rating_mismatch";
const width = "openings.exit_clear_width";
const ratingNotChecked = "openings.rating_not_checked";
const exitNotChecked = "openings.exit_not_checked";
const operationNotChecked = "openings.door_operation_not_checked";
// Batch 14: hardware_operation_mismatch split one claim per rule (F1); both halves are named here.
const pairMissing = "openings.pair_hardware_missing";
const pairOnSingle = "openings.pair_hardware_on_single_leaf";
const stage = (currentStageId: string) => ({
  type: "set_stage_plan", stageSetId: "default", stageSetVersion: "1", currentStageId,
});
const editDoor = (values: Record<string, unknown>) => setValues([doorId], values);

function model(values: Record<string, unknown>, ...commands: unknown[]): ModelState {
  return apply(packs, emptyModel("opens-b13-synthetic"), [
    level,
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    door(doorId, "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", "arch.fire_rating": "45 min", ...values }),
    ...commands,
  ]);
}

function findings(m: ModelState, rule?: string) {
  return runPackLint(m, packs).filter((f) => f.rule.startsWith("openings.") && (!rule || f.rule === rule));
}

function visible(m: ModelState, accepted: string, rule: string) {
  return withPackSet(packs, () => {
    const engine = new LintEngine();
    engine.build(m);
    return engine.check({ config: DEFAULT_LINT_CONFIG, accepted: new Set([accepted]) }).filter((f) => f.rule === rule);
  });
}

function onlyFinding(m: ModelState, rule: string) {
  const found = findings(m, rule);
  expect(found).toHaveLength(1);
  return found[0]!;
}

function storedDoor(m: ModelState, fields: Record<string, unknown>) {
  return withElement(m, { ...m.elements[doorId], ...fields } as BimElement);
}

function savedRows(m: ModelState, type: string, rows: readonly (readonly unknown[])[]) {
  const record = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === type);
  if (!record || record.kind !== "service_catalog") throw new Error(`Missing synthetic table ${type}`);
  return withElement(m, { ...record, entry: { ...record.entry, rows } } as BimElement);
}

const ratingTable = (rows: readonly (readonly number[])[]) => ({ ...TEST_RATING_TABLE, rows });
const exitValues = { "openings.occupant_load": 12, "openings.egress_direction": "INWARD" };
const readme = () => readFileSync(join(__dirname, "../README.md"), "utf8");

describe("Batch 13 independent verification", () => {
  it("F1 keeps a different closing defect visible after accepting the first", () => {
    const before = model({ "openings.hardware_set": "A" }, saveTable(), saveSet("A", { closingDevice: "none" }));
    const after = apply(packs, before, [saveSet("A", { latching: "none" }, "A")]);
    const first = findings(before).filter((f) => f.rule.startsWith("openings.rated_door_"));
    const second = findings(after).filter((f) => f.rule.startsWith("openings.rated_door_"));
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(visible(before, first[0]!.id, first[0]!.rule)).toEqual([]);
    expect(visible(after, first[0]!.id, second[0]!.rule)).toEqual(second);
  });

  it("F1 keeps a hardware finding visible after switching to a different set record", () => {
    const before = model(
      { "openings.hardware_set": "A" },
      saveTable(), saveSet("A", { pairHardware: "coordinator" }), saveSet("B", { pairHardware: "coordinator" }),
    );
    const after = apply(packs, before, [editDoor({ "openings.hardware_set": "B" })]);
    const first = onlyFinding(before, pairOnSingle);
    expect(visible(after, first.id, pairOnSingle)).toEqual([onlyFinding(after, pairOnSingle)]);
  });

  it("F1 keeps a rating finding visible after a stage switch selects a different table record", () => {
    const before = model(
      { "arch.fire_rating": "30 min" },
      stage("construction_documents"),
      saveTable({ ...ratingTable([[1, 0.7]]), stages: ["construction_documents"] }),
      saveTable({ ...ratingTable([[1, 0.9]]), id: "late-table", stages: ["occupancy"] }),
    );
    const after = apply(packs, before, [stage("occupancy")]);
    const first = onlyFinding(before, rated);
    const second = onlyFinding(after, rated);
    expect(second.message).not.toBe(first.message);
    expect(visible(after, first.id, rated)).toEqual([second]);
  });

  // Batch 14: was "still shares acceptance"; the two directions are now two rules, so the second is a new finding.
  it("F1 an in-place hardware record edit no longer shares acceptance across opposite leaf defects", () => {
    const before = model(
      { "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING", "openings.hardware_set": "A" },
      saveTable(), saveSet("A"),
    );
    const after = apply(packs, before, [
      editDoor({ "architecture.door_operation": "SINGLE_SWING_LEFT" }),
      saveSet("A", { pairHardware: "coordinator" }, "A"),
    ]);
    const first = onlyFinding(before, pairMissing);
    const second = onlyFinding(after, pairOnSingle);
    expect(first.message).toMatch(/no pair hardware/);
    expect(second.message).toMatch(/pair hardware coordinator.*on a single-leaf door/);
    expect(second.id).not.toBe(first.id);
    expect(findings(after, pairMissing)).toEqual([]);
    expect(visible(after, first.id, pairOnSingle)).toEqual([second]);
  });

  // Batch 14: still open, held for the engine (OPENINGS-S1/ENGINE-ASK-ACCEPTANCE-FINGERPRINT.md). Same claim, door and
  // record with a different number keeps its id; only an evidence fingerprint the host keeps would tell them apart.
  it("F1 a stage switch with the same edited table record still shares acceptance", () => {
    const entry = { ...ratingTable([[1, 0.7]]), stages: ["construction_documents", "occupancy"] };
    const before = model({ "arch.fire_rating": "30 min" }, stage("construction_documents"), saveTable(entry));
    const after = apply(packs, before, [
      stage("occupancy"), saveTable({ ...entry, rows: [[1, 0.9]] }, entry.id),
    ]);
    const first = onlyFinding(before, rated);
    const second = onlyFinding(after, rated);
    expect(second.message).not.toBe(first.message);
    expect(second.id).toBe(first.id);
    expect(visible(after, first.id, rated)).toEqual([]);
  });

  it("F2 reports an unreadable stage for both scoped tables when the reader throws", () => {
    const stages = ["occupancy"];
    const m = model(exitValues,
      saveTable({ ...TEST_RATING_TABLE, stages }),
      saveExitTable({ ...TEST_EXIT_TABLE, stages }),
    );
    jest.mocked(currentStageIdOf).mockImplementation(() => { throw new Error("synthetic stage read failure"); });
    expect(findings(m).map((f) => [f.rule, f.message])).toEqual([
      [exitNotChecked, expect.stringContaining("current stage can't be read")],
      [ratingNotChecked, expect.stringContaining("current stage can't be read")],
    ]);
  });

  // Batch 14: was "still selects the default-stage tables"; a damaged stored plan is now a stage that can't be read.
  it("F2 a malformed stored stage plan stops both scoped checks as an unreadable stage", () => {
    const firstStage = withPackSet(packs, () => currentStageIdOf({}));
    expect(firstStage).toEqual(expect.any(String));
    const stages = [firstStage!];
    const before = model(exitValues, stage("occupancy"),
      saveTable({ ...TEST_RATING_TABLE, stages }),
      saveExitTable({ ...TEST_EXIT_TABLE, stages }),
    );
    expect(onlyFinding(before, ratingNotChecked).message).toMatch(/at stage occupancy/);
    expect(onlyFinding(before, exitNotChecked).message).toMatch(/at stage occupancy/);
    const plan = before.elements.stage_plan!;
    const damaged = withElement(before, { ...plan, plan: { stageSet: { id: "default", version: "1" }, currentStageId: 42 } } as unknown as BimElement);
    expect(withPackSet(packs, () => currentStageIdOf(damaged.elements))).toBe(firstStage);
    expect(findings(damaged).map((f) => [f.rule, f.message])).toEqual([
      [exitNotChecked, expect.stringContaining("current stage can't be read")],
      [ratingNotChecked, expect.stringContaining("current stage can't be read")],
    ]);
  });

  it("F3 gives all six permutations of disagreeing rating rows the same result", () => {
    const a = [1, 0.75], b = [1, 0.7500008], c = [1, 0.7500016];
    const orders = [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
    const outcomes = orders.map((rows) => findings(model({}, saveTable(ratingTable(rows)))).map((f) => [f.rule, f.message]));
    for (const outcome of outcomes) {
      expect(outcome).toEqual([[ratingNotChecked, expect.stringContaining("rows for a 1 h wall disagree")]]);
    }
  });

  it("F3 uses the largest agreeing minimum in either order", () => {
    const a = [1, 0.7500006], b = [1, 0.7500014];
    for (const rows of [[a, b], [b, a]]) {
      expect(findings(model({}, saveTable(ratingTable(rows)))).map((f) => f.rule)).toEqual([rated]);
    }
  });

  it.each([42, "SYNTHETIC_UNKNOWN"])("F4 reports skipped leaf checks for operation %p", (value) => {
    const original = model({ "openings.hardware_set": "A" }, saveTable(), saveSet("A", { pairHardware: "coordinator" }));
    const doorValues = (original.elements[doorId] as { values: Record<string, unknown> }).values;
    const m = storedDoor(original, { values: { ...doorValues, "architecture.door_operation": value } });
    const expected = typeof value === "number" ? "isn't text" : "doesn't say how many leaves";
    expect(onlyFinding(m, operationNotChecked).message).toContain(expected);
    expect(findings(m, pairMissing)).toEqual([]);
    expect(findings(m, pairOnSingle)).toEqual([]);
  });

  // Batch 14: was "still gets pair geometry"; pairs are now the seven IFC names, so a made-up one says so.
  it("F4 an unrecognized operation with a pair prefix reports skipped leaf checks", () => {
    const m = model(
      { "architecture.door_operation": "DOUBLE_DOOR_SYNTHETIC_UNKNOWN", "openings.hardware_set": "A" },
      saveTable(), saveSet("A"),
    );
    expect(onlyFinding(m, operationNotChecked).message).toContain("doesn't say how many leaves");
    expect(findings(m, pairMissing)).toEqual([]);
    expect(findings(m, pairOnSingle)).toEqual([]);
  });

  it("F5 saves an impossible minimum, flags the kind maximum, then flags the authored minimum as implausible", () => {
    const m = model({ "arch.fire_rating": "4 h" }, saveTable(ratingTable([[1, 5]])));
    expect(onlyFinding(m, rated).message).toMatch(/rated 4-hour, below the 5-hour/);
    const after = apply(packs, m, [editDoor({ "arch.fire_rating": "5 h" })]);
    expect(findings(after, rated)).toEqual([]);
    expect(onlyFinding(after, "openings.door_rating_unreadable").message).toMatch(/reads as 5 hours/);
  });

  it("F5 documents the impossible-minimum behavior", () => {
    expect(readme()).toMatch(/A table no door can meet[\s\S]*door_rating_mismatch[\s\S]*door_rating_unreadable/);
  });

  it.each([Number.NaN, "900", 0])("F6 gives stored nominal width %p an unreadable outcome", (value) => {
    const m = storedDoor(model(exitValues, saveTable(), saveExitTable()), { width: value });
    expect(onlyFinding(m, exitNotChecked).message).toMatch(/width .* isn't a length above 0/);
    expect(findings(m, width)).toEqual([]);
  });

  it("F7 applies the one-millionth tolerance to width, door rating and wall-row matching", () => {
    const exit = model(exitValues, saveTable(), saveExitTable({ ...TEST_EXIT_TABLE, rows: [[1, 900, 0]] }));
    expect(findings(storedDoor(exit, { width: 900 - 0.5e-6 }), width)).toEqual([]);
    expect(findings(storedDoor(exit, { width: 900 - 1.5e-6 }), width)).toHaveLength(1);
    expect(findings(model({}, saveTable(ratingTable([[1, 0.75 + 0.5e-6]]))), rated)).toEqual([]);
    expect(findings(model({}, saveTable(ratingTable([[1, 0.75 + 1.5e-6]]))), rated)).toHaveLength(1);
    expect(findings(model({}, saveTable(ratingTable([[1 + 0.5e-6, 0.8]]))), rated)).toHaveLength(1);
    expect(onlyFinding(model({}, saveTable(ratingTable([[1 + 1.5e-6, 0.8]]))), ratingNotChecked).message).toMatch(/has no row/);
  });

  it("F7 documents the tolerance and its two units", () => {
    expect(readme()).toMatch(/Tolerances\.\*\* Comparisons allow 0\.000001/);
    expect(readme()).toContain("0.000001 mm");
    expect(readme()).toContain("0.000001 h");
  });

  it("F8 refuses invalid cells at save and when reading unused rows in stored tables", () => {
    const m = model(exitValues, saveTable(), saveExitTable());
    const ratingRows = [[1, 0.6], [3, -1]];
    const exitRows = [[1, 777, 0], [900, 901, 2]];
    const attempts = [
      refusal(packs, m, saveTable(ratingTable(ratingRows))),
      refusal(packs, m, saveExitTable({ ...TEST_EXIT_TABLE, rows: exitRows })),
    ];
    const replay = savedRows(savedRows(m, TEST_RATING_TABLE.type, ratingRows), TEST_EXIT_TABLE.type, exitRows);
    expect({
      attempts,
      diagnoses: findings(replay).map((f) => [f.rule, f.message]),
    }).toEqual({
      attempts: [
        expect.stringContaining("min_door_rating_hr"),
        expect.stringContaining("swing_with_egress"),
      ],
      diagnoses: expect.arrayContaining([
        [ratingNotChecked, expect.stringContaining("min_door_rating_hr")],
        [exitNotChecked, expect.stringContaining("swing_with_egress")],
      ]),
    });
    expect(findings(replay, rated)).toEqual([]);
    expect(findings(replay, width)).toEqual([]);
  });

  // Batch 14: was "still accepted until a wall matches it"; rows that disagree anywhere stop the check for every door.
  it("F8 a conflicting unused rating group stops the check before any wall matches it", () => {
    const m = model({}, saveTable(ratingTable([[1, 0.6], [3, 1.25], [3, 1.5]])));
    expect(findings(m).map((f) => [f.rule, f.message])).toEqual([[ratingNotChecked, expect.stringContaining("rows for a 3 h wall disagree")]]);
    const wallElement = m.elements["W-1"]!;
    const matched = withElement(m, { ...wallElement, values: { "arch.fire_resistance": 3 } } as BimElement);
    expect(onlyFinding(matched, ratingNotChecked).message).toMatch(/rows for a 3 h wall disagree/);
  });

  // Batch 14: was "still checked at lookup rather than at save"; a missing required column is now refused at save, and a
  // table stored past the save check is still diagnosed when it is read.
  it("F8 required columns are refused at save and diagnosed in stored tables", () => {
    const rating = { ...TEST_RATING_TABLE, columns: TEST_RATING_TABLE.columns.slice(0, 1), rows: [[1]] };
    const exit = { ...TEST_EXIT_TABLE, columns: TEST_EXIT_TABLE.columns.slice(0, 2), rows: [[1, 777]] };
    const base = model(exitValues, saveTable(), saveExitTable());
    expect(refusal(packs, base, saveTable(rating, TEST_RATING_TABLE.id))).toEqual(expect.stringContaining("no min_door_rating_hr column"));
    expect(refusal(packs, base, { ...saveExitTable(exit), replaces: TEST_EXIT_TABLE.id })).toEqual(expect.stringContaining("no swing_with_egress column"));
    const stored = (m: ModelState, type: string, entry: Record<string, unknown>) => {
      const record = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === type)!;
      return withElement(m, { ...record, entry: { ...(record as { entry: object }).entry, ...entry } } as BimElement);
    };
    const m = stored(stored(base, TEST_RATING_TABLE.type, rating), TEST_EXIT_TABLE.type, exit);
    expect(onlyFinding(m, ratingNotChecked).message).toContain("min_door_rating_hr");
    expect(onlyFinding(m, exitNotChecked).message).toContain("swing_with_egress");
  });

  it("twin replay rejects separated conflicting exit rows regardless of which row would be picked", () => {
    const early = [1, 700, 0];
    const gap = Array.from({ length: 64 }, (_, i) => [11 + i, 710, 0]);
    const anchor = [80, 850, 0];
    const late = [500, 899, 0];
    const columns = [
      ...TEST_EXIT_TABLE.columns,
      { key: "clear_width_deduction_mm", label: "Test deduction", unit: "mm" },
    ];
    const conflicts = [[80, 851, 0, 0], [80, 850, 1, 0], [80, 850, 0, 1]];
    for (const load of [5, 80, 510]) {
      for (const other of conflicts) {
        const rows = [...[early, anchor, ...gap, late].map((row) => [...row, 0]), other];
        for (const order of [rows, [...rows].reverse()]) {
          const m = model(
            { ...exitValues, "openings.occupant_load": load },
            saveTable(),
            saveExitTable({ ...TEST_EXIT_TABLE, columns, rows: order }),
          );
          expect(onlyFinding(m, exitNotChecked).message).toMatch(/rows from 80 occupants disagree/);
          expect(findings(m, width)).toEqual([]);
        }
      }
    }
    const identical = model(exitValues, saveTable(), saveExitTable({ ...TEST_EXIT_TABLE, rows: [early, anchor, ...gap, late, anchor] }));
    expect(findings(identical)).toEqual([]);
  });
});
