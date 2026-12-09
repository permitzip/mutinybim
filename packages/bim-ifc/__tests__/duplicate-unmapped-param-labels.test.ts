/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, partTypeIssues, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exportIfc, importIfc } from "../src";

const empty = (): ModelState => ({
  modelId: "ifc-duplicate-labels",
  revision: asRevision(0),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
});
const values = { source_drawing: "DRAWING-REF-014", source_spec: "SPEC-REF-027" };

it.each([
  ["distinct labels", "Drawing reference", "Spec reference"],
  ["same label", "Source document", "Source document"],
])("retains both distinct unmapped parameter keys with %s", (_case, drawingLabel, specLabel) => {
  const definition: PartTypeDefinition = {
    familyName: "Synthetic equipment", typeName: "Reference labels", category: "mechanical_equipment",
    typeParams: [
      { name: "source_drawing", label: drawingLabel, kind: "text" },
      { name: "source_spec", label: specLabel, kind: "text" },
    ],
    typeValues: values,
    instanceParams: [], connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 500], size: [1000, 800, 1000] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [1000, 800] }],
    tagFields: ["mark"],
    source: { kind: "cut_sheet", fileName: "synthetic-unit.pdf" },
  };
  expect(partTypeIssues(definition)).toEqual([]);
  const log = new Log(empty());
  log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  log.ok({ type: "place_part", partId: "p1", typeId: "test.label.refs", partType: definition, levelId: "L1", position: { x: 3000, y: 3000 }, mark: "P-1" });
  const { text } = exportIfc({ model: log.head, project: { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Synthetic IFC fixture" }, timeStamp: "2026-11-12T00:00:00" });
  // Prove any loss happened at export, not in the importer. Do not pin IFC row IDs or disambiguation spelling.
  expect(text).toContain("'MutinyBIM_Parameters'");
  expect(text).toContain(`IFCLABEL('${values.source_spec}')`);
  expect(text).toContain(`IFCLABEL('${values.source_drawing}')`);

  const plan = importIfc(text, { model: empty(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture", "mechanical", "electrical", "plumbing"] });
  const type = plan.records.find((record) => record.kind === "part_type" && record.definition.typeName === definition.typeName);
  expect(type?.kind).toBe("part_type");
  if (type?.kind !== "part_type") throw new Error("expected synthetic type");
  expect(type.definition.typeValues).toEqual(values);
  expect(Object.fromEntries(type.definition.typeParams.map(({ name, label }) => [name, label]))).toEqual({
    source_drawing: drawingLabel, source_spec: specLabel,
  });
});
