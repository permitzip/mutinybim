/** @jest-environment node */
import { evaluateFormSchedule } from "@permitzip/bim-kernel";
import { bindModelPacks, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { KernelCellPlanner } from "../../bim-editor/src/editor/schedules/schedule-planner";
import { kernelScheduleEvaluator } from "../../bim-sync/src/schedules/kernel-evaluator";
import { DOOR_SCHEDULE, HARDWARE_SET_FORM, HARDWARE_SET_KEY, RULE_IDS } from "../src";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall } from "./helpers/model";

const set = openingsSet();
const viewId = "review-door-schedule";
const definition = DOOR_SCHEDULE.item.definition;
const view = { type: "create_view", viewId, name: definition.name, viewType: "schedule", props: { scheduleV2: definition } };
const model = apply(set, emptyModel("review-schedule-edits"), [level, wall("W", 0), door("D", "W"), saveSet("HW-1"), view]);

beforeAll(() => bindModelPacks(model.modelId, set));
afterAll(() => unbindModelPacks(model.modelId));

function scheduleRows(m: typeof model) {
  const result = kernelScheduleEvaluator().open(m, { viewId });
  if (!result.ok) throw new Error(result.message);
  return result.instance.rows();
}

// Kept red on purpose: a host gap, not an add-on bug. The editor's KernelCellPlanner opens the schedule over the
// built-in field registry, outside the model's add-ons (bim-editor schedules/schedule-planner.ts:78). The model
// server's evaluator falls back to the provider registry inside the model's packs (bim-sync
// schedules/kernel-evaluator.ts:108-116). So every provider-field cell the server marks editable is refused in the
// editor. The control test below shows that the add-on's side of the edit works. When the editor is fixed upstream,
// this test passes and `it.failing` reports it: then make it a plain `it`.
it.failing("RED on ec7950a4: the grid must be able to save the hardware-set cell the subscription marks editable", () => {
  const rows = scheduleRows(model);
  const index = rows.elementIds.indexOf("D");
  expect(index).toBeGreaterThanOrEqual(0);
  expect(rows.columns.find((c) => c.id === HARDWARE_SET_KEY)?.writer).toEqual({ scope: "instance" });
  expect(runPackLint(model, set).map((f) => f.rule)).toContain(RULE_IDS.hardwareSetMissing);
  const planner = new KernelCellPlanner({ model: () => model });
  const plan = planner.plan(rows, {
    source: "type", edits: [{ rowKey: rows.rowKeys[index]!, columnId: HARDWARE_SET_KEY, value: "HW-1" }],
  });
  expect(plan.refusals).toEqual([]);
  if (!plan.command) throw new Error("The editor produced no cell edit");
  const after = apply(set, model, [plan.command]);
  expect(scheduleRows(after).values.get(HARDWARE_SET_KEY)?.values[index]).toBe("HW-1");
  expect(runPackLint(after, set).map((f) => f.rule)).not.toContain(RULE_IDS.hardwareSetMissing);
});

// Skipped, with an objection to what it asks for (the finding itself is right and is fixed another way). The door
// schedule shows the stored value exactly (the kernel's pack-parameter reader, fields/pack-parameters.ts:61-68, has
// no trim and no write-time normaliser), so no add-on change can make the cell read "HW-1". This test's first
// expectation, that lint passes a padded value, is the half that was wrong. Lint now agrees with the schedule: a
// padded id matches no saved set and hardware_set_missing says so (hardware-rules.test.ts, "spaces at its ends").
it.skip("RED on ec7950a4: a resolved set must have the same ID in the door schedule and the hardware-set form", () => {
  const after = apply(set, model, [setValues(["D"], { [HARDWARE_SET_KEY]: "  HW-1  " })]);
  expect(runPackLint(after, set).filter((f) => f.rule.startsWith("openings."))).toEqual([]);
  const rows = scheduleRows(after);
  expect(rows.elementIds).toEqual(["D"]);
  const form = withPackSet(set, () => evaluateFormSchedule(after, {
    kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template!,
  }));
  expect(form.grid.rows[0]?.[0]).toBe("HW-1");
  expect(rows.values.get(HARDWARE_SET_KEY)?.values[0]).toBe(form.grid.rows[0]?.[0]);
});
