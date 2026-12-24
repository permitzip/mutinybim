// SPDX-License-Identifier: Apache-2.0
import { parseAnnualEnergyResults } from "../src/epjson/annual-and-scenarios";

describe("district heat in annual EnergyPlus tables", () => {
  it("includes heat delivered by water but excludes potable water volume and power", () => {
    const tabularCsv = [
      "End Uses",
      ",,Electricity [GJ],District Heating Water [GJ],Water [m3]",
      ",Interior Equipment,1.8,3.6,45",
      ",Total End Uses,1.8,3.6,45",
      "End Uses",
      ",,Electricity [W],District Heating Water [W],Water [m3/s]",
      ",Interior Equipment,0,250,0.3",
      ",Total End Uses,0,250,0.3",
    ].join("\n");
    const report = parseAnnualEnergyResults({ tabularCsv }, 100);
    expect(report.endUses.equipmentKwh).toBe(1500);
    expect(report.endUses.electricityTotalKwh).toBe(500);
    expect(report.totalSiteKwh).toBe(1500);
  });

  it("uses the column's energy unit in a monthly table", () => {
    const tabularCsv = [
      "End Use Energy Consumption",
      ",Month,District Heating Water [MJ],Water [gal]",
      ",January,360,1000",
      ",February,180,500",
    ].join("\n");
    const report = parseAnnualEnergyResults({ tabularCsv }, 100);
    expect(report.monthlyKwh.slice(0, 2)).toEqual([100, 50]);
    expect(report.totalSiteKwh).toBe(150);
  });
});
