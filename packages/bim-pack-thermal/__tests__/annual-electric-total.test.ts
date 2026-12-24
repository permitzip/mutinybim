// SPDX-License-Identifier: Apache-2.0
import { parseAnnualEnergyResults } from "../src/epjson/annual-and-scenarios";

describe("annual electricity and total site energy", () => {
  it("does not turn district heating into electricity when no electric meter exists", () => {
    const meterCsv = "Date/Time,DistrictHeatingWater:Facility [J](Monthly)\nJanuary,360000000";
    const report = parseAnnualEnergyResults({ meterCsv }, 100);
    expect(report.totalSiteKwh).toBe(100);
    expect(report.endUses.electricityTotalKwh).toBe(0);
    expect(report.warnings.join(" ")).toContain("electricity rate");
  });

  it("preserves a reported zero with district cooling and explains the estimated cost", () => {
    const meterCsv = "Date/Time,Electricity:Facility [kWh](Monthly),DistrictCooling:Facility [kWh](Monthly)\nJanuary,0,300";
    const report = parseAnnualEnergyResults({ meterCsv }, 100, { electricityRateUsdPerKwh: 0.12 });
    expect(report.totalSiteKwh).toBe(300);
    expect(report.endUses.electricityTotalKwh).toBe(0);
    expect(report.estimatedAnnualEnergyCostUsd).toBe(36);
    expect(report.warnings.join(" ")).toContain("electricity rate");
  });

  it("keeps a separate electric reading and leaves an all-electric estimate unchanged", () => {
    const mixed = "Date/Time,Electricity:Facility [kWh](Monthly),DistrictCooling:Facility [kWh](Monthly)\nJanuary,50,300";
    const report = parseAnnualEnergyResults({ meterCsv: mixed }, 100);
    expect(report.endUses.electricityTotalKwh).toBe(50);
    expect(report.totalSiteKwh).toBe(350);
    const electric = parseAnnualEnergyResults({ totalSiteKwh: 50, endUses: { electricityTotalKwh: 50 } }, 100);
    expect(electric.endUses.electricityTotalKwh).toBe(50);
    expect(electric.warnings.join(" ")).not.toContain("electricity rate");
  });
});
