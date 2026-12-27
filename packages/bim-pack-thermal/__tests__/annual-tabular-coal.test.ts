// SPDX-License-Identifier: Apache-2.0
import { parseAnnualEnergyResults } from "../src/epjson/annual-and-scenarios";

it("includes coal in the End Uses fuel total while keeping district cooling separate", () => {
  const tabularCsv = [
    "End Uses",
    ",,Electricity [kWh],Coal [kWh],District Cooling [kWh]",
    ",Total End Uses,100,50,20",
  ].join("\n");
  const result = parseAnnualEnergyResults({ tabularCsv }, 100, {
    electricityRateUsdPerKwh: 0.2,
    gasRateUsdPerTherm: 29.300111 * 0.05,
  });
  expect(result.totalSiteKwh).toBe(170);
  expect(result.endUses).toMatchObject({ electricityTotalKwh: 100, fuelTotalKwh: 50 });
  // 50 kWh at the fuel rate and 120 kWh at the electricity and residual energy rate.
  expect(result.estimatedAnnualEnergyCostUsd).toBe(26.5);
});
