// SPDX-License-Identifier: Apache-2.0
import { parseAnnualEnergyResults } from "../src/epjson/annual-and-scenarios";

const months = "January February March April May June July August September October November December".split(" ");
const meterCsv = [
  "Date/Time,Electricity:Facility [J](Monthly),InteriorEquipment:Electricity [J](Monthly)",
  ...months.map((month) => ` ${month},36000000,7200000`),
].join("\n");

describe("monthly end uses in a standalone EnergyPlus meter file", () => {
  it("breaks out equipment without charging for its energy twice", () => {
    const report = parseAnnualEnergyResults(meterCsv, 100);
    expect(report.endUses.equipmentKwh).toBe(24);
    expect(report.endUses.electricityTotalKwh).toBe(120);
    expect(report.totalSiteKwh).toBe(120);
    expect(report.monthlyKwh).toEqual(Array(12).fill(10));
  });

  it("combines heating fuels once and reads only the monthly energy columns for the weather year", () => {
    const header = [
      "Electricity:Facility [kWh]", "NaturalGas:Facility [kWh]", "Heating:Electricity [MJ]", "Heating:NaturalGas [kWh]",
      "Cooling:Electricity [kWh]", "InteriorLights:Electricity [kWh]", "Fans:Electricity [kWh]", "Pumps:Electricity [kWh]",
      "Heating:Electricity [kWh]", "InteriorLights:Electricity:Zone [kWh]", "Fans:Electricity [W]",
    ].map((name) => name + "(Monthly)");
    const csv = [
      ["Date/Time", ...header, "Cooling:Electricity [J](Hourly)"].join(","),
      " January,200,200,100,100,100,100,100,100,100,100,100,100",
      ...months.map((month) => ` ${month},20,8,3.6,2,3,4,5,6,1,99,99,99`),
    ].join("\n");
    const report = parseAnnualEnergyResults({ meterCsv: csv }, 100);
    expect(report.endUses).toMatchObject({
      heatingKwh: 36, coolingKwh: 36, lightingKwh: 48, fansKwh: 60, pumpsKwh: 72,
    });
    expect(report.totalSiteKwh).toBe(336);
  });

  it("requires twelve valid readings, including measured zero", () => {
    const read = (value: string) => parseAnnualEnergyResults(meterCsv.replace("7200000", value), 100);
    expect(read("0").endUses.equipmentKwh).toBe(22);
    for (const gap of ["", "-1", "bad"]) expect(read(gap).endUses.equipmentKwh).toBe(0);
    const short = parseAnnualEnergyResults(meterCsv.split("\n").slice(0, -1).join("\n"), 100);
    expect(short.incompleteYear).toBe(true);
    expect(short.endUses.equipmentKwh).toBe(0);
  });

  it("does not attribute electric equipment to a gas-only site total", () => {
    const gas = meterCsv.replace("Electricity:Facility", "NaturalGas:Facility");
    expect(parseAnnualEnergyResults(gas, 100).endUses.equipmentKwh).toBe(0);
  });

  it("keeps reported end uses when a summary or table accompanies the meters", () => {
    const summaryJson = { endUses: { equipmentKwh: 0 } };
    const tabularCsv = "End Uses\n,,Electricity [kWh]\n,Interior Equipment,7\n,Total End Uses,120";
    expect(parseAnnualEnergyResults({ meterCsv, summaryJson }, 100).endUses.equipmentKwh).toBe(0);
    expect(parseAnnualEnergyResults({ meterCsv, tabularCsv }, 100).endUses.equipmentKwh).toBe(7);
  });
});
