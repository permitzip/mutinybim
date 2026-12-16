/** @jest-environment node */
import { necTables } from "@permitzip/bim-calc";
import { asRevision, DEFAULT_SETTINGS, type ConduitType, type ModelState, type RunSize } from "@permitzip/bim-kernel";
import {
  CONDUIT_PRODUCTS, CONDUIT_TRADE_SIZES, ELECTRICAL_SCRIPT_READS,
  conduitInternalAreas, conduitOutsideDiameterMm, conduitSizeIssue, conduitTradeSize,
} from "@permitzip/bim-pack-electrical";

const site: ModelState = { modelId: "raceway-products", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const size = (conduitType: ConduitType, inches: number): RunSize => ({ shape: "conduit", tradeSizeMm: inches * 25.4, conduitType });
const read = ELECTRICAL_SCRIPT_READS.find((r) => r.id === "electrical.conduit_products")!;

test("all supported area profiles use matching trade rows and full areas, independent of nominal size and OD", () => {
  let areaCount = 0;
  for (const product of CONDUIT_PRODUCTS) {
    for (const trade of CONDUIT_TRADE_SIZES) {
      const s = size(product.type, trade.inches);
      const areas = conduitInternalAreas(s);
      if (conduitSizeIssue(s)) {
        expect(conduitOutsideDiameterMm(s)).toBeNull();
        expect(areas).toEqual([]);
        continue;
      }
      for (const area of areas) {
        const expected = necTables.CONDUIT_AREAS[area.type].find((v) => v.tradeSize + '"' === trade.label);
        expect(expected).toMatchObject({ metric: trade.metric, totalIn2: area.totalIn2 });
        areaCount++;
      }
    }
  }
  expect(areaCount).toBe(34);
  expect(conduitTradeSize(19.05)?.metric).toBe(21);
  expect(conduitTradeSize(19.6)).toBeNull();
  expect(conduitInternalAreas(size("emt", 0.75))).toEqual([{ type: "emt", totalIn2: 0.533 }]);
  expect(conduitOutsideDiameterMm(size("emt", 0.75))).toBeCloseTo(0.922 * 25.4, 3);
  expect(conduitOutsideDiameterMm(size("imc", 6))).toBeNull();
  expect(conduitOutsideDiameterMm(size("pvc", 0.6))).toBeNull();
});

test("the 4-inch duct bank read exposes both PVC schedules without silently choosing one", () => {
  expect(read.run(site, { type: "pvc" })).toMatchObject({
    products: [{
      outsideDiameterBasis: "standard", outsideDiameterSource: "NEMA TC 2 Schedule 40 PVC",
      internalAreaSource: expect.stringContaining("Chapter 9, Table 4"),
      sizes: expect.arrayContaining([expect.objectContaining({
        tradeSizeMm: 101.6, outsideDiameterMm: 114.3,
        internalAreas: [{ type: "pvc40", totalIn2: 12.554 }, { type: "pvc80", totalIn2: 11.258 }],
      })]),
    }],
  });
});

test("IMC uses a conservative envelope and untabulated sizes never substitute a bore or area", () => {
  expect(read.run(site, { type: "imc" })).toMatchObject({ products: [{
    outsideDiameterBasis: "upper_bound", outsideDiameterSource: expect.stringContaining("RMC"),
    internalAreaSource: null, sizes: expect.arrayContaining([expect.objectContaining({ tradeSizeMm: 25.4, outsideDiameterMm: 33.401, internalAreas: [] })]),
  }] });
  for (const type of ["fmc", "ser", "seu"] as const) {
    expect(read.run(site, { type })).toMatchObject({ products: [{
      outsideDiameterBasis: null, outsideDiameterSource: null, internalAreaSource: null,
      sizes: expect.arrayContaining([expect.objectContaining({ outsideDiameterMm: null, internalAreas: [] })]),
    }] });
  }
});
