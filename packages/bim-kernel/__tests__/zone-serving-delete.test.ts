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

it("refuses a refuse delete of a zone's serving unit and names the zone", () => {
  const model = withZone();
  const result = executeCommand(model, { type: "delete_elements", ids: ["rtu-1"], policy: "refuse" });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code).toBe("has_dependents");
  expect(result.error.elementIds).toContain("zone-a");
  expect(result.error.message).toContain("Zone A");
});

it("keeps the zone and clears its assignment when its serving unit is deleted with cascade", () => {
  const { model, changedIds, summary } = apply(withZone(), { type: "delete_elements", ids: ["rtu-1"], policy: "cascade" });
  expect(model.elements["rtu-1"]).toBeUndefined();
  expect(model.elements["zone-a"]).toMatchObject({ kind: "zone", name: "Zone A" });
  expect(model.elements["zone-a"]).not.toHaveProperty("servedBy");
  expect(changedIds).toContain("zone-a");
  expect(summary).toContain("1 zone no longer names what was deleted");
});

describe("a deleted member space", () => {
  function withSpaceZone(): ModelState {
    const empty: ModelState = { modelId: "zone-space-delete", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    let model = apply(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }).model;
    const square = (x: number) => [{ x, y: 0 }, { x: x + 4000, y: 0 }, { x: x + 4000, y: 4000 }, { x, y: 4000 }];
    model = apply(model, {
      type: "create_space",
      spaces: [
        { spaceId: "s-day", number: "G01", name: "Day room", levelId: "L1", outline: square(0) },
        { spaceId: "s-office", number: "G02", name: "Office", levelId: "L1", outline: square(5000) },
      ],
    }).model;
    return apply(model, { type: "create_zone", zoneId: "zone-h", name: "Heating", purpose: "thermal", spaceIds: ["s-day", "s-office"] }).model;
  }

  it.each(["disconnect", "cascade"] as const)("leaves the zone's member list with %s", (policy) => {
    const { model, changedIds } = apply(withSpaceZone(), { type: "delete_elements", ids: ["s-day"], policy });
    expect(model.elements["s-day"]).toBeUndefined();
    const zone = model.elements["zone-h"];
    expect(zone).toMatchObject({ kind: "zone", spaceIds: ["s-office"] });
    if (zone?.kind === "zone" && zone.bounds?.kind === "spaces") expect(zone.bounds.spaceIds).toEqual(["s-office"]);
    expect(changedIds).toContain("zone-h");
  });

  it("is refused with refuse, naming the zone", () => {
    const result = executeCommand(withSpaceZone(), { type: "delete_elements", ids: ["s-day"], policy: "refuse" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.elementIds).toContain("zone-h");
  });
});
