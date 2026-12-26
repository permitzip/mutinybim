// SPDX-License-Identifier: Apache-2.0
import { parseAnnualEnergyResults } from "../src/epjson/annual-and-scenarios";

describe("district heating facility meters", () => {
  const water = "DistrictHeatingWater:Facility [J](Monthly)";
  const steam = "DistrictHeatingSteam:Facility [kWh](Monthly)";

  it.each([
    [water, steam, "360000000,50", "0,75"],
    [steam, water, "50,360000000", "75,0"],
  ])("sums water and steam with %s first", (first, second, jan, feb) => {
    const meterCsv = [
      `Date/Time,${first},${second},DistrictCooling:Facility [kWh](Monthly)`,
      `January,${jan},10`,
      `February,${feb},0`,
    ].join("\n");
    for (const input of [meterCsv, { meterCsv }]) {
      const report = parseAnnualEnergyResults(input, 100);
      expect(report.monthlyKwh.slice(0, 2)).toEqual([160, 75]);
      expect(report.totalSiteKwh).toBe(235);
    }
  });

  it.each([water, steam, "DistrictHeating:Facility [kWh](Monthly)"])(
    "counts a single meter once even if %s is repeated",
    (meter) => {
      const value = meter === water ? 360000000 : 100;
      const meterCsv = `Date/Time,${meter},${meter}\nJanuary,${value},${value}`;
      expect(parseAnnualEnergyResults(meterCsv, 100).totalSiteKwh).toBe(100);
    },
  );

  it("does not add steam power to water consumption", () => {
    const meterCsv = `Date/Time,${water},DistrictHeatingSteam:Facility [W](Monthly)\nJanuary,360000000,500`;
    expect(parseAnnualEnergyResults(meterCsv, 100).totalSiteKwh).toBe(100);
  });

  it("does not add a legacy total or end-use readings to the split meters", () => {
    const meterCsv = [
      `Date/Time,DistrictHeating:Facility [kWh](Monthly),${water},${steam},Heating:DistrictHeatingSteam [kWh](Monthly)`,
      "January,150,360000000,50,50",
    ].join("\n");
    expect(parseAnnualEnergyResults(meterCsv, 100).totalSiteKwh).toBe(150);
  });
});
