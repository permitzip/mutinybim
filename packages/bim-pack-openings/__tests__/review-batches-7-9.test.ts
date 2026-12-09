/** @jest-environment node */
import { evaluateFormSchedule, type BimElement } from "@permitzip/bim-kernel";
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { HARDWARE_SET_FORM, RULE_IDS } from "../src";
import { saveExitTable, withDeduction } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, saveSet, wall, withElement } from "./helpers/model";

const set = openingsSet();
const empty = emptyModel("synthetic-review-7-9");
const form = { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! };

// Batch 12 merge note: EGRESS RESTRAINTS joined the form before the lock columns, so MECHANICAL LOCK is now column 11.
// Batch 13 merge note: the closing-leaf claim is its own rule (rated_door_leaf_closing), and its finding names the
// set's record beside the door (P5 F1), so the expected ids gained the record.
it.each([
  ["closingLeaves", "each_leaf", 3],
  ["mechanicalLock", "one_operation", 11],
] as const)("RED on 2db59ed4: stored unreadable %s must look different from its valid choice", (key, valid, column) => {
  const model = apply(set, empty, [
    level, wall("W", 0), door("D", "W", { "openings.hardware_set": "S" }), saveSet("S", { [key]: valid }),
  ]);
  const record = Object.values(model.elements).find((el) => el.kind === "service_catalog");
  if (record?.kind !== "service_catalog") throw new Error("Missing synthetic catalog record");
  const cell = (m: typeof model) => withPackSet(set, () => evaluateFormSchedule(m, form)).grid.rows[0]![column];
  expect(cell(model)).toBe(valid);
  const damaged = withElement(model, { ...record, entry: { ...record.entry, [key]: valid + " " } } as BimElement);
  expect(runPackLint(damaged, set).map((f) => f.rule)).toContain(RULE_IDS.hardwareSetMissing);
  expect(cell(damaged)).not.toBe(valid);
});

it("RED on 2db59ed4: long legal identifiers must leave the observed closing-leaf condition visible", () => {
  const id = "S".repeat(40);
  const m = apply(set, empty, [
    level, wall("W", 0, { values: { "arch.fire_resistance": 1 } }),
    saveSet(id, { closingLeaves: "active_leaf_only", pairHardware: "coordinator" }),
    { ...door("D", "W", { "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING", "openings.hardware_set": id }), mark: "D".repeat(40) },
  ]);
  const hits = runPackLint(m, set).filter((f) => f.rule === RULE_IDS.leafClosing);
  expect(hits.map((f) => f.elementIds)).toStrictEqual([["D", recordIdOf("openings.hardware_set", id)].sort()]);
  expect(hits[0]!.message).toMatch(/active leaf|other leaf|inactive leaf/i);
});

const fixture = (table: Record<string, unknown>, width: number) => apply(set, { ...empty, settings: { ...empty.settings, unitSystem: "metric" } }, [
  level, wall("W", 0), saveExitTable(table),
  door("D", "W", { "openings.occupant_load": 60, "openings.egress_direction": "INWARD" }, width),
]);

it("RED on 2db59ed4: permuting the same three deduction rows must preserve the exit decision", () => {
  const rows = [[35, 888, 1, 0], [35.0000008, 888, 1, 50], [35.0000016, 888, 1, 0]];
  const rules = (ordered: number[][]) => runPackLint(fixture({ ...withDeduction(), rows: ordered }, 900), set)
    .filter((f) => f.rule.startsWith("openings.exit_")).map((f) => f.rule);
  expect(rules([rows[1]!])).toStrictEqual([RULE_IDS.exitClearWidth]);
  expect(rules(rows)).toStrictEqual(rules([...rows].reverse()));
});

it("RED on 2db59ed4: a deduction just over the passing boundary must explain the displayed shortfall", () => {
  const widths = (width: number) => runPackLint(fixture(withDeduction(), width), set).filter((f) => f.rule === RULE_IDS.exitClearWidth);
  expect(widths(925)).toHaveLength(0);
  const hits = widths(924.9);
  expect(hits).toHaveLength(1);
  expect(hits[0]!.message).not.toMatch(/888 mm clear .*under the 888 mm/);
});
