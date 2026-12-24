/**
 * @jest-environment node
 *
 * A manufacturer body replaces the generic back box, so it declares its own
 * wall pocket. The box must not clash with the wall it is set in, and anything
 * the pocket can't hold still must.
 */
import {
  asElementId,
  builtinPartType,
  builtinPartTypes,
  DEFAULT_SETTINGS,
  executeCommand,
  wallRecessOf,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { deviceProducts, earlierDeviceProducts } from "../src/library/device-products";

const IN = 25.4;

function apply(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

function product(name: string): PartTypeDefinition {
  return deviceProducts([builtinPartType(`builtin:${name}@1`)!])[0]!.definition;
}

/** Whether the device clashes hard with the wall it is mounted on. */
function clashes(partType: PartTypeDefinition, { thicknessMm = 120, faceOffsetMm = 0 } = {}): boolean {
  let model: ModelState = { modelId: "m", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  model = apply(model, { type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 });
  model = apply(model, {
    type: "create_element", elementId: "wall", kind: "wall", levelId: "l1",
    size: { thicknessMm, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 0, y: 4000 } },
  });
  model = apply(model, {
    type: "place_part", partId: "device", typeId: "type", partType, levelId: "l1", position: { x: 0, y: 1000 }, offsetMm: 500, mark: "D1",
    host: { kind: "wall_face", elementId: "wall", stationMm: 1000, side: 1, faceOffsetMm },
  });
  const engine = new LintEngine();
  engine.build(model, []);
  return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } })
    .some((f) => f.rule === "clash-hard" && f.elementIds.includes(asElementId("device")) && f.elementIds.includes(asElementId("wall")));
}

const SWITCHES_AND_RECEPTACLES = [
  "switch-single-pole", "switch-three-way", "switch-four-way", "switch-dimmer",
  "duplex-receptacle", "gfci-receptacle", "controlled-receptacle", "countertop-receptacle",
  "quad-receptacle", "receptacle-nema-6-20r", "receptacle-twist-lock",
];

describe("manufacturer device wall pockets", () => {
  it.each([...SWITCHES_AND_RECEPTACLES, "hardwired-connection"])("%s sits in its pocket without clashing", (name) => {
    expect(clashes(product(name))).toBe(false);
  });

  it.each([
    ["switch-single-pole", 26.1], ["switch-dimmer", 35.8], ["gfci-receptacle", 26], ["switch-four-way", 22.8], ["receptacle-twist-lock", 42.8],
  ])("%s declares its own body depth, %s mm", (name, depthMm) => {
    expect(wallRecessOf(product(name))?.depthMm).toBe(depthMm);
  });

  it.each(["switch-single-pole", "switch-dimmer", "gfci-receptacle", "duplex-receptacle"])("%s still clashes when a solid reaches past the pocket", (name) => {
    const type = product(name);
    const { widthMm, depthMm, offsetMm } = wallRecessOf(type)!;
    const deeper: PartTypeDefinition = { ...type, geometry: [...type.geometry, { kind: "box", center: [0, -(depthMm + IN) / 2, offsetMm], size: [10, depthMm + IN, 10] }] };
    const wider: PartTypeDefinition = { ...type, geometry: [...type.geometry, { kind: "box", center: [0, -5, offsetMm], size: [widthMm + IN, 10, 10] }] };
    expect(clashes(deeper)).toBe(true);
    expect(clashes(wider)).toBe(true);
  });

  it("still clashes in a wall too thin for the box, or set in from the face", () => {
    expect(clashes(product("switch-single-pole"), { thicknessMm: 25 })).toBe(true);
    expect(clashes(product("switch-single-pole"), { faceOffsetMm: -10 })).toBe(true);
  });

  it("adds no pocket where the generic device has none", () => {
    for (const name of ["ceiling-receptacle", "junction-box-4sq", "equipment-connection-2p", "exterior-wall-pack-led"]) {
      expect(wallRecessOf(product(name))).toBeNull();
    }
  });

  it("publishes each pocketed body as @2 and leaves the pinned @1 as it was", () => {
    const bases = builtinPartTypes();
    const current = deviceProducts(bases).filter((entry) => wallRecessOf(entry.definition));
    const earlier = earlierDeviceProducts(bases);
    expect(earlier).toHaveLength(12);
    expect(earlier.map((e) => e.id)).toEqual(current.map((e) => e.id.replace(/@2$/, "@1")));
    for (const [i, old] of earlier.entries()) {
      expect(current[i]!.id.endsWith("@2")).toBe(true);
      expect(wallRecessOf(old.definition)).toBeNull();
      // The published catalogue serves both, and only @2 is offered for new placements.
      expect(builtinPartType(old.id)!.definition).toEqual(old.definition);
      expect(builtinPartType(current[i]!.id)!.definition).toEqual(current[i]!.definition);
      expect(builtinPartTypes().map((e) => e.id)).not.toContain(old.id);
    }
  });

  it("lets a model that pins @1 take @2 beside it", () => {
    const id = "builtin:duplex-receptacle-leviton-5362-sw";
    let model: ModelState = { modelId: "m", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    model = apply(model, { type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 });
    for (const [n, version] of [[1, "@1"], [2, "@2"]] as const) {
      model = apply(model, { type: "place_part", partId: `d${n}`, typeId: id + version, partType: builtinPartType(id + version)!.definition, levelId: "l1", position: { x: 0, y: n * 1000 }, offsetMm: 500, mark: `D${n}` });
    }
    expect(model.elements[id + "@1"]).toBeDefined();
    expect(model.elements[id + "@2"]).toBeDefined();
  });
});
