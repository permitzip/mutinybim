/**
 * @jest-environment node
 *
 * Piles and pile caps (idea bank #78). A pile cap (`struct.pile_cap`) is a
 * footing of its own class, IfcFooting PILE_CAP, with the pad footing's
 * thickness and block body. A pile (`struct.pile`, any component in the
 * "pile" category) is IfcPile, with a length (`struct.pile_length_mm`) and a
 * round body that runs down from its top by that length, 20 ft when none is
 * given. 3D views and sections draw both from the class bodies here.
 *
 * Fails on main: neither class, the length parameter nor either body existed.
 */
import { DEFAULT_SETTINGS, classSolidsOf, executeCommand, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activeClassRegistry, buildClassIndex } from "@permitzip/bim-kernel/registry";
import { DEFAULT_PILE_LENGTH_MM, STRUCT_CLASSES, STRUCT_PARAMETER_SET, STRUCTURAL_BODIES, STRUCTURAL_CLASSES } from "../src";

const FT = 304.8;
const IN = 25.4;

function run(commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let model: ModelState = { modelId: "piles", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const command of commands) {
        const res = executeCommand(model, command);
        if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`);
        model = { ...res.model, revision: (model.revision + 1) as Revision };
      }
      return model;
    },
  );
}

/** Level 1 at 10 ft; a 7 ft pile cap 3 ft deep, its top 8 in. down; a 40 ft pile, and one with no length or class. */
const model = run([
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 10 * FT },
  { type: "create_element", elementId: "pc-1", levelId: "L1", kind: "component", category: "footing", classId: "struct.pile_cap", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: -8 * IN, size: { widthMm: 7 * FT, depthMm: 7 * FT }, values: { "struct.footing_thickness_mm": 36 * IN } },
  { type: "create_element", elementId: "p-1", levelId: "L1", kind: "component", category: "pile", classId: "struct.pile", placement: { kind: "point", position: { x: 2 * FT, y: -2 * FT } }, baseOffsetMm: -38 * IN, size: { widthMm: 16 * IN, depthMm: 16 * IN }, values: { "struct.pile_length_mm": 40 * FT } },
  { type: "create_element", elementId: "p-2", levelId: "L1", kind: "component", category: "pile", placement: { kind: "point", position: { x: -2 * FT, y: 2 * FT } }, baseOffsetMm: -38 * IN, size: { widthMm: 16 * IN, depthMm: 16 * IN } },
]);

const el = (id: string): BimElement => {
  const e = model.elements[id];
  if (!e) throw new Error(`${id} missing`);
  return e;
};

/** The one prism a record's class body builds, as its plan extent and heights. */
function prismOf(id: string) {
  const parts = classSolidsOf(el(id), { elements: model.elements, floorMm: 10 * FT }, activeClassRegistry());
  expect(parts).toHaveLength(1);
  const shape = parts?.[0]?.shape;
  if (shape?.form !== "prism") throw new Error(`${id}: no prism`);
  const xs = shape.outline.map((p) => p.x);
  const ys = shape.outline.map((p) => p.y);
  return { z0: shape.z0, z1: shape.z1, width: Math.max(...xs) - Math.min(...xs), depth: Math.max(...ys) - Math.min(...ys), outline: shape.outline };
}

describe("piles and pile caps", () => {
  it("declares a pile cap footing, a pile class and a pile length, each with its IFC entity", () => {
    expect(STRUCT_CLASSES.find((c) => c.id === "struct.pile_cap")).toMatchObject({ parent: "struct.footing", ifc: { entity: "IfcFooting", predefinedType: "PILE_CAP" } });
    expect(STRUCTURAL_CLASSES.find((c) => c.id === "struct.pile")).toMatchObject({ ifc: { entity: "IfcPile" }, recognize: { elementKinds: ["component"] } });
    const length = STRUCT_PARAMETER_SET.parameters.find((p) => p.key === "struct.pile_length_mm");
    expect(length).toMatchObject({ classes: ["struct.pile"], kind: "length", unit: "mm", ifc: { pset: "MutinyBIM_Structural", property: "PileLength" } });
    const thickness = STRUCT_PARAMETER_SET.parameters.find((p) => p.key === "struct.footing_thickness_mm");
    expect(thickness?.classes).toEqual(expect.arrayContaining(["struct.footing_pad", "struct.pile_cap"]));
    expect(STRUCTURAL_BODIES.map((b) => b.classId)).toEqual(expect.arrayContaining(["struct.pile_cap", "struct.pile"]));
  });

  it("puts a pile cap in the footings, and a component in the pile category in the piles", () => {
    const registry = activeClassRegistry();
    const index = buildClassIndex(registry, model);
    expect(registry.ancestors("struct.pile_cap")).toEqual(expect.arrayContaining(["struct.pile_cap", "struct.footing"]));
    expect(index.classesOf(el("pc-1").id)).toEqual(expect.arrayContaining(["struct.pile_cap", "struct.footing"]));
    expect(index.classesOf(el("p-1").id)).toContain("struct.pile");
    expect(index.classesOf(el("p-2").id)).toContain("struct.pile");
  });

  it("draws a pile cap as a block from its top down by its thickness", () => {
    const cap = prismOf("pc-1");
    expect(cap.z1).toBeCloseTo(10 * FT - 8 * IN, 6);
    expect(cap.z0).toBeCloseTo(10 * FT - 8 * IN - 36 * IN, 6);
    expect(cap.width).toBeCloseTo(7 * FT, 6);
    expect(cap.depth).toBeCloseTo(7 * FT, 6);
  });

  it("draws a pile as a round shaft of its width, from its top down by its length", () => {
    const pile = prismOf("p-1");
    expect(pile.z1).toBeCloseTo(10 * FT - 38 * IN, 6);
    expect(pile.z0).toBeCloseTo(10 * FT - 38 * IN - 40 * FT, 6);
    // Every corner of the outline is on the circle around its point.
    for (const p of pile.outline) expect(Math.hypot(p.x - 2 * FT, p.y + 2 * FT)).toBeCloseTo(8 * IN, 6);
    expect(pile.outline.length).toBeGreaterThanOrEqual(16);
  });

  it("gives a pile with no length 20 ft", () => {
    expect(DEFAULT_PILE_LENGTH_MM).toBeCloseTo(20 * FT, 6);
    const pile = prismOf("p-2");
    expect(pile.z1 - pile.z0).toBeCloseTo(20 * FT, 6);
  });
});
