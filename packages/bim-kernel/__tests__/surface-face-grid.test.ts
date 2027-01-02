// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import {
  asElementId, asRevision, DEFAULT_SETTINGS, draftElements, highestRoofAt, highestRoofTopAt, notingReads,
  structureAboveAt, surfacesAt, SURFACE_FACE_POINT, type BimElement, type Level, type LinkedSurfaceSource,
  type ModelState, type SurfaceFaceRow,
} from "../src";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "../src/packs";
import { forgetSurfaceIndexes } from "../src/surfaces/surfaces-at";

const near = { x: 500, y: 500 }, far = { x: 10_500, y: 500 };
const square = (x: number) => [{ x, y: 0 }, { x: x + 1000, y: 0 }, { x: x + 1000, y: 1000 }, { x, y: 1000 }];
const west = square(0), east = square(10_000);
const datum = (elevationMm: number): Level => ({ id: asElementId("datum"), version: 1, authoredRev: {}, kind: "level", name: "Datum", elevationMm });
const model = (): ModelState => {
  const elements: Record<string, BimElement> = {};
  // Stored add-on data can arrive before a host installs the pack that supplies its faces.
  Object.assign(elements, { canopy: { id: "canopy", kind: "fixture.canopy", version: 1, authoredRev: {}, provenance: { source: "source", ifcGlobalId: "ABC" } } });
  return { modelId: "face-grid", revision: asRevision(0), elements, connections: [], settings: DEFAULT_SETTINGS };
};

function canopy(footprint: SurfaceFaceRow["footprint"], underside = 4000): PackSet {
  const row: SurfaceFaceRow = {
    kind: "fixture.canopy", role: "roof", label: "Canopy", footprint,
    faceAt: () => ({ top: underside + 150, underside }),
  };
  return PackSet.create([definePack({ id: "fixture", name: "Surface fixture", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
    contribute(SURFACE_FACE_POINT, [row]),
  ])]);
}

it("keeps face lookups separate for pack sets with the same pins, including a new record of the same elements", () => {
  const m = model(), a = canopy(() => west), b = canopy(() => west, 6000);
  expect(a.revision).toBe(b.revision);
  expect(withPackSet(a, () => structureAboveAt(m, near, 0)?.elevationMm)).toBe(4000);
  expect(withPackSet(b, () => highestRoofTopAt({ elements: { ...m.elements } }, near))).toBe(6150);
  expect(withPackSet(b, () => surfacesAt(m, { point: near, elevationMm: 0 }))).toMatchObject({
    ok: true, roof: { elevationMm: 6000 }, structureAbove: { elevationMm: 6000 },
  });
  expect(withPackSet(PackSet.create([]), () => structureAboveAt(m, near, 0))).toBeNull();
  expect(withPackSet(a, () => highestRoofTopAt(m, near))).toBe(4150);
});

it("tracks the other element behind an absent, restored, moved or removed outline", () => {
  const m = model();
  const footprint = jest.fn((_el: BimElement, elements: ModelState["elements"]) => {
    const level = elements.datum;
    return level?.kind === "level" ? (level.elevationMm > 0 ? east : west) : null;
  });
  withPackSet(canopy(footprint), () => {
    expect(structureAboveAt(m, near, 0)).toBeNull();
    const restored = { elements: { ...m.elements, datum: datum(0) } };
    expect(structureAboveAt(restored, near, 0)?.element).toBe(m.elements.canopy);
    for (let i = 0; i < 100; i++) expect(highestRoofTopAt(restored, near)).toBe(4150);
    expect(footprint).toHaveBeenCalledTimes(2);
    const view = notingReads(restored.elements);
    expect(highestRoofTopAt(view, near)).toBe(4150);
    expect(view.reads().ids.has("datum")).toBe(true);
    expect(view.reads().all).toBe(false);
    const moved = { elements: { ...m.elements, datum: datum(100) } };
    expect(structureAboveAt(moved, near, 0)).toBeNull();
    expect(highestRoofTopAt(moved, far)).toBe(4150);
    expect(highestRoofTopAt({ elements: { ...m.elements } }, far)).toBeNull();
    expect(highestRoofTopAt(restored, near)).toBe(4150);
  });
});

it("forgets every pack's grid for a working copy without dropping an independent revision", () => {
  const m = model(), elements = draftElements(m.elements);
  const a = canopy((_, table) => table.datum ? west : null);
  const b = canopy((_, table) => table.datum ? east : null);
  expect(withPackSet(a, () => highestRoofTopAt({ elements }, near))).toBeNull();
  expect(withPackSet(b, () => highestRoofTopAt({ elements }, far))).toBeNull();
  elements.datum = datum(0);
  forgetSurfaceIndexes(elements);
  expect(withPackSet(b, () => highestRoofTopAt({ elements }, far))).toBe(4150);
  expect(withPackSet(a, () => highestRoofTopAt({ elements }, near))).toBe(4150);
  expect(withPackSet(a, () => highestRoofTopAt(m, near))).toBeNull();
});

it("suppresses the linked original only when the active pack treats the import as a roof", () => {
  const m = model(), active = canopy(() => east), absent = PackSet.create([]);
  const link: LinkedSurfaceSource = {
    modelId: "source", label: "Link",
    elements: [{ kind: "roof", name: "Canopy", ifcClass: "IFCROOF", globalId: "ABC", box: [0, 0, 3800, 1000, 1000, 4200] }],
  };
  const read = () => highestRoofAt(m, near, [link]).unmeasured?.topMm;
  expect(withPackSet(absent, read)).toBe(4200);
  expect(withPackSet(active, read)).toBeUndefined();
  expect(withPackSet(absent, read)).toBe(4200);
});
