/** @jest-environment node */
import { exportIfc } from "@permitzip/bim-ifc";
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { HARDWARE_SET_KEY, RULE_IDS } from "../src";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall } from "./helpers/model";

const set = openingsSet();
const operationKey = "architecture.door_operation";
const base = apply(set, emptyModel("review-pair-enums"), [
  level, wall("W", 0),
  door("D", "W", { [operationKey]: "DOUBLE_DOOR_SINGLE_SWING", [HARDWARE_SET_KEY]: "HW" }, 1800),
  saveSet("HW", { pairHardware: "none" }),
]);
const onDoor = (model: typeof base) => runPackLint(model, set)
  .filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D")).map((f) => f.rule);

it.each([
  "DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_LEFT",
  "DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_RIGHT",
  "DOUBLE_DOOR_LIFTING_VERTICAL",
])("RED on ec7950a4: the pair-hardware check must cover the exported %s operation", (operation) => {
  expect(onDoor(base)).toEqual([RULE_IDS.pairHardwareMissing]);
  const model = apply(set, base, [setValues(["D"], { [operationKey]: operation })]);
  const exported = withPackSet(set, () => exportIfc({
    model, project: { id: "de0624c9-813a-4258-8c46-7208aad935a1", name: "Synthetic enum check", number: "1" },
    timeStamp: "2026-01-01T00:00:00",
  }));
  const occurrence = exported.text.split("\n").find((line) => line.includes("=IFCDOOR("));
  expect(occurrence).toContain(`.${operation}.`);
  expect(onDoor(model)).toEqual([RULE_IDS.pairHardwareMissing]);
});
