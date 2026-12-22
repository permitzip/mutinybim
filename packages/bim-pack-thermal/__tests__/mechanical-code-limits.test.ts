// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * IECC 2021 C403 limits, on both sides of each edge. The expected values are
 * written out from the published tables (up.codes, Department of Defense
 * adoption without amendments, read 2026-12-22), not computed from the module.
 */
import { buildCoolingCapacityTables, coolingStageAirflowParam, COOLING_TABLE_SOURCE_PARAM, readEnergyCodeUnitData } from "../src";
import { economizerEfficiencyException, energyRecoveryLimit, highLimitShutoff, IECC_CLIMATE_ZONES, ieccClimateZone, minimumCoolingEfficiency, minimumHeatingEfficiency, type EfficiencyRequirement, type HvacEquipmentClass, type IeccClimateZone } from "../src/mechanical-code-limits";
import { partTypeWith, syntheticSpec } from "./synthetic-unit-table";

const mins = (r: EfficiencyRequirement | null): string => (r ? r.minimums.map((m) => `${m.min} ${m.metric}`).join(", ") : "none");

describe("minimum efficiency", () => {
  it.each<[HvacEquipmentClass, number, boolean, string]>([
    ["split_air_conditioner", 64_999, true, "13.4 SEER2"],
    ["packaged_air_conditioner", 64_999, false, "13.4 SEER2"],
    ["packaged_air_conditioner", 65_000, true, "11.2 EER, 14.8 IEER"],
    ["packaged_air_conditioner", 65_000, false, "11 EER, 14.6 IEER"],
    ["packaged_air_conditioner", 134_999, false, "11 EER, 14.6 IEER"],
    ["packaged_air_conditioner", 135_000, true, "11 EER, 14.2 IEER"],
    ["packaged_air_conditioner", 135_000, false, "10.8 EER, 14 IEER"],
    ["packaged_air_conditioner", 239_999, false, "10.8 EER, 14 IEER"],
    ["packaged_air_conditioner", 240_000, true, "10 EER, 13.2 IEER"],
    ["packaged_air_conditioner", 759_999, false, "9.8 EER, 13 IEER"],
    ["packaged_air_conditioner", 760_000, true, "9.7 EER, 12.5 IEER"],
    ["packaged_air_conditioner", 760_000, false, "9.5 EER, 12.3 IEER"],
    ["split_heat_pump", 64_999, true, "14.3 SEER2"],
    ["packaged_heat_pump", 64_999, true, "13.4 SEER2"],
    ["packaged_heat_pump", 65_000, true, "11 EER, 14.1 IEER"],
    ["packaged_heat_pump", 134_999, false, "10.8 EER, 13.9 IEER"],
    ["packaged_heat_pump", 135_000, true, "10.6 EER, 13.5 IEER"],
    ["packaged_heat_pump", 239_999, false, "10.4 EER, 13.3 IEER"],
    ["packaged_heat_pump", 240_000, true, "9.5 EER, 12.5 IEER"],
    ["ptac", 6_999, true, "11.9 EER"],
    ["ptac", 15_001, true, "9.5 EER"],
    ["other", 100_000, true, "none"],
  ])("%s at %d Btu/h, electric or no heat %s", (cls, btuh, electric, expected) => {
    expect(mins(minimumCoolingEfficiency(cls, btuh, electric))).toBe(expected);
  });

  it("draws the terminal-unit line between 7,000 and 15,000 Btu/h", () => {
    // 14.0 − 0.300 × 9 = 11.3 EER; 3.7 − 0.052 × 9 = 3.232 COP.
    expect(minimumCoolingEfficiency("pthp", 9_000, true)?.minimums[0]?.min).toBeCloseTo(11.3);
    expect(minimumHeatingEfficiency("pthp", 9_000)?.minimums[0]?.min).toBeCloseTo(3.232);
    expect(mins(minimumHeatingEfficiency("pthp", 6_999))).toBe("3.3 COP47");
    expect(mins(minimumHeatingEfficiency("pthp", 15_001))).toBe("2.9 COP47");
  });

  it.each<[HvacEquipmentClass, number, string]>([
    ["split_heat_pump", 64_999, "7.5 HSPF2"],
    ["packaged_heat_pump", 64_999, "6.7 HSPF2"],
    ["packaged_heat_pump", 65_000, "3.4 COP47, 2.25 COP17"],
    ["packaged_heat_pump", 135_000, "3.3 COP47, 2.05 COP17"],
    ["packaged_heat_pump", 240_000, "3.2 COP47, 2.05 COP17"],
    ["packaged_air_conditioner", 65_000, "none"],
  ])("%s heating at %d Btu/h", (cls, btuh, expected) => {
    expect(mins(minimumHeatingEfficiency(cls, btuh))).toBe(expected);
  });
});

describe("economizer tables", () => {
  it("gives the high-limit setting for every zone", () => {
    const fixed = (zones: readonly IeccClimateZone[], f: number) => zones.forEach((z) => expect([z, highLimitShutoff(z, "fixed_dry_bulb")]).toEqual([z, { allowed: true, dryBulbF: f }]));
    fixed(["0B", "1B", "2B", "3B", "3C", "4B", "4C", "5B", "5C", "6B", "7", "8"], 75);
    fixed(["5A", "6A"], 70);
    fixed(["0A", "1A", "2A", "3A", "4A"], 65);
    expect(IECC_CLIMATE_ZONES.filter((z) => !highLimitShutoff(z, "differential_dry_bulb").allowed)).toEqual(["0A", "1A", "2A", "3A", "4A"]);
    expect(highLimitShutoff("4A", "fixed_enthalpy_fixed_dry_bulb")).toEqual({ allowed: true, dryBulbF: 75, enthalpyBtuLb: 28 });
    expect(highLimitShutoff("4A", "differential_enthalpy_fixed_dry_bulb")).toEqual({ allowed: true, dryBulbF: 75 });
  });

  it("holds the efficiency exception only for zones 2A to 4B", () => {
    expect(Object.fromEntries(IECC_CLIMATE_ZONES.flatMap((z) => { const v = economizerEfficiencyException(z); return v === undefined ? [] : [[z, v]]; }))).toEqual({ "2A": 0.1, "2B": 0.1, "3A": 0.15, "3B": 0.15, "4A": 0.2, "4B": 0.2 });
  });

  it("reads a climate zone the way the tables name it", () => {
    expect([" 4a ", "7", "7B", "8", "9A", "4", ""].map(ieccClimateZone)).toEqual(["4A", "7", "7", "8", null, null, null]);
  });
});

describe("energy recovery tables", () => {
  // One printed row each, at the low edge of every column.
  const row = (zone: IeccClimateZone, hours: "under_8000" | "8000_or_more"): string =>
    [10, 20, 30, 40, 50, 60, 70, 80].map((pct) => { const l = energyRecoveryLimit(zone, pct, hours); return l ? `${l.inclusive ? "" : ">"}${l.cfm}` : "NR"; }).join(" ");

  it.each<[readonly IeccClimateZone[], string]>([
    [["3B", "3C", "4B", "4C", "5B"], "NR NR NR NR NR NR NR NR"],
    [["0B", "1B", "2B", "5C"], "NR NR NR NR 26000 12000 5000 4000"],
    [["6B"], "28000 26500 11000 5500 4500 3500 2500 1500"],
    [["0A", "1A", "2A", "3A", "4A", "5A", "6A"], "26000 16000 5500 4500 3500 2000 1000 >120"],
    [["7", "8"], "4500 4000 2500 1000 >140 >120 >100 >80"],
  ])("Table (1), under 8,000 h/yr: %s", (zones, expected) => {
    for (const z of zones) expect([z, row(z, "under_8000")]).toEqual([z, expected]);
  });

  it.each<[readonly IeccClimateZone[], string]>([
    [["3C"], "NR NR NR NR NR NR NR NR"],
    [["0B", "1B", "2B", "3B", "4C", "5C"], "NR 19500 9000 5000 4000 3000 1500 120"],
    [["0A", "1A", "2A", "3A", "4B", "5B"], "2500 2000 1000 500 140 120 100 80"],
    [["4A", "5A", "6A", "6B", "7", "8"], "200 130 100 80 70 60 50 40"],
  ])("Table (2), 8,000 h/yr or more: %s", (zones, expected) => {
    for (const z of zones) expect([z, row(z, "8000_or_more")]).toEqual([z, expected]);
  });

  it("changes column at the printed percent, and has none under 10%", () => {
    expect(energyRecoveryLimit("4A", 9.99, "under_8000")).toBeNull();
    expect(energyRecoveryLimit("4A", 29.99, "under_8000")?.cfm).toBe(16_000);
    expect(energyRecoveryLimit("4A", 30, "under_8000")?.cfm).toBe(5_500);
    expect(energyRecoveryLimit("4A", 100, "under_8000")).toEqual({ cfm: 120, inclusive: false });
  });
});

describe("reading a unit's data", () => {
  const plain = { ...partTypeWith({}, []), familyName: "Unit", typeName: "Gas heat unit", connectors: [], instanceParams: [], typeParams: [], typeValues: {} } as never;
  const read = (values: Record<string, number | string | boolean>, given?: Record<string, number | string | boolean>) => readEnergyCodeUnitData({ def: plain, values, ...(given ? { given } : {}) });

  it("never takes nominal tons as the rated capacity", () => {
    const { cooling } = read({ cooling_tons: 5 });
    expect(cooling).toEqual({ kind: "unknown", reason: expect.stringContaining("5 nominal tons") });
    expect(read({}).cooling).toEqual({ kind: "unknown", reason: expect.stringContaining("no rated cooling capacity") });
  });

  it("keeps an exact capacity exact in each stored unit", () => {
    expect([read({ cooling_capacity_btuh: 54_000 }), read({ cooling_mbh: 54 })].map((d) => d.cooling)).toEqual([expect.objectContaining({ btuh: 54_000 }), expect.objectContaining({ btuh: 54_000 })]);
    expect(read({ cooling_capacity_btuh: 54_000 }, { cooling_capacity_btuh: 53_900 }).cooling).toEqual({ kind: "rated", btuh: 53_900, from: "cooling_capacity_btuh, given for this check" });
  });

  it("doesn't take the heating type from the type's name, and reports what it can't read", () => {
    const d = read({ economizer: "yes", ieer: -1, energy_code_exceptions: "economizer:heat_recovery economizer:other" });
    expect(d.heatingType).toBeUndefined();
    expect([d.economizer, d.ieer]).toEqual([undefined, undefined]);
    expect(d.exceptions).toEqual(["economizer:heat_recovery"]);
    expect(d.issues).toHaveLength(3);
  });

  it("reads an economizer from a yes or no, or from the outdoor air section the energy model reads", () => {
    const withSections = (params: Record<string, string | boolean>, typeValues: Record<string, string | boolean> = {}, given?: Record<string, string>) => {
      const section = (sectionId: string) => ({ kind: "section" as const, sectionId });
      const sections = [{ id: "in", name: "1", role: "intake" }, { id: "oa", name: "2", role: "damper", params }, { id: "mix", name: "3", role: "mixing_box" }];
      const sectionLinks = [{ id: "a", from: section("in"), to: section("oa") }, { id: "b", from: section("oa"), to: section("mix") }];
      const d = readEnergyCodeUnitData({ def: { ...(plain as object), sections, sectionLinks, typeValues } as never, sections, ...(given ? { given } : {}) });
      return [d.economizer?.value, d.issues.length];
    };
    expect([true, false].map((economizer) => read({ economizer })).map((d) => [d.economizer?.value, d.issues.length])).toEqual([["air", 0], ["none", 0]]);
    expect(withSections({ control: "modulating", economizer: true })).toEqual(["air", 0]);
    expect(withSections({ control: "modulating", economizer: false })).toEqual(["none", 0]);
    expect(withSections({ control: "fixed" })).toEqual(["none", 0]);
    // A modulating damper alone can be for demand control ventilation.
    expect(withSections({ control: "modulating" })).toEqual([undefined, 0]);
    expect(withSections({ control: "fixed" }, { economizer: "water" })).toEqual(["water", 0]);
    // The type and its sections disagree: not stated, with the reason, until someone settles it.
    expect(withSections({ control: "fixed" }, { economizer: "air" })).toEqual([undefined, 1]);
    expect(withSections({ control: "modulating", economizer: true }, { economizer: "none" })).toEqual([undefined, 1]);
    expect(withSections({ control: "fixed" }, {}, { economizer: "air" })).toEqual(["air", 0]);
  });

  it("reads the capacity tables mech.unit_selection uses: net as rated, gross only as an upper bound", () => {
    const from = (spec: ReturnType<typeof syntheticSpec>) => {
      const built = buildCoolingCapacityTables(spec);
      expect(built.issues).toEqual([]);
      return readEnergyCodeUnitData({ def: { ...(plain as object), curves: built.curves, typeValues: { [COOLING_TABLE_SOURCE_PARAM]: "Synthetic", ...Object.fromEntries(built.stageAirflowCfm.map((c, i) => [coolingStageAirflowParam(i + 1), c])) } } as never }).cooling;
    };
    // The synthetic top stage is 60,000 Btu/h at 80/67 °F entering and 95 °F outdoor.
    expect(from(syntheticSpec())).toMatchObject({ kind: "gross_only", grossBtuh: 60_000 });
    const net = syntheticSpec();
    expect(from({ ...net, basis: "net", stages: net.stages.map((s) => ({ ...s, indoorFanW: 700 })) })).toMatchObject({ kind: "rated", btuh: 60_000 });
  });
});
