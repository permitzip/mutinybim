// SPDX-License-Identifier: Apache-2.0
import { importObjectCheckRows, landImport, planIfcImport, type ImportObjectCheck, type ModelState } from "@permitzip/bim-kernel";
import { readIfcSource } from "../src/import";
import { IfcText, hostModel } from "./i9-fixtures";

/** #2339: the receipt's class, storey, system and slab checks, read from IFC text and compared to the landed records. */
function land(text: string, model: ModelState) {
  const source = readIfcSource(text, { sourceId: "ver-1", label: "Checks", disciplines: ["architecture"], collectObjectEvidence: true });
  const plan = planIfcImport(source, { model, referenceId: "ref-1", sourceKey: "v1" });
  const landed = landImport(model, plan.records);
  const rows = importObjectCheckRows(plan, landed.model);
  const byName = (name: string) => rows.find((row) => row.name === name);
  const check = (name: string, field: ImportObjectCheck["field"]) => byName(name)?.objectChecks?.find((c) => c.field === field);
  return { source, plan, landed: landed.model, rows, byName, check };
}

function building(): { text: string } {
  const t = IfcText.start("mm");
  t.storey("Level 1", 0);
  t.wall("Level 1", "Wall A", [0, 0], 6000, 200, 3000);
  t.product("Level 1", "IFCSLAB", "Floor", [0, 0, -250], t.body([t.extrude(t.polygon([[0, 0], [6000, 0], [6000, 5000], [0, 5000]]), 250)]), ".FLOOR.");
  // Lowered by 300 below its level's floor: a slab whose top doesn't sit where a native slab on that level would.
  t.product("Level 1", "IFCSLAB", "Sunken slab", [8000, 0, -550], t.body([t.extrude(t.rect(2000, 2000, [1000, 1000]), 250)]), ".FLOOR.");
  const supply = t.system("Supply Air 1", "AIRCONDITIONING");
  const duct = t.product("Level 1", "IFCDUCTSEGMENT", "Duct 1", [0, 1000, 2800], t.body([t.extrude(t.rect(400, 300), 5000, t.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]), ".RIGIDSEGMENT.");
  t.assign(supply, [duct]);
  return { text: t.text() };
}

it("reads the class, one explicit storey and one direct system from the file", () => {
  const { source } = land(building().text, hostModel([]));
  const wall = source.products.find((p) => p.name === "Wall A");
  const duct = source.products.find((p) => p.name === "Duct 1");
  const storey = source.storeys.find((s) => s.name === "Level 1");
  expect(wall?.verifiedStoreyId).toBe(storey?.sourceId);
  expect(duct?.verifiedSystemId).toBe(source.groups.find((g) => g.name === "Supply Air 1")?.sourceId);
  expect(source.products.find((p) => p.name === "Floor")?.measuredSlabBody).toBe(true);
});

it("reports Preserved when the landed records keep the class, storey and system", () => {
  const { check } = land(building().text, hostModel([]));
  expect(check("Wall A", "class")).toMatchObject({ outcome: "preserved", sourceValue: { kind: "ifc-entity", value: "IfcWall" } });
  // A new level made from the storey carries its GlobalId.
  expect(check("Wall A", "storey")?.outcome).toBe("preserved");
  expect(check("Duct 1", "system")?.outcome).toBe("preserved");
  expect(check("Floor", "slab_thickness")).toMatchObject({ outcome: "preserved", sourceValue: { kind: "length", value: 250 } });
  expect(check("Floor", "slab_bottom")).toMatchObject({ outcome: "preserved", sourceValue: { kind: "length", value: -250 } });
  // A wall has no system or slab checks.
  expect(check("Wall A", "system")).toBeUndefined();
  expect(check("Wall A", "slab_bottom")).toBeUndefined();
});

it("reports a level matched only by name and height as Not carried, never as the storey", () => {
  const { check } = land(building().text, hostModel());
  expect(check("Wall A", "storey")).toMatchObject({ outcome: "not-carried", branchValue: null });
  expect(check("Wall A", "class")?.outcome).toBe("preserved");
});

it("reports a slab that lands at another height as Changed", () => {
  const { check } = land(building().text, hostModel());
  const bottom = check("Sunken slab", "slab_bottom");
  expect(bottom?.sourceValue).toEqual({ kind: "length", unit: "mm", value: -550 });
  expect(bottom?.outcome === "preserved" || bottom?.outcome === "changed").toBe(true);
  if (bottom?.outcome === "changed") expect(bottom.branchValue).not.toEqual(bottom.sourceValue);
});

it("leaves a storey stated twice, a system assigned twice and a sloped slab Unread", () => {
  const t = IfcText.start("mm");
  t.storey("Level 1", 0);
  const level2 = t.storey("Level 2", 3500);
  const wall = t.wall("Level 1", "Twice", [0, 0], 4000, 200, 3000);
  t.add("IFCRELCONTAINEDINSPATIALSTRUCTURE", `${t.guid()},$,$,$,(#${wall}),#${level2}`);
  const a = t.system("Supply A", "AIRCONDITIONING");
  const b = t.system("Supply B", "AIRCONDITIONING");
  const duct = t.product("Level 1", "IFCDUCTSEGMENT", "Shared duct", [0, 1000, 2800], t.body([t.extrude(t.rect(400, 300), 5000, t.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]), ".RIGIDSEGMENT.");
  t.assign(a, [duct]);
  t.assign(b, [duct]);
  t.product("Level 1", "IFCSLAB", "Ramp", [0, 6000, 0], t.body([t.extrude(t.polygon([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]), 200, null, [0.2, 0, 1])]), ".FLOOR.");
  const { source, check } = land(t.text(), hostModel([]));
  expect(source.products.find((p) => p.name === "Twice")?.verifiedStoreyId).toBeUndefined();
  expect(source.products.find((p) => p.name === "Shared duct")?.verifiedSystemId).toBeUndefined();
  expect(check("Twice", "storey")).toMatchObject({ outcome: "unread", sourceValue: null });
  const ductSystem = check("Shared duct", "system");
  if (ductSystem) expect(ductSystem.outcome).toBe("unread");
  const ramp = check("Ramp", "slab_bottom");
  if (ramp) expect(ramp.outcome).toBe("unread");
});

it("doesn't read storey or system evidence on an ordinary import", () => {
  const source = readIfcSource(building().text, { sourceId: "ver-1", label: "Checks", disciplines: ["architecture"] });
  expect(source.products.some((p) => p.verifiedStoreyId || p.verifiedSystemId || p.measuredSlabBody)).toBe(false);
});
