/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, canonicalJson } from "@permitzip/bim-kernel";
import { K15Model, lib } from "../../bim-kernel/__tests__/k15-fixtures";
import { roomHVAC, roomTerminalsRead } from "../src/airflow/room-terminals";

const area = "mechanical.effective_area";
const temperature = "mechanical.supply_temperature";
const dims = { "mechanical.clear_width": 200, "mechanical.clear_depth": 350 };

function office() {
  const m = new K15Model();
  const levelId = "lvl-1";
  const outline = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
  m.ok({ type: "create_space", spaces: [
    { spaceId: "room", levelId, number: "101", name: "Office", outline, ceilingHeightMm: 2700 },
  ] });
  m.place("s", lib("builtin:supply-diffuser-24@1"), 1000, 1800, 2700, "SD", 90);
  m.place("r", lib("builtin:return-grille-24@1"), 2200, 1800, 2700, "RG");
  m.place("e", lib("builtin:exhaust-grille-12@1"), 3200, 1800, 2700, "EG");
  m.place("unit", lib("builtin:rtu-5-ton@3"), 6500, 1800, 3400, "RTU");
  for (const [id, airflow] of [["s", 300], ["r", 220], ["e", 80]] as const) {
    m.ok({ type: "set_parameters", id, scope: "instance", values: { airflow } });
  }
  const set = (id: string, values: Record<string, number | null>) =>
    m.ok({ type: "set_element_values", elementIds: [id], values });
  set("s", dims);
  set("r", dims);
  set("e", { [area]: 0.04 });
  set("unit", { [temperature]: 13 });
  return { m, set, read: () => roomHVAC(m.head, "room") };
}

test("reads authored openings, a serving unit and its outdoor flow through a complete read", () => {
  const { m, read } = office();
  m.ok({ type: "create_zone", zoneId: "zone", purpose: "thermal", name: "Serving", spaceIds: ["room"], servedBy: "unit" });
  const before = canonicalJson(m.head);
  const hvac = read();
  expect(hvac.issues).toEqual([]);
  expect(hvac.modelTerminals).toEqual([
    { id: "e", clearSizeM: [0.2, 0.2] },
    { id: "r", clearSizeM: [0.2, expect.closeTo(0.35, 9)] },
    { id: "s", clearSizeM: [expect.closeTo(0.35, 9), 0.2], temperatureK: 286.15 },
  ]);
  const source = hvac.sources.find(row => row.id === "s");
  expect(source).toMatchObject({ handlerId: "unit", temperatureSource: "unit." + temperature });
  expect(source?.supplyM3s).toBeCloseTo(0.94389, 5);
  expect(source?.outdoorM3s).toBeCloseTo(0.18878, 5);
  expect(hvac.sources[0]?.openingSource).toContain("equivalent square");
  expect(hvac.sources[0]?.handlerId).toBeUndefined();
  expect(roomTerminalsRead.run(m.head, { spaceId: "room" }, { complete: true, holdsAll: () => true })).toMatchObject({ hvac });
  expect(canonicalJson(m.head)).toBe(before);
});

test("follows the connector's bound airflow parameter and refuses unverified defaults", () => {
  const readWith = (mode: "authored" | "type" | "default" | "unrelated" | "pack") => {
    const { m, read } = office();
    const part = m.part("s");
    const type = m.head.elements[part.typeId];
    if (type?.kind !== "part_type") throw Error("Missing terminal type");
    const definition = structuredClone(type.definition);
    const parameter = definition.instanceParams.find(p => p.name === "airflow");
    if (!parameter) throw Error("Missing airflow parameter");
    parameter.name = "design_cfm";
    parameter.default = 300;
    const connector = definition.connectors.find(c => c.domain === "duct");
    if (!connector) throw Error("Missing duct connector");
    connector.flow = { param: "design_cfm" };
    definition.source = {
      kind: "revit", familyName: "Study", typeName: "Plate",
      revitCategory: "Air Terminals", boundingBoxGeometry: false,
    };
    const values = { ...part.values };
    delete values.airflow;
    values["mechanical.supply_temperature"] = 14;
    if (mode === "authored") values.design_cfm = 300;
    if (mode === "type") definition.typeValues = { ...definition.typeValues, design_cfm: 300 };
    if (mode === "unrelated") values.airflow = 200;
    if (mode === "pack") values["mechanical.airflow"] = 300;
    const typeId = asElementId("imported:plate");
    m.head = { ...m.head, elements: { ...m.head.elements,
      [typeId]: { ...type, id: typeId, definition }, s: { ...part, typeId, values } } };
    return read();
  };

  for (const mode of ["authored", "type"] as const) {
    const result = readWith(mode);
    expect(result.issues).toEqual([]);
    expect(result.modelTerminals?.find(t => t.id === "s")).toBeDefined();
  }
  for (const mode of ["default", "unrelated", "pack"] as const) {
    const result = readWith(mode);
    expect(result.modelTerminals).toBeUndefined();
    expect(result.issues).toEqual(["s needs an authored airflow on the terminal."]);
  }
});

test("service links supply equipment data and downstream supply conditions take precedence", () => {
  const { m, set, read } = office();
  expect(read().modelTerminals).toBeUndefined();
  m.ok({ type: "create_service_link", linkId: "link", adapter: "mechanical", sourceId: "unit", sourcePort: "supply",
    members: [{ elementId: "s", connector: "neck" }], design: { mechanical: { flowCfm: 300 } } });
  expect(read().modelTerminals?.find(t => t.id === "s")?.temperatureK).toBe(286.15);
  set("s", { [temperature]: 16 });
  expect(read().modelTerminals?.find(t => t.id === "s")?.temperatureK).toBe(289.15);
  expect(read().sources.find(t => t.id === "s")).toMatchObject({ handlerId: "unit", temperatureSource: "s." + temperature });
});

test("ignores unit assignments on non-HVAC zones while keeping air zones", () => {
  const { m, read } = office();
  m.ok({ type: "create_zone", zoneId: "fire", purpose: "fire_area", name: "Fire", spaceIds: ["room"], servedBy: "unit" });
  const alone = read();
  expect(alone.sources.find(row => row.id === "s")?.handlerId).toBeUndefined();
  expect(alone.sources.find(row => row.id === "r")?.handlerId).toBeUndefined();
  expect(alone.issues.join(" ")).toMatch(/s needs mechanical\.supply_temperature/);

  m.ok({ type: "create_zone", zoneId: "zone", purpose: "thermal", name: "Serving", spaceIds: ["room"], servedBy: "unit" });
  expect(read().sources.find(row => row.id === "s")).toMatchObject({ handlerId: "unit", temperatureSource: "unit." + temperature });
});

test("does not let a fire area make a thermal zone's handler ambiguous", () => {
  const { m, read } = office();
  m.place("second", lib("builtin:rtu-5-ton@3"), 9000, 1800, 3400, "Other");
  m.ok({ type: "create_zone", zoneId: "zone", purpose: "thermal", name: "Serving", spaceIds: ["room"], servedBy: "unit" });
  m.ok({ type: "create_zone", zoneId: "fire", purpose: "fire_area", name: "Fire", spaceIds: ["room"], servedBy: "second" });
  const hvac = read();
  expect(hvac.issues).toEqual([]);
  expect(hvac.sources.find(row => row.id === "s")?.handlerId).toBe("unit");
});

test("refuses ambiguous service and missing or conflicting project facts without substituting plate or neck sizes", () => {
  const { m, set, read } = office();
  m.place("second", lib("builtin:rtu-5-ton@3"), 9000, 1800, 3400, "Other");
  m.ok({ type: "create_zone", zoneId: "a", purpose: "thermal", name: "First", spaceIds: ["room"], servedBy: "unit" });
  m.ok({ type: "create_zone", zoneId: "b", purpose: "ventilation", name: "Second", spaceIds: ["room"], servedBy: "second" });
  set("s", { [area]: 0.03 });
  set("r", { "mechanical.clear_width": 900 });
  set("e", { [area]: null });
  const result = read();
  expect(result.modelTerminals).toBeUndefined();
  expect(result.issues.join(" ")).toMatch(/several possible handlers/);
  expect(result.issues.join(" ")).toMatch(/conflicting clear/);
  expect(result.issues.join(" ")).toMatch(/within the ceiling plate/);
  expect(result.issues.join(" ")).toMatch(/e needs both/);
});

test("reads a documented equipment temperature in Fahrenheit and rejects conflicting conditions", () => {
  const { m, set, read } = office();
  m.ok({ type: "create_zone", zoneId: "zone", purpose: "thermal", name: "Serving", spaceIds: ["room"], servedBy: "unit" });
  set("unit", { [temperature]: null });
  const unit = m.part("unit");
  const type = m.head.elements[unit.typeId];
  if (type?.kind !== "part_type") throw Error("Missing unit type");
  const def = type.definition;
  m.head = { ...m.head, elements: { ...m.head.elements, [type.id]: { ...type, definition: {
    ...def, typeValues: { ...def.typeValues, supply_temp_f: 59 },
    typeParams: [...def.typeParams, { name: "supply_temp_f", label: "Discharge °F", kind: "number" }],
  } } } };
  expect(read().modelTerminals?.find(t => t.id === "s")?.temperatureK).toBeCloseTo(288.15);
  set("unit", { [temperature]: 10 });
  expect(read().issues.join(" ")).toMatch(/Reconcile/);
  expect(read().modelTerminals).toBeUndefined();
});

test("a fire assignment cannot claim a grille through an open return plenum", () => {
  const { m, read } = office();
  m.ok({ type: "set_parameters", id: "unit", scope: "instance",
    connectorDispositions: { return: { status: "open_as_designed", reason: "Open to the ceiling plenum" } } });
  m.ok({ type: "create_zone", zoneId: "fire", purpose: "fire_area", name: "Fire", spaceIds: ["room"], servedBy: "unit" });
  expect(read().sources.find(t => t.id === "r")?.handlerId).toBeUndefined();

  m.place("other", lib("builtin:rtu-5-ton@3"), 9000, 1800, 3400, "Other");
  m.ok({ type: "create_zone", zoneId: "air", purpose: "ventilation", name: "Air", spaceIds: ["room"], servedBy: "other" });
  expect(read().sources.find(t => t.id === "r")?.handlerId).toBe("other");
});

test("an explicit return link precedes a grille inferred from a plenum", () => {
  const { m, read } = office();
  m.ok({ type: "set_parameters", id: "unit", scope: "instance",
    connectorDispositions: { return: { status: "open_as_designed", reason: "Open to the ceiling plenum" } } });
  m.ok({ type: "create_zone", zoneId: "air", purpose: "thermal", name: "Air", spaceIds: ["room"], servedBy: "unit" });
  expect(read().sources.find(t => t.id === "r")?.handlerId).toBe("unit");
  m.place("other", lib("builtin:rtu-5-ton@3"), 9000, 1800, 3400, "Other");
  m.ok({ type: "create_service_link", linkId: "link", adapter: "mechanical", sourceId: "other", sourcePort: "return",
    members: [{ elementId: "r", connector: "neck" }], design: { mechanical: { flowCfm: 220 } } });
  const hvac = read();
  expect(hvac.issues).toEqual([]);
  expect(hvac.sources.find(t => t.id === "r")?.handlerId).toBe("other");
  expect(hvac.sources.find(t => t.id === "s")?.handlerId).toBe("unit");
});
