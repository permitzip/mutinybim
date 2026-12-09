/** @jest-environment node */
import { bindModelPacks, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import { runPackLint } from "@permitzip/bim-pack";
import { KernelCellPlanner } from "../../bim-editor/src/editor/schedules/schedule-planner";
import { kernelScheduleEvaluator } from "../../bim-sync/src/schedules/kernel-evaluator";
import { DOOR_SCHEDULE, HARDWARE_SET_KEY, RULE_IDS } from "../src";
import { apply, door, emptyModel, level, openingsSet, saveSet, wall } from "./helpers/model";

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

// Held red (it.failing) until upstream fixed it: the editor's KernelCellPlanner opened the schedule over the built-in
// field registry, outside the model's add-ons, so every provider-field cell the server marked editable was refused in
// the editor. Upstream #461 ("save editable add-on fields in the grid") fixed it; since the batch 21 merge of main this
// is a plain regression test.
it("fixed upstream (#461): the grid must be able to save the hardware-set cell the subscription marks editable", () => {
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

