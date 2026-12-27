// SPDX-License-Identifier: Apache-2.0
import { applyAnnualRunPeriodToEpJson } from "../src/epjson/annual-run-period";

function requests(doc: Record<string, unknown>, meters?: string[]) {
  const { epJson } = applyAnnualRunPeriodToEpJson(doc, meters ? { meters } : {});
  return Object.values(epJson["Output:Meter"] as Record<string, { key_name: string; reporting_frequency: string }>);
}

it.each(["FuelOilNo1", "FuelOilNo2", "Diesel", "Gasoline", "Coal", "OtherFuel1", "OtherFuel2"])(
  "requests the monthly %s facility meter when a heating coil uses that fuel",
  (fuel) => {
    const doc = { "Coil:Heating:Fuel": { Heater: { fuel_type: fuel } } };
    expect(requests(doc)).toContainEqual({ key_name: `${fuel}:Facility`, reporting_frequency: "Monthly" });
  },
);

it("preserves hourly requests and adds each selected equipment fuel once", () => {
  const hourly = { key_name: "Diesel:Facility", reporting_frequency: "Hourly" };
  const doc = {
    "Output:Meter": { Backup: hourly },
    "WaterHeater:Mixed": { Tank: { heater_fuel_type: "FuelOilNo2" } },
    OtherEquipment: { A: { fuel_type: "diesel" }, B: { fuel_type: "Diesel" } },
  };
  const rows = requests(applyAnnualRunPeriodToEpJson(doc).epJson);
  expect(rows).toContainEqual(hourly);
  expect(rows).toContainEqual({ key_name: "FuelOilNo2:Facility", reporting_frequency: "Monthly" });
  expect(rows.filter((r) => r.key_name === "Diesel:Facility" && r.reporting_frequency === "Monthly")).toHaveLength(1);
  expect(requests(doc, [])).toEqual([hourly]);
});

it("ignores fuel names outside equipment fuel fields", () => {
  const rows = requests({ OtherEquipment: { Diesel: { fuel_type: "NaturalGas", schedule_name: "Coal" } } });
  expect(rows.map((r) => r.key_name)).not.toContain("Diesel:Facility");
  expect(rows.map((r) => r.key_name)).not.toContain("Coal:Facility");
});
