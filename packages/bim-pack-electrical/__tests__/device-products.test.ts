/** @jest-environment node */
import {
  builtinPartTypes,
  localBounds,
  materialOf,
  partTypeDefinitionSchema,
  partTypeImportReport,
  partTypeIssues,
  resolveConnectors,
  resolveGeometry,
} from "@permitzip/bim-kernel";
import { deviceProducts } from "../src/library/device-products";

describe("electrical device and lighting product library", () => {
  const bases = builtinPartTypes();
  const products = deviceProducts(bases);
  const definition = (slug: string) => products.find(row => row.definition.typeValues.reference_type === "builtin:" + slug + "@1")!.definition;

  it("provides separate, importable options without modifying the pinned starters", () => {
    expect(products).toHaveLength(28);
    expect(new Set(products.map(row => row.id)).size).toBe(products.length);
    const before = JSON.stringify(bases);
    deviceProducts(bases);
    expect(JSON.stringify(bases)).toBe(before);
    for (const { definition: d } of products) {
      expect(d.typeValues.cut_sheet).toMatch(/^https:\/\//);
      expect(partTypeDefinitionSchema.safeParse(d).success).toBe(true);
      expect(partTypeIssues(d)).toEqual([]);
      expect(partTypeImportReport(d).problems).toEqual([]);
      expect(d.geometry.every(g => g.material && materialOf(g.material))).toBe(true);
      expect(d.connectors.some(c => c.systemKind === "power")).toBe(true);
    }
  });

  it("keeps control contacts and traveler wires separate from the circuit load", () => {
    const sensor = resolveConnectors(definition("occupancy-sensor-ceiling"));
    expect(sensor.find(c => c.id === "power")).toMatchObject({ voltage: 24, flow: 0.72 });
    expect(sensor.filter(c => c.systemKind === "electrical.controls").map(c => c.id)).toEqual(["signal", "hvac", "photocell"]);
    const toggle = resolveConnectors(definition("switch-four-way"));
    expect(toggle.filter(c => c.role === "passthrough" && c.flow === 0)).toHaveLength(3);
    const troffer = resolveConnectors(definition("troffer-2x4-led-em"));
    expect(troffer.map(c => c.id)).toEqual(["power", "dim", "unswitched"]);
    expect(troffer.reduce((sum, c) => sum + (c.flow ?? 0), 0)).toBe(32);
  });

  it("moves the canopy and both wiring points with the suspension drop", () => {
    const fixture = definition("linear-pendant-led");
    for (const suspension_drop of [304.8, 609.6, 914.4]) {
      const top = localBounds(resolveGeometry(fixture, { suspension_drop })).max[2];
      expect(top).toBeCloseTo(suspension_drop + 114.3);
      for (const c of resolveConnectors(fixture, { suspension_drop })) expect(c.position[2]).toBeCloseTo(top);
    }
  });
});
