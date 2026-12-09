/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { landImport, type Slab } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const storey = "Level 1";
const read = { sourceId: "foreign-structure", label: "Foreign structure", disciplines: ["structural"] } as const;

function fixture() {
  const file = IfcText.start();
  file.storey(storey, 6000);
  const profile = file.polygon([[0, 0], [6000, 0], [6000, 4000], [0, 4000]]);
  file.product(storey, "IFCSLAB", "Level floor", [0, 0, -200], file.body([file.extrude(profile, 200)]), ".FLOOR.");
  file.product(storey, "IFCSLAB", "Raised floor", [0, 5000, 300], file.body([file.extrude(profile, 100)]), ".FLOOR.");
  file.product(storey, "IFCSLAB", "Lowered floor", [0, 10000, -450],
    file.body([file.extrude(profile, 150, null, [0, 0, -1])]), ".FLOOR.");
  file.product(storey, "IFCSLAB", "Aligned floor", [0, 15000, -25], file.body([file.extrude(profile, 125)]), ".FLOOR.");
  file.product(storey, "IFCSLAB", "Sloped sweep", [0, 20000, 0],
    file.body([file.extrude(profile, 200, null, [0.2, 0, 1])]), ".FLOOR.");
  return file.text();
}

beforeAll(() => installFirstPartyAddOns());

it("lands up and down flat sweeps with top stations relative to the selected native level", () => {
  const text = fixture();
  const model = hostModel([{ id: "host-level", name: storey, elevationMm: 6100 }]);
  const source = readIfcSource(text, read);
  const sourceBefore = JSON.stringify(model);
  const plan = importIfc(text, { ...read, model, referenceId: "slab-source", sourceKey: "structure-1" });
  const result = landImport(model, plan.records);
  expect(result.dropped).toEqual([]);
  expect(JSON.stringify(model)).toBe(sourceBefore);
  expect(result.model.elements["host-level"]).toEqual(model.elements["host-level"]);
  expect(Object.values(result.model.elements).filter((r) => r.kind === "slab")).toHaveLength(4);

  const named = (name: string) => {
    const product = source.products.find((p) => p.name === name);
    if (!product) throw new Error("Missing fixture source " + name);
    const record = Object.values(result.model.elements).find((r): r is Slab => r.kind === "slab" && r.provenance?.ifcGlobalId === product.sourceId);
    return { product, record };
  };
  for (const [name, bottom, top, offset, thickness] of [
    ["Level floor", 5800, 6000, -100, 200],
    ["Raised floor", 6300, 6400, 300, 100],
    ["Lowered floor", 5400, 5550, -550, 150],
  ] as const) {
    const { product, record } = named(name);
    expect(product.geometry.bounds).toMatchObject({ min: { z: bottom }, max: { z: top } });
    expect(record).toMatchObject({ kind: "slab", thickness, placement: {
      kind: "area", levelId: "host-level", vertical: "top", offsetMm: offset, outline: record?.kind === "slab" ? record.outline : [],
    } });
  }
  expect(named("Aligned floor").record).toMatchObject({ kind: "slab", thickness: 125 });
  expect(named("Aligned floor").record?.placement).toBeUndefined();
  expect(named("Sloped sweep").record).toBeUndefined();

  const exported = exportIfc({ model: result.model, project: { id: "synthetic-raised-slab", name: "Synthetic raised slab" },
    timeStamp: "2026-01-01T00:00:00Z" });
  expect(exported.report.warnings).toEqual([]);
  const reopened = readIfcSource(exported.text, read);
  for (const name of ["Level floor", "Raised floor", "Lowered floor", "Aligned floor"]) {
    const { product } = named(name);
    const roundTrip = reopened.products.find((candidate) => candidate.sourceId === product.sourceId);
    expect(roundTrip?.geometry.bounds).toEqual(product.geometry.bounds);
  }
});

it("retains the translated solid top when an IFC storey gets a new native level", () => {
  const file = IfcText.start();
  file.storey("Upper slab level", 6800);
  const slab = file.body([file.extrude(file.rect(3000, 2000), 125)]);
  file.product("Upper slab level", "IFCSLAB", "Translated slab", [200, 300, 225], slab, ".FLOOR.");
  const model = hostModel();
  const placement = { dx: -750, dy: 250, dz: 1200, rotationDeg: 90 };
  const plan = importIfc(file.text(), { ...read, model, referenceId: "translated-slabs", sourceKey: "structure-2", placement });
  const result = landImport(model, plan.records);
  const level = Object.values(result.model.elements).find((r) => r.kind === "level" && r.name === "Upper slab level");
  const landed = Object.values(result.model.elements).find((r) => r.kind === "slab");
  expect(result.dropped).toEqual([]);
  expect(level).toMatchObject({ kind: "level", elevationMm: 8000 });
  expect(landed).toMatchObject({ kind: "slab", thickness: 125, placement: {
    levelId: level?.id, kind: "area", vertical: "top", offsetMm: 350,
  } });
});
