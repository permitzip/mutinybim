/** @jest-environment node */
import { DEFAULT_SETTINGS, type BimElement, type ElementId, type ModelState, type ParamValue } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readStep, type ReadEntity, type StepFile } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { ofType, ref, refs, text } from "./a13a-ifc-support";
import { hostModel } from "./i9-fixtures";

const KEY = "architecture.shgc";
const STANDARD = "Pset_DoorWindowGlazingType";
const LEGACY = "Pset_GlazingProperties";
const SHGC = "SolarHeatGainTransmittance";

const named = (file: StepFile, type: string, name: string): ReadEntity | undefined => ofType(file, type).find((entity) => text(entity, 2) === name);
const read = (file: string) => importIfc(file, { model: hostModel(), referenceId: "ref", sourceKey: "glazing", sourceId: "ver", label: "Synthetic glazing", disciplines: ["architecture"] });

function glazingProperty(file: StepFile, entity: ReadEntity | undefined, setName = STANDARD, name = SHGC): ReadEntity | undefined {
  if (!entity) throw new Error("Missing IFC element or type");
  const setIds = entity.type.endsWith("TYPE") ? refs(entity, 5)
    : ofType(file, "IFCRELDEFINESBYPROPERTIES").filter((rel) => refs(rel, 4).includes(entity.id)).map((rel) => ref(rel, 5));
  const set = setIds.map((id) => file.entities.get(id)).find((candidate) => text(candidate, 2) === setName);
  return set ? refs(set, 4).map((id) => file.entities.get(id)).find((candidate) => text(candidate, 0) === name) : undefined;
}

function fixture() {
  const model = twoLevels("synthetic-glazing");
  model.ok({ type: "create_element", elementId: "host", label: "Glazed host wall", levelId: "L1", kind: "wall", values: { [KEY]: 0.39, "architecture.thermal_transmittance": 1.6 }, size: { thicknessMm: 200, heightMm: 3200 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 30_000, y: 0 } } });
  model.ok({ type: "create_element_type", typeId: "window-type", name: "Clear window type", forKinds: ["opening"], values: { [KEY]: 0.61 } });
  const add = (mark: string, s: number, openingType: "door" | "window", value?: ParamValue, typeId?: string) => {
    model.ok({
      type: "create_hosted", elementId: mark, mark, kind: "opening", openingType, hostId: "host", s, side: 1,
      size: { widthMm: 900, heightMm: openingType === "window" ? 1200 : 2100 },
      ...(value !== undefined ? { values: { [KEY]: value } } : {}), ...(typeId ? { typeId } : {}),
    });
  };
  add("W1", 2000, "window", 0.43, "window-type");
  add("W2", 4000, "window", undefined, "window-type");
  add("W3", 6000, "window");
  add("D1", 8000, "door", 0.58);
  add("W4", 10_000, "window", "43%");
  add("W5", 12_000, "window", " ");
  add("W6", 14_000, "window", 1.2);
  return exportIfc({ model: model.head, project: { id: "synthetic-glazing", name: "Sample building" }, timeStamp: "2026-12-01T00:00:00" });
}

function expectFraction(property: ReadEntity | undefined, fraction: number): void {
  expect(property?.type).toBe("IFCPROPERTYSINGLEVALUE");
  expect(property?.args[2]).toMatchObject({ kind: "typed", type: "IFCNORMALISEDRATIOMEASURE", value: { kind: "number", value: fraction } });
  expect(property?.args[3]).toEqual({ kind: "null" }); // A fraction, with no explicit unit.
}

it("writes explicit occurrence and type coefficients into their standard IFC4X3_ADD2 home, not on unrelated or unconfigured objects", () => {
  const out = fixture();
  const file = readStep(out.text);
  expect(file.schemas).toContain("IFC4X3_ADD2");
  expectFraction(glazingProperty(file, named(file, "IFCWINDOWTYPE", "Clear window type")), 0.61);
  expectFraction(glazingProperty(file, named(file, "IFCWINDOW", "W1")), 0.43);
  expectFraction(glazingProperty(file, named(file, "IFCDOOR", "D1")), 0.58);
  for (const mark of ["W2", "W3", "W4", "W5", "W6"]) expect(glazingProperty(file, named(file, "IFCWINDOW", mark))).toBeUndefined();
  expect(glazingProperty(file, named(file, "IFCWINDOW", "W4"), "MutinyBIM_Parameters", KEY)?.args[2]).toMatchObject({ kind: "typed", type: "IFCLABEL", value: { kind: "string", value: "43%" } });
  for (const [type, name] of [["IFCWINDOWTYPE", "Clear window type"], ["IFCWINDOW", "W1"], ["IFCDOOR", "D1"]] as const) {
    expect(glazingProperty(file, named(file, type, name), LEGACY)).toBeUndefined();
  }
  const wall = ofType(file, "IFCWALL").find((entity) => text(entity, 0) === out.report.globalIds.host);
  expect(glazingProperty(file, wall)).toBeUndefined();
  expect(glazingProperty(file, wall, LEGACY)?.args[2]).toMatchObject({ kind: "typed", value: { kind: "number", value: 0.39 } });
  expect(glazingProperty(file, wall, "Pset_WallCommon", "ThermalTransmittance")?.args[2]).toMatchObject({
    kind: "typed", type: "IFCREAL", value: { kind: "number", value: 1.6 },
  });
  expect(out.text).not.toContain("VisibleLightTransmittance");
});

it("reads standard or previously exported nonstandard coefficients into the current numeric field with occurrence precedence", () => {
  const out = fixture();
  const legacy = out.text.replaceAll(STANDARD, LEGACY).replace(/IFCNORMALISEDRATIOMEASURE\((\d+\.\d+)\)/g, "IFCLABEL('$1')");
  for (const input of [out.text, legacy]) {
    const plan = read(input);
    const windows = plan.records.filter((row): row is Extract<BimElement, { kind: "opening" }> => row.kind === "opening");
    const byMark = new Map(windows.map((row) => [row.mark, row.values?.[KEY]]));
    expect(byMark.get("W1")).toBe(0.43);
    expect(byMark.get("W2")).toBe(0.61);
    expect(byMark.get("W3")).toBeUndefined();
    expect(byMark.get("D1")).toBe(0.58);
    for (const mark of ["W4", "W5", "W6"]) expect(byMark.get(mark)).toBeUndefined();

    const model: ModelState = {
      ...hostModel(),
      settings: DEFAULT_SETTINGS,
      elements: { ...hostModel().elements, ...Object.fromEntries(plan.records.map((record) => [record.id, record])) } as Readonly<Record<ElementId, BimElement>>,
    };
    const file = readStep(exportIfc({ model, project: { id: "readback", name: "Sample building" }, timeStamp: "2026-12-01T00:00:00" }).text);
    expectFraction(glazingProperty(file, named(file, "IFCWINDOW", "W1")), 0.43);
    expectFraction(glazingProperty(file, named(file, "IFCWINDOW", "W2")), 0.61);
    expect(glazingProperty(file, named(file, "IFCWINDOW", "W3"))).toBeUndefined();
  }
});


it("does not mistake an explicit unit or a non-ratio standard value for an occurrence coefficient", () => {
  const out = fixture();
  const file = readStep(out.text);
  const property = glazingProperty(file, named(file, "IFCWINDOW", "W1"));
  const unit = ofType(file, "IFCSIUNIT")[0];
  expect(property).toBeDefined();
  expect(unit).toBeDefined();
  const propertyLine = new RegExp("^#" + property?.id + "=.*;\\r?$", "m");
  const wrongUnit = out.text.replace(propertyLine, (line) => line.replace(/,\$\);$/, ",#" + unit?.id + ");"));
  const wrongType = out.text.replace(propertyLine, (line) => line.replace("IFCNORMALISEDRATIOMEASURE", "IFCREAL"));
  for (const input of [wrongUnit, wrongType]) {
    expect(input).not.toBe(out.text);
    const plan = read(input);
    const windows = plan.records.filter((row): row is Extract<BimElement, { kind: "opening" }> => row.kind === "opening");
    const byMark = new Map(windows.map((row) => [row.mark, row.values?.[KEY]]));
    expect(byMark.get("W1")).toBeUndefined();
    expect(byMark.get("W2")).toBe(0.61);
  }
});
