/** @jest-environment node */
import { builtinPartType, DEFAULT_SETTINGS, executeCommand, type Command, type ModelState } from "../src";

function apply(model: ModelState, command: Command) {
  const result = executeCommand(model, command);
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

function withZone(): ModelState {
  const empty: ModelState = {
    modelId: "zone-delete", revision: 0 as ModelState["revision"],
    elements: {}, connections: [], settings: DEFAULT_SETTINGS,
  };
  const type = builtinPartType("builtin:rtu-5-ton@1");
  if (!type) throw new Error("missing fixture type");
  let model = apply(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }).model;
  for (const [i, id] of ["rtu-1", "rtu-2"].entries()) {
    model = apply(model, {
      type: "place_part", partId: id, typeId: type.id, partType: type.definition,
      levelId: "L1", position: { x: i * 5000, y: 0 }, mark: id,
    }).model;
  }
  return apply(model, {
    type: "create_zone", zoneId: "zone-a", name: "Zone A", purpose: "thermal", servedBy: "rtu-1",
  }).model;
}

it("keeps the zone assignment when a different unit is deleted", () => {
  const { model } = apply(withZone(), { type: "delete_elements", ids: ["rtu-2"], policy: "disconnect" });
  expect(model.elements["rtu-2"]).toBeUndefined();
  expect(model.elements["zone-a"]).toMatchObject({ kind: "zone", servedBy: "rtu-1" });
});

it("clears the zone assignment when its serving unit is deleted with disconnect", () => {
  const { model, changedIds } = apply(withZone(), { type: "delete_elements", ids: ["rtu-1"], policy: "disconnect" });
  expect(model.elements["rtu-1"]).toBeUndefined();
  expect(model.elements["zone-a"]).toMatchObject({ kind: "zone", name: "Zone A" });
  expect(model.elements["zone-a"]).not.toHaveProperty("servedBy");
  expect(changedIds).toContain("zone-a");
});
