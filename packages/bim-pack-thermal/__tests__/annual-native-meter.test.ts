// SPDX-License-Identifier: Apache-2.0
import { parseAnnualEnergyResults } from "../src/epjson/annual-and-scenarios";

describe("EnergyPlus native CSV with a single facility meter", () => {
  const months = "January February March April May June July August September October November December".split(" ");
  const header = "Date/Time,Electricity:Facility [J](Monthly)";
  const rows = months.map((name, i) => {
    const days = new Date(Date.UTC(2025, i + 1, 0)).getUTCDate();
    return ` ${name},,${days * 24 * 3600000}.0`;
  });

  it("reads a constant 1 kW for the year with the extra separator emitted by OutputControl:Files", () => {
    const result = parseAnnualEnergyResults([header, ...rows].join("\r\n"), 100);
    expect(result.totalSiteKwh).toBe(8760);
    expect(result.monthlyKwh.slice(0, 2)).toEqual([744, 672]);
    expect(result.incompleteYear).toBeUndefined();
  });

  it("keeps measured zero in a complete daily file", () => {
    const days = Array.from({ length: 365 }, (_, i) => {
      const date = new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(5, 10).replace("-", "/");
      return ` ${date}  24:00:00,,0.0`;
    });
    const meterCsv = ["Date/Time,NaturalGas:Facility [J](Daily)", ...days].join("\n");
    const result = parseAnnualEnergyResults({ meterCsv }, 100);
    expect(result.incompleteYear).toBeUndefined();
    expect(result.monthlyKwh).toEqual(Array(12).fill(0));
  });

  it("does not borrow gas readings for a missing electricity column", () => {
    const meterCsv = [`${header},NaturalGas:Facility [J](Monthly)`, ...rows].join("\n");
    const result = parseAnnualEnergyResults({ meterCsv }, 100);
    expect(result.incompleteYear).toBe(true);
    expect(result.totalSiteKwh).toBe(8760);
  });

  it("does not shift individual rows when the declared column has readings", () => {
    const meterCsv = [header, rows[0]?.replace(",,", ","), ...rows.slice(1)].join("\n");
    const result = parseAnnualEnergyResults({ meterCsv }, 100);
    expect(result.incompleteYear).toBe(true);
    expect(result.totalSiteKwh).toBe(744);
  });
});
