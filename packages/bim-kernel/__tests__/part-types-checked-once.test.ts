/**
 * @jest-environment node
 *
 * Adding an element checks the whole model, and a part type that moves is solved in each of its positions to be
 * checked. A stored type is solved once, however many elements are added, and again when anything beside its record
 * that the answer came from changes: the units, the add-ons in force, the shape files loaded.
 */
import type { TriangleMesh } from "@permitzip/bim-geometry";
import { z } from "zod";
import * as kernel from "../src";
import { contribute, definePack, modelInForce, PACK_CONTRACT_VERSION, PackSet, withModelInForce, withPackSet } from "../src/packs";
import { twoLevels } from "./a13a-fixtures";

type Parts = typeof import("../src/parts");
const mockChecked: unknown[] = [];
jest.mock("../src/parts", () => {
  const real = jest.requireActual<Parts>("../src/parts");
  return { ...real, partTypeIssues: (...args: Parameters<Parts["partTypeIssues"]>) => (mockChecked.push(args[0]), real.partTypeIssues(...args)) };
});

type Definition = kernel.PartTypeDefinition;

const leaves = (more: Partial<Definition> = {}): Definition => ({ ...kernel.exampleFoldingLeaves(), ...more });

const typeRecord = (id: string, definition: Definition): kernel.BimElement => ({ id: kernel.asElementId(id), version: 1, authoredRev: {}, kind: "part_type", definition });

function holding(definition: Definition, modelId = "types-once", unitSystem: kernel.UnitSystem = "metric"): kernel.ModelState {
  const { head } = twoLevels(modelId);
  return { ...head, settings: { ...head.settings, unitSystem }, elements: { ...head.elements, leaves: typeRecord("leaves", definition) } };
}

const said = (model: kernel.ModelState): string[] => kernel.validateModel(model).map((issue) => issue.message);

// An add-on that says how far across the part is: the answer needs the units, the add-on and any shape file.
const SPAN: kernel.PartBehaviorRow<{ kind: string }> = {
  kind: "zzspan.says", label: "Span", schema: z.looseObject({ kind: z.string() }),
  issues: (_stored, part) => [{ field: "", message: `it is ${part.length(part.spanMm() ?? 0)} across` }],
};
const SPAN_SET = PackSet.create([definePack({ id: "zzspan", name: "Span (test)", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [contribute(kernel.PART_BEHAVIOR_POINT, [SPAN])])]);
const measured = (more: Partial<Definition> = {}) => leaves({ behaviors: [{ kind: "zzspan.says" }], ...more });

it("solves each stored part type once, however many elements are added", () => {
  const m = twoLevels();
  const types = 4;
  for (let i = 0; i < types; i++) m.ok({ type: "place_part", partId: `fp-${i}`, typeId: `leaves-${i}`, partType: leaves({ typeName: `Pair ${i}` }), levelId: "L1", position: { x: i * 5000, y: 0 }, mark: `FP-${i}` });
  mockChecked.length = 0;
  for (let i = 0; i < 25; i++) m.ok({ type: "create_level", levelId: `up-${i}`, name: `Up ${i}`, elevationMm: 8000 + i * 4000 });
  // Every level added checked every type again: 100.
  expect(mockChecked.length).toBeLessThanOrEqual(types);
});

it("checks a changed type, and one whose own material was taken away after it checked clean", () => {
  const seat = { id: "part.seat", name: "Seat", category: "finish", color: "#445566" } as const;
  const wears = (def: Definition): Definition => {
    const model = def.model;
    if (!model || !kernel.isPartModel3(model)) throw new Error("folding leaves have bodies");
    return { ...def, model: { ...model, features: model.features.map((f, i) => (i === 0 ? { ...f, material: "part.seat" } : f)) } };
  };
  const good = holding(wears(leaves({ materials: [seat] })));
  expect(said(good)).toEqual([]);
  expect(said(good)).toEqual([]);
  expect(said(holding(wears(leaves())))).toEqual([expect.stringMatching(/names part\.seat, which isn't one of the part's own materials/)]);
});

it("still refuses to delete a project material a checked type names", () => {
  const m = twoLevels();
  m.ok({ type: "save_catalog_entry", entry: { type: "material", id: "project.oak", name: "Oak", category: "finish", color: "#aa8855" } });
  const def = leaves();
  m.ok({ type: "place_part", partId: "fp", typeId: "leaves", partType: { ...def, typeParams: [...def.typeParams, { name: "material_id", label: "Material", kind: "text" }], typeValues: { ...def.typeValues, material_id: "project.oak" } }, levelId: "L1", position: { x: 0, y: 0 }, mark: "FP" });
  expect(said(m.head)).toEqual([]);
  expect(m.refused({ type: "delete_catalog_entry", entryType: "material", name: "project.oak" })).toMatch(/used by/);
});

it("answers each model in its own units, and by the add-ons in force, when they hold the same record", () => {
  const definition = measured();
  const metric = holding(definition, "metric-model", "metric");
  const imperial = holding(definition, "imperial-model", "imperial");
  for (let again = 0; again < 2; again++) {
    withPackSet(SPAN_SET, () => {
      expect(said(metric)).toEqual([expect.stringMatching(/ mm across$/)]);
      expect(said(imperial)).toEqual([expect.stringMatching(/" across$/)]);
    });
    expect(said(metric)).toEqual([]);
  }
});

it("checks a type again when a shape file it draws is loaded, and by what each model has loaded", () => {
  const ref = { fileId: "file-1", format: "gltf" as const, contentHash: "sha256:handle", mmPerUnit: 1 };
  const plain = measured();
  const model = plain.model;
  if (!model || !kernel.isPartModel3(model)) throw new Error("folding leaves have bodies");
  const definition: Definition = { ...plain, model: { ...model, features: [...model.features, { kind: "imported", id: "handle", name: "Handle", operation: "join", body: ref, at: { x: 9000, y: 0, z: 0 } }], bodies: model.bodies.map((b) => (b.id === "second" ? { ...b, features: [...b.features, "handle"] } : b)) } };
  const handle: TriangleMesh = { positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), triangleCount: 4, bounds: { min: [0, 0, 0], max: [10, 10, 10] } };
  // The file arrives without a word, as a previewed vendor body does, and only one of the two models holds it.
  let loadedFor: string | null = null;
  const release = kernel.addImportedBodyFallback({ body: () => (loadedFor !== null && modelInForce() === loadedFor ? handle : null) });
  try {
    withPackSet(SPAN_SET, () => {
      const model = { one: holding(definition, "one"), two: holding(definition, "two") };
      const saidOf = (id: "one" | "two") => withModelInForce(id, () => said(model[id]));
      const without = saidOf("one");
      expect(saidOf("two")).toEqual(without);
      loadedFor = "one";
      expect(saidOf("one")).not.toEqual(without);
      expect(saidOf("two")).toEqual(without);
    });
  } finally {
    release();
  }
});
