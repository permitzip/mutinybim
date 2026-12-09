/**
 * @jest-environment node
 *
 * Export a folding part at two poses, reimport the exact STEP text, and land
 * each plan. The importer represents the tessellated shape as a generic native
 * box; joint and closure semantics are not round-tripped.
 */
import { MeshCache } from "@permitzip/bim-geometry";
import { DEFAULT_SETTINGS, executeCommand, exampleFoldingLeaves, landImport, setPartMeshProvider, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { exportIfc, importIfc, readIfcSource } from "../src";

const PROJECT = { id: "3f6b2d18-9c4e-4a71-8e05-b2d7c9a1e640", name: "Folding part" };
const IMPORT = { referenceId: "folding-part-ref", sourceKey: "folding-part", sourceId: "folding-part-v1", label: "Folding part", disciplines: ["architecture"] } as const;
const IFC_TIMESTAMP = new Date(0).toISOString();
const emptyModel = (): ModelState => ({ modelId: "folding-part-readback", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function model(foldQ: number): ModelState {
  let state: ModelState = { modelId: `folding-part-${foldQ}`, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = (command: Command) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(state, command));
    if (!result.ok) throw new Error(result.error.message);
    state = result.model;
  };
  run({ type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 });
  run({ type: "place_part", partId: "fp-1", typeId: "leaves", partType: exampleFoldingLeaves(), levelId: "l1", position: { x: 5000, y: 3000 }, mark: "FP-1", values: { fold_q: foldQ } });
  return state;
}

describe("IFC folding-part round-trip", () => {
  afterEach(() => setPartMeshProvider(null));

  it("imports and lands exact flat and folded STEP exports with pose-specific generic boxes", async () => {
    setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
    const flatExport = exportIfc({ model: model(0), project: PROJECT, timeStamp: IFC_TIMESTAMP });
    const foldedExport = exportIfc({ model: model(0.5), project: PROJECT, timeStamp: IFC_TIMESTAMP });

    // Exercise the normal import plan on each exact serialized STEP payload.
    const flatPlan = importIfc(flatExport.text, { model: emptyModel(), ...IMPORT, collectObjectEvidence: true });
    const foldedPlan = importIfc(foldedExport.text, { model: emptyModel(), ...IMPORT, collectObjectEvidence: true });
    expect(flatPlan.report.converted).toBe(1);
    expect(foldedPlan.report.converted).toBe(1);
    const flatLanded = withUpgradePolicy(() => true, () => landImport(emptyModel(), flatPlan.records));
    const foldedLanded = withUpgradePolicy(() => true, () => landImport(emptyModel(), foldedPlan.records));
    expect(flatLanded.dropped).toEqual([]);
    expect(foldedLanded.dropped).toEqual([]);

    // The reader measures every tessellation vertex into the product's world
    // bounds, while marking the mesh as not semantically decoded.
    const flatSource = readIfcSource(flatExport.text, IMPORT);
    const foldedSource = readIfcSource(foldedExport.text, IMPORT);
    const product = (source: typeof flatSource) => source.products.find((candidate) => candidate.tag === "FP-1");
    const flatPart = product(flatSource);
    const foldedPart = product(foldedSource);
    expect(flatPart?.geometry.unread).toBe("a mesh");
    expect(foldedPart?.geometry.unread).toBe("a mesh");
    expect(flatPart?.geometry.bounds).not.toBeNull();
    expect(foldedPart?.geometry.bounds).not.toBeNull();
    if (!flatPart?.geometry.bounds || !foldedPart?.geometry.bounds) throw new Error("the imported mesh bounds are missing");

    const importedBox = (landed: typeof flatLanded) => {
      const part = Object.values(landed.model.elements).find((record) => record.kind === "part" && record.mark === "FP-1");
      if (part?.kind !== "part") throw new Error("the landed generic part is missing");
      const type = landed.model.elements[part.typeId];
      if (type?.kind !== "part_type") throw new Error("the landed part type is missing");
      const box = type.definition.geometry.find((shape) => shape.kind === "box");
      if (box?.kind !== "box") throw new Error("the importer did not retain the mesh bounds as a box");
      const sizeY = box.size[1];
      if (typeof sizeY !== "number" || !Number.isFinite(sizeY)) throw new Error("the imported box height isn't a finite number");
      return { box, part, sizeY };
    };
    const flatImported = importedBox(flatLanded);
    const foldedImported = importedBox(foldedLanded);
    expect(flatImported.part.values.fold_q).toBe(0);
    expect(foldedImported.part.values.fold_q).toBe(0.5);

    // The importer preserves the tessellation's bounds as a generic box. At
    // q=0.5 the second leaf rises in Y; losing pose-specific STEP geometry
    // would make this imported box match the flat control.
    expect(flatImported.sizeY).toBeCloseTo(flatPart.geometry.bounds.max.y - flatPart.geometry.bounds.min.y, 1);
    expect(foldedImported.sizeY).toBeCloseTo(foldedPart.geometry.bounds.max.y - foldedPart.geometry.bounds.min.y, 1);
    expect(flatImported.sizeY).toBeCloseTo(65, 1);
    expect(foldedImported.sizeY).toBeCloseTo(901.8, 1);
    expect(foldedImported.sizeY).toBeGreaterThan(flatImported.sizeY + 100);
    expect(foldedPart.geometry.bounds.max.y).toBeGreaterThan(flatPart.geometry.bounds.max.y + 100);
  });
});
