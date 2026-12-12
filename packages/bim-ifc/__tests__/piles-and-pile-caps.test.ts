/**
 * @jest-environment node
 *
 * Piles and pile caps (idea bank #78). A pile cap is written as an IfcFooting
 * of type PILE_CAP with the block a pad footing gets, and a pile as an IfcPile
 * whose body is a round shaft of its width, running down from its top by its
 * length (20 ft when it has none), with the length in MutinyBIM_Structural.
 * Showcase column D3-DC (Building B) stands on one, over four piles.
 *
 * Fails on main: neither class existed, so a pile cap or a pile could not be
 * made, and a component in the "pile" category was a proxy with no body.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import type { ModelState } from "@permitzip/bim-kernel";
import { danglingReferences, type ReadEntity, type StepFile } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exported, num, ofType, ref, refs, text } from "./a13a-ifc-support";

const FT = 304.8;
const IN = 25.4;

/** A 7 ft pile cap 3 ft deep, its top 8 in. under Level 1, on a 40 ft pile and a pile with no length given. */
function foundation(): ModelState {
  const m = twoLevels("piles-and-pile-caps");
  m.ok({ type: "create_element", elementId: "pc-1", levelId: "L1", kind: "component", category: "footing", classId: "struct.pile_cap", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(7 * FT), depthMm: Math.round(7 * FT) }, values: { mark: "PC1", "struct.footing_thickness_mm": Math.round(36 * IN) } });
  m.ok({ type: "create_element", elementId: "p-1", levelId: "L1", kind: "component", category: "pile", classId: "struct.pile", placement: { kind: "point", position: { x: -600, y: -600 } }, baseOffsetMm: -Math.round(38 * IN), size: { widthMm: Math.round(16 * IN), depthMm: Math.round(16 * IN) }, values: { mark: "P1", "struct.pile_length_mm": Math.round(40 * FT) } });
  // No class given: the "pile" category is enough for it to be a pile.
  m.ok({ type: "create_element", elementId: "p-2", levelId: "L1", kind: "component", category: "pile", placement: { kind: "point", position: { x: 600, y: 600 } }, baseOffsetMm: -Math.round(38 * IN), size: { widthMm: Math.round(16 * IN), depthMm: Math.round(16 * IN) }, values: { mark: "P2" } });
  return m.head;
}

const productNamed = (file: StepFile, type: string, name: string): ReadEntity => {
  const found = ofType(file, type).find((e) => text(e, 2) === name);
  if (!found) throw new Error(`no ${type} named ${name}`);
  return found;
};

/** The one extruded solid in a product's body. */
function extrusionOf(file: StepFile, product: ReadEntity): ReadEntity {
  const shape = file.entities.get(ref(product, 6)) as ReadEntity;
  const [rep] = refs(shape, 2).map((id) => file.entities.get(id) as ReadEntity);
  const items = refs(rep as ReadEntity, 3).map((id) => file.entities.get(id) as ReadEntity);
  expect(items.map((i) => i.type)).toEqual(["IFCEXTRUDEDAREASOLID"]);
  return items[0] as ReadEntity;
}

/** The height of a product's placement above its storey. */
function placementZ(file: StepFile, product: ReadEntity): number | null {
  const local = file.entities.get(ref(product, 5)) as ReadEntity;
  const axis = file.entities.get(ref(local, 1)) as ReadEntity;
  const point = file.entities.get(ref(axis, 0)) as ReadEntity;
  const coords = point.args[0];
  const z = coords?.kind === "list" ? coords.items[2] : undefined;
  return z?.kind === "number" ? z.value : null;
}

/** A single value property of a product, by property set and name. */
function propertyOf(file: StepFile, product: ReadEntity, pset: string, name: string): number | null {
  for (const rel of ofType(file, "IFCRELDEFINESBYPROPERTIES")) {
    if (!refs(rel, 4).includes(product.id)) continue;
    const set = file.entities.get(ref(rel, 5)) as ReadEntity;
    if (set.type !== "IFCPROPERTYSET" || text(set, 2) !== pset) continue;
    for (const id of refs(set, 4)) {
      const prop = file.entities.get(id) as ReadEntity;
      if (prop.type !== "IFCPROPERTYSINGLEVALUE" || text(prop, 0) !== name) continue;
      const value = prop.args[2];
      if (value?.kind === "typed" && value.value.kind === "number") return value.value.value;
    }
  }
  return null;
}

describe("exportIfc: piles and pile caps", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  it("writes a pile cap as an IfcFooting of type PILE_CAP with its block below its top", () => {
    const { file } = exported(foundation());
    expect(danglingReferences(file)).toEqual([]);
    const cap = productNamed(file, "IFCFOOTING", "PC1");
    expect(text(cap, 8)).toBe("PILE_CAP");
    expect(placementZ(file, cap)).toBeCloseTo(-Math.round(8 * IN), 3);
    const solid = extrusionOf(file, cap);
    expect(num(solid, 3)).toBeCloseTo(Math.round(36 * IN), 3);
  });

  it("writes each pile as an IfcPile: a round shaft of its width, down from its top by its length", () => {
    const { file } = exported(foundation());
    expect(ofType(file, "IFCPILE")).toHaveLength(2);
    for (const [mark, lengthMm] of [["P1", Math.round(40 * FT)], ["P2", 20 * FT]] as const) {
      const pile = productNamed(file, "IFCPILE", mark);
      expect(placementZ(file, pile)).toBeCloseTo(-Math.round(38 * IN), 3);
      const solid = extrusionOf(file, pile);
      expect(num(solid, 3)).toBeCloseTo(lengthMm, 3);
      const profile = file.entities.get(ref(solid, 0)) as ReadEntity;
      expect(profile.type).toBe("IFCCIRCLEPROFILEDEF");
      expect(num(profile, 3)).toBeCloseTo(Math.round(16 * IN) / 2, 3);
    }
  });

  it("carries a pile's length in MutinyBIM_Structural", () => {
    const { file } = exported(foundation());
    expect(propertyOf(file, productNamed(file, "IFCPILE", "P1"), "MutinyBIM_Structural", "PileLength")).toBeCloseTo(Math.round(40 * FT), 3);
  });

  it("stands Showcase column D3-DC on a pile cap over four piles, written as IfcFooting PILE_CAP and IfcPile", () => {
    const showcase = createShowcaseDemoModel("piles-and-pile-caps-showcase");
    const cap = showcase.elements["ftg-dh-D3-DC"];
    expect(cap).toMatchObject({ kind: "component", category: "footing", classId: "struct.pile_cap" });
    const piles = Object.values(showcase.elements).filter((e) => e.kind === "component" && e.category === "pile");
    expect(piles.map((p) => p.id).sort()).toEqual([1, 2, 3, 4].map((i) => `pile-dh-D3-DC-${i}`));
    const only = { ...showcase, elements: Object.fromEntries(Object.entries(showcase.elements).filter(([, e]) => e.kind === "level" || e.id === cap?.id || piles.includes(e))) };
    const { file } = exported(only);
    expect(danglingReferences(file)).toEqual([]);
    expect(text(productNamed(file, "IFCFOOTING", "FD-D3DC"), 8)).toBe("PILE_CAP");
    expect(ofType(file, "IFCPILE")).toHaveLength(4);
  });
});
