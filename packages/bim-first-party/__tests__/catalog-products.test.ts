/** @jest-environment node */
import {
  DEFAULT_SETTINGS, SERVICES_REGISTRY_FEATURE, builtinPartTypes, executeCommand, materialOf,
  partTypeDefinitionSchema, partTypeImportReport, partTypeIssues, resolveConnectors,
  resolveGeometry, serviceById, validateModel, withUpgradePolicy, type ModelState,
} from "@permitzip/bim-kernel";

const entries = builtinPartTypes();
const products = entries.filter(e => e.definition.typeValues.reference_type);

test("manufacturer options retain the original library type and use distinct, traceable IDs", () => {
  const ids = new Set(entries.map(e => e.id));
  expect(ids.size).toBe(entries.length);
  expect(products.length).toBeGreaterThanOrEqual(109);
  for (const { id, definition: d } of products) {
    const v = d.typeValues;
    expect(v.reference_type).not.toEqual(id);
    expect(ids.has(String(v.reference_type))).toBe(true);
    expect(v.cut_sheet).toMatch(/^https:\/\//);
    expect(v.reference_notes).toBeTruthy();
    expect(materialOf(String(v.material_id))).toBeTruthy();
  }
});

test.each(products)("resolves and places $id with its registered services", ({ id, definition }) => {
  const { typeValues: v } = definition;
  const driver = String(v.size_parameter ?? "");
  const sizes = driver ? String(v.size_options_mm).split(",").map(Number) : [0];
  const schedule = v.connection_types_by_size ? String(v.connection_types_by_size).split(",") : [];
  if (schedule.length) expect(schedule).toHaveLength(sizes.length);
  for (const [i, size] of sizes.entries()) {
    const d = driver ? { ...definition, typeValues: {
      ...v, [driver]: size, ...(schedule[i] ? { default_connection_type: schedule[i]! } : {}),
    } } : definition;
    partTypeDefinitionSchema.parse(d);
    expect(partTypeIssues(d)).toEqual([]);
    expect(partTypeImportReport(d).problems).toEqual([]);
    const solids = resolveGeometry(d);
    expect(solids.length).toBeGreaterThan(1);
    for (const solid of solids) expect(solid.material && materialOf(solid.material)).toBeTruthy();
    const ports = resolveConnectors(d);
    expect(ports.length).toBeGreaterThan(0);
    for (const [index, port] of ports.entries()) {
      expect(serviceById(port.systemKind)?.connector).toBe(port.domain);
      expect(port.flowDirection).toBe(d.connectors[index]?.flowDirection);
    }
    const model: ModelState = { modelId: "catalog", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const level = executeCommand(model, { type: "create_level", levelId: "l1", name: "Ground", elevationMm: 0 });
    if (!level.ok) throw new Error(level.error.message);
    const result = withUpgradePolicy(f => f === SERVICES_REGISTRY_FEATURE, () => executeCommand(level.model, {
      type: "place_part", levelId: "l1", typeId: id, partId: "item", partType: d, position: { x: 0, y: 0 }, offsetMm: 0,
    }));
    if (!result.ok) throw new Error(result.error.message);
    expect(validateModel(result.model)).toEqual([]);
  }
});
