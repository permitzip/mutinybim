/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, flatSlabTopOffsetMm, verticalPrism, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { danglingReferences, exportIfc, readIfcSource, readStep, type ReadEntity, type StepFile } from "../src";
import { elementSolids } from "../../bim-viewer-3d/src/native-geometry";
import { num, ofType, ref, refs, text } from "./a13a-ifc-support";

// A sample roof deck with two stair openings. All dimensions are millimetres.
const OUTLINE = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
const HOLES = [
  [{ x: 1000, y: 1000 }, { x: 1000, y: 2200 }, { x: 2200, y: 2200 }, { x: 2200, y: 1000 }],
  [{ x: 3800, y: 1000 }, { x: 3800, y: 2200 }, { x: 5000, y: 2200 }, { x: 5000, y: 1000 }],
];

function slabModel(holes?: readonly (readonly Vec2[])[]): ModelState {
  const m = new Log({ modelId: "sample-deck", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  m.ok({ type: "create_level", levelId: "roof", name: "Roof", elevationMm: 3600 });
  m.ok({ type: "create_element", elementId: "deck", levelId: "roof", kind: "slab", size: { thicknessMm: 150 }, placement: { kind: "area", outline: OUTLINE, holes } });
  return m.head;
}

function get(file: StepFile, id: number): ReadEntity {
  const e = file.entities.get(id);
  if (!e) throw new Error(`no entity #${id}`);
  return e;
}

function coordinates(point: ReadEntity): number[] {
  const coords = point.args[0];
  return coords?.kind === "list" ? coords.items.map((t) => t.kind === "number" ? t.value : NaN) : [];
}

const polyline = (file: StepFile, id: number) => refs(get(file, id), 0).map((p) => coordinates(get(file, p)));
const closedRing = (ring: readonly Vec2[]) => [...ring, ...ring.slice(0, 1)].map((p) => [p.x, p.y]);

/** Follow this slab's Body; an unrelated void profile elsewhere in the file must not satisfy the test. */
function exported(model: ModelState) {
  const before = JSON.stringify(model);
  const out = exportIfc({ model, project: { id: "sample-deck", name: "Sample Roof Deck" }, timeStamp: "2026-01-01T00:00:00Z", fileName: "sample-deck.ifc" });
  expect(JSON.stringify(model)).toBe(before);
  expect(out.report.warnings).toEqual([]);
  const file = readStep(out.text);
  expect(danglingReferences(file)).toEqual([]);
  const slab = ofType(file, "IFCSLAB").find((e) => text(e, 0) === out.report.globalIds.deck);
  if (!slab) throw new Error("no exported slab");
  const body = refs(get(file, ref(slab, 6)), 2).map((id) => get(file, id)).find((r) => text(r, 1) === "Body");
  if (!body) throw new Error("no slab Body");
  expect(text(body, 2)).toBe("SweptSolid");
  expect(refs(body, 3)).toHaveLength(1);
  const solid = get(file, refs(body, 3)[0] ?? -1);
  expect(solid.type).toBe("IFCEXTRUDEDAREASOLID");
  expect(num(solid, 3)).toBe(150);
  expect(coordinates(get(file, ref(get(file, ref(solid, 1)), 0)))).toEqual([0, 0, -150]);
  const profile = get(file, ref(solid, 0));
  expect(polyline(file, ref(profile, 2))).toEqual(closedRing(OUTLINE));
  return { file, profile, bytes: out.bytes };
}

describe("IFC slab through openings", () => {
  it("retains both inner rings in the slab's swept profile through its full thickness", () => {
    const { file, profile } = exported(slabModel(HOLES));
    expect(profile.type).toBe("IFCARBITRARYPROFILEDEFWITHVOIDS");
    expect(refs(profile, 3).map((id) => polyline(file, id))).toEqual(HOLES.map(closedRing));
  });

  it.each(["absent holes", "empty holes", "legacy slab"] as const)("exports a plain slab with %s", (variant) => {
    const model = slabModel();
    const slab = model.elements.deck;
    if (slab?.kind !== "slab" || slab.placement?.kind !== "area") throw new Error("no area slab");
    const replacement = variant === "legacy slab" ? { ...slab, placement: undefined }
      : variant === "empty holes" ? { ...slab, placement: { ...slab.placement, holes: [] } } : slab;
    const { file, profile, bytes } = exported({ ...model, elements: { ...model.elements, deck: replacement } });
    expect(profile.type).toBe("IFCARBITRARYCLOSEDPROFILEDEF");
    expect(ofType(file, "IFCARBITRARYPROFILEDEFWITHVOIDS")).toEqual([]);
    expect(Buffer.from(bytes).equals(Buffer.from(exported(model).bytes))).toBe(true);
  });
});

describe("the same flat slab placement in native and IFC geometry", () => {
  it.each([
    { vertical: "top", offsetMm: 400, bottom: 3850, top: 4000 },
    { vertical: "center", offsetMm: 400, bottom: 3925, top: 4075 },
    { vertical: "bottom", offsetMm: -350, bottom: 3250, top: 3400 },
  ] as const)("uses the authored $vertical face and preserves XY and depth", ({ vertical, offsetMm, bottom, top }) => {
    const m = new Log(slabModel());
    m.ok({ type: "set_element_placement", elementId: "deck", placement: { kind: "area", levelId: "roof", outline: OUTLINE, offsetMm, vertical } });
    const model = m.head;
    const slab = model.elements.deck;
    if (slab?.kind !== "slab") throw new Error("Missing test slab.");
    expect(flatSlabTopOffsetMm(slab)).toBe(top - 3600);
    const display = elementSolids(slab, undefined, model)[0];
    if (display?.shape !== "box") throw new Error("Missing rectangular slab display.");
    expect(display.center[1]).toBeCloseTo((top + bottom) / 2000, 9);
    expect(display.size[1]).toBeCloseTo(0.15, 9);

    const artifact = exportIfc({ model, project: { id: "sample-deck", name: "Synthetic slab" }, timeStamp: "2026-01-01T00:00:00Z", fileName: "synthetic.ifc" });
    const source = readIfcSource(artifact.text, { sourceId: "synthetic", label: "Synthetic slab", disciplines: ["architecture"] });
    const product = source.products.find((p) => p.sourceId === artifact.report.globalIds.deck);
    const prism = product && verticalPrism(product.geometry);
    expect(prism).toMatchObject({ bottom, top });
    expect(prism?.outline).toEqual(OUTLINE);
  });
});
