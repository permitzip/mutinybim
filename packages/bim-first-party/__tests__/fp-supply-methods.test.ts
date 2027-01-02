/** @jest-environment node */
import { runFireHydraulics } from "@permitzip/bim-pack-plumbing";
import { readTree } from "../src/fp-schedule";
import { fpSupplyCommand } from "../src/fp-supply";
import { applyCommand } from "./fp-fixture";
import { wetMain } from "./fp-route-fixture";

// One level 100 ft run. The pressure minimum controls over the 10 gpm density demand.
const wet = wetMain(0, 30_480, []);
const flow = 5.6 * Math.sqrt(7);

test.each([
  { staticPsi: 80, residualPsi: 40, testGpm: 100, status: "PASS" },
  { staticPsi: 20, residualPsi: 14.33, testGpm: 15, status: "FAIL" },
  { staticPsi: 80, residualPsi: 79, testGpm: 10, status: "UNVERIFIED" },
])("wet and explicit supply at $testGpm gpm tested flow", ({ staticPsi, residualPsi, testGpm, status }) => {
  const model = applyCommand(wet, fpSupplyCommand(wet, "s", {
    staticPsi, residualPsi, residualGpm: testGpm, source: "Synthetic flow test",
  }));
  const modeled = readTree(model, "s");
  const curve = modeled.audit.supplyCurve!;
  const bore = modeled.audit.sections[0]!.insideIn;
  expect(bore).toBeCloseTo(1.049015748, 9);
  const { detail } = runFireHydraulics({
    design_density_gpm_sqft: 0.1, c_factor: 120, min_operating_psi: 7,
    branch_heads: [{ id: "H0", k_factor: 5.6, coverage_area_sqft: 100, length_to_next_ft: 100, internal_diameter_in: bore }],
    water_supply: { static_psi: staticPsi, residual_psi: residualPsi, test_flow_gpm: testGpm },
  });
  const pressure = (m: number) => staticPsi - (staticPsi - residualPsi) * (flow / testGpm) ** m;
  const demand = (m: number, d: number) => 7 + 452 * (flow / 120) ** m / bore ** d;
  expect(modeled.totalGpm).toBeCloseTo(flow, 10);
  expect(modeled.entryPsi).toBeCloseTo(demand(1.852, 4.8704), 9);
  expect(curve).toMatchObject({ exponent: 1.852, residualGpm: testGpm });
  expect(detail.supply.totalFlowGpm).toBeCloseTo(flow, 10);
  expect(detail.supply.demandPsi).toBeCloseTo(demand(1.85, 4.87), 9);
  expect(detail.supply.availablePsiRaw).toBeCloseTo(pressure(1.85), 9);
  expect(detail.supply).toMatchObject({ exponent: 1.85, testFlowGpm: testGpm, extrapolated: flow > testGpm, status });
  expect(detail.status).toBe(status);
  if (flow > testGpm) {
    expect(curve).toMatchObject({ status: "above_range", availablePsi: null, marginPsi: null });
    expect(detail.supply.marginPsi).toBeGreaterThan(0);
  } else {
    expect(curve.status).toBe("evaluated");
    expect(curve.availablePsi).toBeCloseTo(pressure(1.852), 9);
    expect(curve.marginPsi).toBeGreaterThan(0);
    if (testGpm === 15) {
      expect(curve.marginPsi).toBeCloseTo(0.01953, 5);
      expect(detail.supply.marginPsi).toBeCloseTo(-0.01193, 5);
    }
  }
});
