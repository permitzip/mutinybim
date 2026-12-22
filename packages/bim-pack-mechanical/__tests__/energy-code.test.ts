// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * HVAC equipment against IECC 2021 C403: both sides of each threshold, missing
 * data, and one worked four-unit building. All units are synthetic. Needs
 * licensed review: a licensed engineer has not reviewed this method.
 */
import { CalcRegistry } from "@permitzip/bim-calc";
import { asElementId, asRevision, DEFAULT_SETTINGS, planCommit, withUpgradePolicy, type Command, type ModelState, type ParamValue } from "@permitzip/bim-kernel";
import { SPACE_USE_LIBRARY_ID } from "@permitzip/bim-library";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import type { EnergyCodeUnitData, RatedCooling } from "@permitzip/bim-pack-thermal";
import { ENERGY_CODE_CALCS, energyCodeOptionRule, energyCodeStatus, evaluateBuildingEconomizer, evaluateEnergyCode, type EnergyCodeCheckDetail, type EnergyCodeCheckId, type EnergyCodeProject, type ServedSpace } from "../src";

type Facts = { readonly [K in Exclude<keyof EnergyCodeUnitData, "cooling" | "exceptions" | "issues">]?: EnergyCodeUnitData[K] extends { readonly value: infer V } | undefined ? V : never };
const rated = (btuh: number): RatedCooling => ({ kind: "rated", btuh, from: "test" });
function dataOf(cooling: number | RatedCooling, facts: Facts = {}, exceptions: EnergyCodeUnitData["exceptions"] = []): EnergyCodeUnitData {
  return { ...Object.fromEntries(Object.entries(facts).map(([k, value]) => [k, { value, from: "test" }])), cooling: typeof cooling === "number" ? rated(cooling) : cooling, exceptions, issues: [] } as EnergyCodeUnitData;
}
const ZONE_4A: EnergyCodeProject = { climateZone: "4A", zoneNote: "climate zone 4A", groupR: false };
const NO_ZONE: EnergyCodeProject = { climateZone: null, zoneNote: "the site's climate zone isn't stated", groupR: false };
const UNKNOWN_SIZE: RatedCooling = { kind: "unknown", reason: "no rated cooling capacity is stated (cooling_capacity_btuh)" };

function answer(id: EnergyCodeCheckId, data: EnergyCodeUnitData, project: EnergyCodeProject = ZONE_4A, spaces: readonly ServedSpace[] | null = null) {
  return evaluateEnergyCode({ data, spaces }, project).find((c) => c.id === id)!;
}
const says = (...args: Parameters<typeof answer>): string => { const a = answer(...args); return `${a.requirement}/${a.provided}`; };

describe("air economizer, C403.5", () => {
  it.each<[number, boolean, string]>([
    [53_999, false, "not_required"], [54_000, false, "required"], [54_001, false, "required"],
    [269_999, true, "not_required"], [270_000, true, "required"],
  ])("%d Btu/h, Group R %s: %s", (btuh, groupR, expected) => {
    expect(answer("economizer", dataOf(btuh), { ...ZONE_4A, groupR }).requirement).toBe(expected);
  });

  it("excepts zones 0A to 1B and no other", () => {
    const at = (climateZone: EnergyCodeProject["climateZone"]) => answer("economizer", dataOf(120_000), { ...ZONE_4A, climateZone }).requirement;
    expect((["0A", "0B", "1A", "1B", "2A", "8"] as const).map(at)).toEqual(["not_required", "not_required", "not_required", "not_required", "required", "required"]);
  });

  it("takes the efficiency exception at the printed percent and not just under it", () => {
    const facts = { equipmentClass: "packaged_air_conditioner", heatingType: "electric_resistance", eer: 11.2 } as const;
    // 14.8 IEER × 1.20 = 17.76 in zone 4A.
    expect(answer("economizer", dataOf(90_000, { ...facts, ieer: 17.75 })).requirement).toBe("required");
    expect(answer("economizer", dataOf(90_000, { ...facts, ieer: 17.76 }))).toMatchObject({ requirement: "not_required", section: expect.stringContaining("exception 5") });
    // Zone 5A has no row in Table C403.5(2).
    expect(answer("economizer", dataOf(90_000, { ...facts, ieer: 30 }), { ...ZONE_4A, climateZone: "5A" }).requirement).toBe("required");
  });

  it("counts an exception only when it is claimed", () => {
    expect(answer("economizer", dataOf(60_000, {}, ["economizer:under_20_hours"]))).toMatchObject({ requirement: "not_required", reason: expect.stringContaining("Confirm it applies") });
  });

  it("is unknown without a rated capacity or a stated climate zone, and says which", () => {
    expect(answer("economizer", dataOf(UNKNOWN_SIZE))).toMatchObject({ requirement: "unknown", reason: expect.stringContaining("cooling_capacity_btuh") });
    expect(answer("economizer", dataOf(54_000), NO_ZONE)).toMatchObject({ requirement: "unknown", reason: expect.stringContaining("climate zone") });
    // Below the threshold the zone doesn't matter.
    expect(answer("economizer", dataOf(53_999), NO_ZONE).requirement).toBe("not_required");
  });

  it("uses a gross table only to settle that a unit is below the limit", () => {
    const gross = (grossBtuh: number): RatedCooling => ({ kind: "gross_only", grossBtuh, from: "table", reason: "the capacity table is gross" });
    expect([53_999, 54_000].map((g) => answer("economizer", dataOf(gross(g))).requirement)).toEqual(["not_required", "unknown"]);
  });

  it("says whether the unit has one", () => {
    expect([dataOf(60_000), dataOf(60_000, { economizer: "none" }), dataOf(60_000, { economizer: "air" })].map((d) => says("economizer", d))).toEqual(["required/unknown", "required/no", "required/yes"]);
  });
});

describe("what comes with an economizer", () => {
  it("asks for relief, high limit and fault detection exactly when an air economizer is required or fitted", () => {
    for (const id of ["economizer_relief", "economizer_high_limit", "economizer_fault_detection"] as const) {
      expect([id, answer(id, dataOf(53_999)).requirement]).toEqual([id, "not_required"]);
      expect([id, answer(id, dataOf(54_000)).requirement]).toEqual([id, "required"]);
      expect([id, answer(id, dataOf(36_000, { economizer: "air" })).requirement]).toEqual([id, "required"]);
      expect([id, answer(id, dataOf(120_000, { economizer: "water" })).requirement]).toEqual([id, "not_required"]);
      expect([id, says(id, dataOf(UNKNOWN_SIZE))]).toEqual([id, "unknown/unknown"]);
    }
  });

  it("checks the high-limit control and its setting for the zone", () => {
    const at = (facts: Facts, climateZone: EnergyCodeProject["climateZone"] = "4A") => answer("economizer_high_limit", dataOf(60_000, { economizer: "air", ...facts }), { ...ZONE_4A, climateZone }).provided;
    expect(at({ highLimit: "fixed_dry_bulb", highLimitF: 65 })).toBe("yes");
    expect(at({ highLimit: "fixed_dry_bulb", highLimitF: 65.1 })).toBe("no");
    expect(at({ highLimit: "fixed_dry_bulb" })).toBe("unknown");
    expect(at({ highLimit: "fixed_dry_bulb", highLimitF: 70 }, "5A")).toBe("yes");
    expect(at({ highLimit: "fixed_dry_bulb", highLimitF: 71 }, "5A")).toBe("no");
    expect(at({ highLimit: "differential_dry_bulb" })).toBe("no");
    expect(at({ highLimit: "differential_dry_bulb" }, "5A")).toBe("yes");
    expect(at({ highLimit: "fixed_enthalpy_fixed_dry_bulb", highLimitF: 75, highLimitBtuLb: 28 })).toBe("yes");
    expect(at({ highLimit: "fixed_enthalpy_fixed_dry_bulb", highLimitF: 75, highLimitBtuLb: 28.1 })).toBe("no");
    expect(at({ highLimit: "fixed_enthalpy_fixed_dry_bulb", highLimitF: 75 })).toBe("unknown");
    expect(at({ highLimit: "fixed_dry_bulb", highLimitF: 65 }, null)).toBe("unknown");
  });
});

describe("demand control ventilation, C403.7.1", () => {
  const room = (areaFt2: number | null, peoplePer1000Ft2: number | null): readonly ServedSpace[] => [{ name: "Room", areaFt2, peoplePer1000Ft2 }];
  const small = (facts: Facts) => dataOf(36_000, { economizer: "none", modulatingOutdoorDamper: false, zoning: "single_zone", ...facts });
  const dcv = (data: EnergyCodeUnitData, spaces: readonly ServedSpace[] | null) => answer("demand_control_ventilation", data, ZONE_4A, spaces).requirement;

  it("follows the economizer on a single-zone system", () => {
    expect([53_999, 54_000].map((b) => dcv(dataOf(b, { zoning: "single_zone", outdoorCfm: 300 }), room(400, 5)))).toEqual(["not_required", "required"]);
  });

  it("asks for it in a room over 500 ft² with 15 or more people per 1,000 ft²", () => {
    const air = small({ economizer: "air", outdoorCfm: 400 });
    expect(dcv(air, room(500, 15))).toBe("not_required");
    expect(dcv(air, room(501, 15))).toBe("required");
    expect(dcv(air, room(501, 14.9))).toBe("not_required");
  });

  it("brings a dense room in above 3,000 cfm of outdoor air, or with a modulating damper", () => {
    expect([3_000, 3_001].map((outdoorCfm) => dcv(small({ outdoorCfm }), room(800, 50)))).toEqual(["not_required", "required"]);
    expect(dcv(small({ outdoorCfm: 400, modulatingOutdoorDamper: true }), room(800, 50))).toBe("required");
  });

  it("applies the energy recovery and multiple-zone exceptions at their limits", () => {
    const big = (facts: Facts) => dataOf(120_000, { economizer: "air", ...facts });
    expect([49.9, 50].map((energyRecoveryRatioPct) => dcv(big({ zoning: "single_zone", energyRecoveryRatioPct }), null))).toEqual(["required", "not_required"]);
    expect([749, 750].map((outdoorCfm) => dcv(big({ zoning: "multiple_zone", outdoorCfm }), room(800, 50)))).toEqual(["not_required", "required"]);
  });

  it("is unknown when the rooms, their use or the zoning aren't known", () => {
    expect(dcv(small({ economizer: "air", outdoorCfm: 400 }), null)).toBe("unknown");
    expect(dcv(small({ economizer: "air", outdoorCfm: 400 }), room(800, null))).toBe("unknown");
    expect(dcv(dataOf(60_000, { outdoorCfm: 400 }), room(400, 5))).toBe("unknown");
    expect(dcv(dataOf(36_000, { zoning: "single_zone" }), room(800, 50))).toBe("unknown");
  });
});

describe("energy recovery, C403.7.4.2", () => {
  const erv = (supplyCfm: number, outdoorCfm: number, ventilationHours?: EnergyCodeProject["ventilationHours"], facts: Facts = {}) => answer("energy_recovery", dataOf(60_000, { supplyCfm, outdoorCfm, ...facts }), { ...ZONE_4A, ...(ventilationHours ? { ventilationHours } : {}) });

  it("compares the supply airflow with the zone's cell", () => {
    // 4A, 30 to 40% outdoor air: 5,500 cfm under 8,000 h/yr.
    expect(erv(5_499, 5_499 * 0.35, "under_8000").requirement).toBe("not_required");
    expect(erv(5_500, 5_500 * 0.35, "under_8000").requirement).toBe("required");
    // At 80% and more the cell is printed as more than 120 cfm.
    expect([120, 121].map((cfm) => erv(cfm, cfm, "under_8000").requirement)).toEqual(["not_required", "required"]);
    // 8,000 h/yr or more, 10 to 20%: 200 cfm.
    expect([199, 200].map((cfm) => erv(cfm, cfm * 0.15, "8000_or_more").requirement)).toEqual(["not_required", "required"]);
  });

  it("needs the hours only when they change the answer", () => {
    expect(erv(2_000, 300)).toMatchObject({ requirement: "unknown", reason: expect.stringContaining("hours of ventilation decide") });
    expect(erv(2_000, 190).requirement).toBe("not_required");
    expect(erv(6_000, 6_000).requirement).toBe("required");
  });

  it("checks the recovery ratio at 50%", () => {
    expect([49.9, 50].map((energyRecoveryRatioPct) => erv(6_000, 6_000, "under_8000", { energyRecoveryRatioPct }).provided)).toEqual(["no", "yes"]);
  });

  it("is unknown without either airflow or the zone, and says so for impossible airflows", () => {
    expect(answer("energy_recovery", dataOf(60_000, { supplyCfm: 2_000 }))).toMatchObject({ requirement: "unknown", reason: "State the design outdoor airflow." });
    expect(answer("energy_recovery", dataOf(60_000, { supplyCfm: 2_000, outdoorCfm: 600 }), NO_ZONE).requirement).toBe("unknown");
    expect(erv(1_000, 1_200, "under_8000").reason).toContain("Check both");
    expect(answer("energy_recovery", dataOf(60_000, { outdoorCfm: 0 })).requirement).toBe("not_required");
  });

  it("flags the cell both publications misprint", () => {
    expect(answer("energy_recovery", dataOf(60_000, { supplyCfm: 26_500, outdoorCfm: 26_500 * 0.25 }), { ...ZONE_4A, climateZone: "6B", ventilationHours: "under_8000" })).toMatchObject({ requirement: "required", reason: expect.stringContaining('"26,5000"') });
  });
});

describe("dampers, C403.7.7", () => {
  it("needs a motorized outdoor air damper at 4 cfm/ft² or less", () => {
    const at = (facts: Facts) => says("outdoor_damper", dataOf(60_000, { outdoorCfm: 400, ...facts }));
    expect(at({ outdoorDamperMotorized: true, outdoorDamperLeakage: 4 })).toBe("required/yes");
    expect(at({ outdoorDamperMotorized: true, outdoorDamperLeakage: 4.1 })).toBe("required/no");
    expect(at({ outdoorDamperMotorized: false, outdoorDamperLeakage: 3 })).toBe("required/no");
    expect(at({ outdoorDamperMotorized: true })).toBe("required/unknown");
    expect(says("outdoor_damper", dataOf(60_000))).toBe("unknown/unknown");
    expect(answer("outdoor_damper", dataOf(60_000, { outdoorCfm: 0 })).requirement).toBe("not_required");
  });

  it("allows a gravity exhaust damper only by height, zone or airflow", () => {
    const at = (facts: Facts, project: Partial<EnergyCodeProject> = {}) => answer("exhaust_damper", dataOf(36_000, { economizer: "none", exhaustCfm: 301, exhaustDamperMotorized: false, exhaustDamperLeakage: 20, ...facts }), { ...ZONE_4A, storiesAboveGrade: 3, ...project }).provided;
    expect(at({})).toBe("no");
    expect(at({ exhaustCfm: 300 })).toBe("yes");
    expect(at({}, { storiesAboveGrade: 2 })).toBe("yes");
    expect(at({}, { climateZone: "3A" })).toBe("yes");
    expect(answer("exhaust_damper", dataOf(36_000, { economizer: "none", exhaustCfm: 301, exhaustDamperMotorized: false, exhaustDamperLeakage: 20 })).provided).toBe("unknown");
    // 20 cfm/ft², or 40 when either dimension is under 24 in.
    expect(at({ exhaustDamperLeakage: 20.1 }, { storiesAboveGrade: 1 })).toBe("unknown");
    expect([23.9, 24].map((exhaustDamperMinIn) => at({ exhaustDamperLeakage: 40, exhaustDamperMinIn }, { storiesAboveGrade: 1 }))).toEqual(["yes", "no"]);
    expect(at({ exhaustDamperLeakage: 40.1, exhaustDamperMinIn: 12 }, { storiesAboveGrade: 1 })).toBe("no");
    expect([4, 4.1].map((exhaustDamperLeakage) => at({ exhaustDamperMotorized: true, exhaustDamperLeakage }))).toEqual(["yes", "no"]);
  });

  it("doesn't assume a unit has no exhaust opening", () => {
    expect(answer("exhaust_damper", dataOf(36_000, { economizer: "none" })).requirement).toBe("unknown");
    expect(answer("exhaust_damper", dataOf(36_000, { economizer: "none", exhaustCfm: 0 })).requirement).toBe("not_required");
  });
});

describe("fan power, C403.8.1", () => {
  const fan = (facts: Facts) => says("fan_power", dataOf(120_000, { heatingType: "gas", supplyCfm: 5_000, fanVolumeControl: "constant", ...facts }));
  it("applies above 5 hp", () => {
    expect([5, 5.1].map((fanMotorHp) => fan({ fanMotorHp }).split("/")[0])).toEqual(["not_required", "required"]);
    expect(fan({})).toBe("unknown/unknown");
  });
  it("passes on nameplate: 5,000 cfm × 0.0011 = 5.5 hp constant, × 0.0015 = 7.5 hp variable", () => {
    expect([5.5, 5.51].map((fanMotorHp) => fan({ fanMotorHp }))).toEqual(["required/yes", "required/unknown"]);
    expect([7.5, 7.51].map((fanMotorHp) => fan({ fanMotorHp, fanVolumeControl: "multiple_zone_variable" }))).toEqual(["required/yes", "required/unknown"]);
  });
  it("holds single-zone variable volume to the constant volume limit", () => {
    expect(fan({ fanMotorHp: 7.5, fanVolumeControl: "single_zone_variable" })).toBe("required/unknown");
  });
  it("passes on brake horsepower: 5,000 × 0.00094 = 4.7 bhp plus the stated adjustment", () => {
    expect([4.7, 4.71].map((fanBhp) => fan({ fanMotorHp: 7.5, fanBhp }))).toEqual(["required/yes", "required/unknown"]);
    // MERV 13 filters: 0.9 in. × 5,000 / 4,131 = 1.089 bhp, so 5.789 bhp.
    expect([5.78, 5.79].map((fanBhp) => fan({ fanMotorHp: 7.5, fanBhp, fanPressureAdjustmentHp: (0.9 * 5_000) / 4131 }))).toEqual(["required/yes", "required/no"]);
  });
  it("takes the table's deduction for electric heat", () => {
    // 0.2 in. × 5,000 / 4,131 = 0.242 bhp off 4.7.
    expect([4.45, 4.47].map((fanBhp) => fan({ fanMotorHp: 7.5, fanBhp, heatingType: "electric_resistance" }))).toEqual(["required/yes", "required/unknown"]);
  });
  it("leaves the volume control open unless both limits agree", () => {
    const open = (fanMotorHp: number, more: Facts = {}) => says("fan_power", dataOf(120_000, { heatingType: "gas", supplyCfm: 5_000, fanMotorHp, ...more }));
    expect([open(5.5), open(7), open(10, { fanBhp: 9, fanPressureAdjustmentHp: 0 })]).toEqual(["required/yes", "required/unknown", "required/no"]);
  });
});

describe("fan control, C403.8.6.1", () => {
  it("applies at 65,000 Btu/h", () => {
    expect([64_999, 65_000].map((b) => answer("fan_control", dataOf(b)).requirement)).toEqual(["not_required", "required"]);
    expect(answer("fan_control", dataOf(UNKNOWN_SIZE)).requirement).toBe("unknown");
  });
  it("needs 66% speed and 40% power or less, both stated", () => {
    const at = (facts: Facts) => answer("fan_control", dataOf(65_000, facts)).provided;
    expect(at({ fanLowSpeedPct: 66, fanLowPowerPct: 40 })).toBe("yes");
    expect(at({ fanLowSpeedPct: 67, fanLowPowerPct: 40 })).toBe("no");
    expect(at({ fanLowSpeedPct: 66, fanLowPowerPct: 41 })).toBe("no");
    expect(at({ fanLowSpeedPct: 66 })).toBe("unknown");
  });
});

describe("minimum efficiency, C403.3.2", () => {
  const cool = (btuh: number, facts: Facts) => says("minimum_cooling_efficiency", dataOf(btuh, { equipmentClass: "packaged_air_conditioner", heatingType: "gas", ...facts }));
  it("needs every metric the row names", () => {
    expect([cool(64_999, { seer2: 13.4 }), cool(64_999, { seer2: 13.3 })]).toEqual(["required/yes", "required/no"]);
    expect([cool(65_000, { eer: 11, ieer: 14.6 }), cool(65_000, { eer: 11, ieer: 14.5 }), cool(65_000, { eer: 11 }), cool(65_000, { seer2: 20 })]).toEqual(["required/yes", "required/no", "required/unknown", "required/unknown"]);
  });
  it("is unknown without the class, the heat or the capacity", () => {
    const reason = (data: EnergyCodeUnitData) => { const a = answer("minimum_cooling_efficiency", data); return `${a.requirement}: ${a.reason}`; };
    expect(reason(dataOf(90_000, { heatingType: "gas" }))).toMatch(/^unknown: .*equipment_class/);
    expect(reason(dataOf(90_000, { equipmentClass: "packaged_air_conditioner" }))).toMatch(/^unknown: .*heating_type/);
    expect(reason(dataOf(UNKNOWN_SIZE, { equipmentClass: "packaged_air_conditioner", heatingType: "gas" }))).toMatch(/^unknown: .*cooling_capacity_btuh/);
    expect(reason(dataOf(90_000, { equipmentClass: "other", heatingType: "gas" }))).toMatch(/^unknown: .*doesn't hold/);
  });
  it("checks a heat pump's heating ratings, and never settles a gas furnace", () => {
    const heat = (btuh: number, facts: Facts) => says("minimum_heating_efficiency", dataOf(btuh, { equipmentClass: "packaged_heat_pump", heatingType: "heat_pump", ...facts }));
    expect([heat(64_999, { hspf2: 6.7 }), heat(64_999, { hspf2: 6.6 }), heat(65_000, { cop47: 3.4, cop17: 2.25 }), heat(65_000, { cop47: 3.4, cop17: 2.24 }), heat(65_000, { cop47: 3.4 })]).toEqual(["required/yes", "required/no", "required/yes", "required/no", "required/unknown"]);
    expect(says("minimum_heating_efficiency", dataOf(60_000, { heatingType: "gas", afue: 95 }))).toBe("required/unknown");
  });
});

describe("controls and electric heat", () => {
  it("asks for setback and automatic start unless an off-hours exception is claimed", () => {
    for (const [id, fact] of [["setback", "setbackControl"], ["automatic_start", "automaticStart"]] as const) {
      expect([says(id, dataOf(UNKNOWN_SIZE)), says(id, dataOf(24_000, { [fact]: true })), says(id, dataOf(24_000, { [fact]: false }))]).toEqual(["required/unknown", "required/yes", "required/no"]);
      expect(answer(id, dataOf(24_000, {}, ["off_hours:continuous"])).requirement).toBe("not_required");
    }
  });
  it("asks for a lockout on a heat pump's strip heat, and claims no size limit that the code doesn't have", () => {
    const heat = (facts: Facts) => says("electric_heat", dataOf(60_000, facts));
    expect(heat({ heatingType: "heat_pump", supplementalHeatKw: 10, supplementalHeatLockout: true })).toBe("required/yes");
    expect(heat({ heatingType: "heat_pump", supplementalHeatKw: 10 })).toBe("required/unknown");
    expect(heat({ heatingType: "heat_pump", supplementalHeatKw: 0 })).toBe("not_required/unknown");
    expect(heat({ heatingType: "heat_pump" })).toBe("unknown/unknown");
    expect(heat({})).toBe("unknown/unknown");
    expect(answer("electric_heat", dataOf(60_000, { heatingType: "electric_resistance", zoning: "single_zone" }))).toMatchObject({ requirement: "not_required", reason: expect.stringContaining("local amendments") });
    expect(heat({ heatingType: "electric_resistance", zoning: "multiple_zone" })).toBe("unknown/unknown");
  });
});

it("gives an unknown or open answer, with a reason, for a unit with no data at all", () => {
  for (const c of evaluateEnergyCode({ data: dataOf(UNKNOWN_SIZE), spaces: null }, NO_ZONE)) {
    expect([c.id, ["unknown", "not_confirmed"].includes(energyCodeStatus(c)), c.reason.length > 10]).toEqual([c.id, true, true]);
  }
});

describe("the building's cooling without economizers", () => {
  const units = (n: number, btuh: number, economizer?: "none" | "air") => Array.from({ length: n }, (_, i) => ({ label: `U${i}`, data: dataOf(btuh, economizer ? { economizer } : {}) }));
  it("allows the greater of 300,000 Btu/h and 20% of the total", () => {
    expect(evaluateBuildingEconomizer(units(6, 50_000, "none"), ZONE_4A).within).toBe("yes");
    expect(evaluateBuildingEconomizer(units(7, 50_000, "none"), ZONE_4A)).toMatchObject({ within: "no", withoutEconomizerBtuh: 350_000, limitBtuh: 300_000 });
    // 350,000 of 1,750,000 is 20%.
    expect(evaluateBuildingEconomizer([...units(7, 50_000, "none"), ...units(14, 100_000, "air")], ZONE_4A)).toMatchObject({ within: "yes", limitBtuh: 350_000 });
    expect(evaluateBuildingEconomizer(units(7, 50_000, "none"), { groupR: true }).limitBtuh).toBe(1_500_000);
  });
  it("is unknown when an unstated unit could pass the limit", () => {
    expect(evaluateBuildingEconomizer(units(7, 50_000), ZONE_4A)).toMatchObject({ within: "unknown", reason: expect.stringContaining("U0 (economizer)") });
    expect(evaluateBuildingEconomizer(units(2, 50_000), ZONE_4A).within).toBe("yes");
    expect(evaluateBuildingEconomizer([{ label: "X", data: dataOf(UNKNOWN_SIZE) }], ZONE_4A).within).toBe("unknown");
  });
});

// ---------------------------------------------------------------- a small synthetic building

const RTU = { heating_type: "gas", equipment_class: "packaged_air_conditioner", system_zoning: "single_zone" } as const;
const UNITS: Readonly<Record<string, Readonly<Record<string, ParamValue>>>> = {
  // 4 ton size: under the economizer limit.
  "RTU-1": { ...RTU, cooling_capacity_btuh: 48_000, supply_airflow_cfm: 1_600, outdoor_cfm: 150, seer2: 13.4, economizer: "none", automatic_start: true, setback_control: true },
  // The same product one size up, options unchanged.
  "RTU-2": { ...RTU, cooling_capacity_btuh: 60_000, supply_airflow_cfm: 2_000, outdoor_cfm: 190, seer2: 13.4, economizer: "none", automatic_start: true, setback_control: true },
  // 7.5 ton with every option.
  "RTU-3": { ...RTU, cooling_capacity_btuh: 88_000, supply_airflow_cfm: 3_000, outdoor_cfm: 290, eer: 11, ieer: 14.6, economizer: "air", economizer_high_limit: "fixed_dry_bulb", economizer_high_limit_f: 65, economizer_relief: "barometric", economizer_fault_detection: true, demand_control_ventilation: true, fan_low_speed_pct: 60, fan_low_power_pct: 35, automatic_start: true, setback_control: true },
  // Nominal tons only.
  "RTU-4": { cooling_tons: 5, supply_cfm: 2_000 },
};

function building(opts: { readonly climateZone?: string; readonly units?: typeof UNITS } = {}): ModelState {
  let m: ModelState = { modelId: "energy-code", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const add = (command: Command): void => {
    const d = withUpgradePolicy(() => true, () => planCommit(m, [], { idempotencyKey: `e-${m.revision}`, baseRevision: m.revision, actor: { id: "a", name: "A", kind: "human" }, command }, () => "2026-12-22T00:00:00Z"));
    if (!d.ok) throw new Error(d.error.message);
    m = d.model;
  };
  const kindOf = (v: ParamValue) => (typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "text") as "number" | "boolean" | "text";
  add({ type: "create_level", levelId: "L1", name: "Roof", elevationMm: 4000 });
  if (opts.climateZone) add({ type: "set_site_location", location: { latitudeDeg: 40, longitudeDeg: -90, elevationMm: 0, timeZoneOffsetHours: -6, label: "Synthetic site" }, climate: { climateZone: opts.climateZone } } as Command);
  Object.entries(opts.units ?? UNITS).forEach(([mark, typeValues], i) => {
    add({
      type: "place_part", partId: asElementId(mark.toLowerCase()), typeId: asElementId(`test:${mark.toLowerCase()}@1`), levelId: asElementId("L1"), position: { x: i * 4000, y: 0 }, mark,
      partType: {
        familyName: "Rooftop unit (synthetic)", typeName: mark, category: "mechanical_equipment", geometry: [{ kind: "box", center: [0, 0, 500], size: [2000, 1200, 1000] }], symbol: [{ kind: "rect", center: [0, 0], size: [2000, 1200] }], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "1" }, connectors: [], instanceParams: [],
        typeParams: Object.entries(typeValues).map(([name, v]) => ({ name, label: name, kind: kindOf(v) })), typeValues: { ...typeValues },
      },
    } as Command);
  });
  return m;
}
const registry = new CalcRegistry()
for (const calc of ENERGY_CODE_CALCS) registry.register(calc);
function check(model: ModelState, inputs: Record<string, unknown> = {}) {
  const r = registry.run({ calc: "mech.energy_code_check", inputs, model });
  if (!r.ok) throw new Error(r.reason);
  return { issues: r.run.issues.map((i) => i.message), values: Object.fromEntries(r.run.values.map((v) => [v.key, v.value])), detail: r.run.detail as EnergyCodeCheckDetail | null };
}
const statusOf = (d: EnergyCodeCheckDetail, unit: string) => Object.fromEntries(d.units.find((u) => u.label === unit)!.checks.map((c) => [c.id, energyCodeStatus(c)]));

describe("mech.energy_code_check on four units in zone 4A", () => {
  const run = check(building({ climateZone: "4A" }), { ventilation_hours: "under_8000", stories_above_grade: 1 });
  const d = run.detail!;

  it("shows what one size up brings in", () => {
    const options = ["economizer", "economizer_relief", "economizer_high_limit", "economizer_fault_detection", "demand_control_ventilation"];
    const pick = (u: string) => options.map((o) => statusOf(d, u)[o]);
    // RTU-1's DCV also depends on the rooms, which this model doesn't have.
    expect(pick("RTU-1")).toEqual(["not_required", "not_required", "not_required", "not_required", "unknown"]);
    expect(pick("RTU-2")).toEqual(["missing", "not_confirmed", "not_confirmed", "not_confirmed", "not_confirmed"]);
    expect(pick("RTU-3")).toEqual(["stated", "stated", "stated", "stated", "stated"]);
    expect(pick("RTU-4")).toEqual(["unknown", "unknown", "unknown", "unknown", "unknown"]);
    expect(statusOf(d, "RTU-3")).toMatchObject({ minimum_cooling_efficiency: "stated", fan_control: "stated", energy_recovery: "not_required" });
    expect(statusOf(d, "RTU-2")).toMatchObject({ minimum_cooling_efficiency: "stated", fan_control: "not_required" });
  });

  it("totals the results and names each unit's gap once", () => {
    const n = d.units.flatMap((u) => u.checks).length;
    expect(n).toBe(60);
    expect(run.values.units).toBe(4);
    expect(run.issues.filter((m) => m.startsWith("RTU-2: air economizer is required (C403.5)"))).toHaveLength(1);
    expect(run.issues.some((m) => m.startsWith("Occupancy not given"))).toBe(true);
    // 48,000 + 60,000 are without economizers; RTU-4's size is unknown.
    expect(d.building).toMatchObject({ within: "unknown", withoutEconomizerBtuh: 108_000, totalBtuh: 196_000 });
  });

  it("lays out the COMcheck values in kBtu/h with nothing filled in", () => {
    const rows = d.tables.comcheck.rows;
    expect(rows[2]).toMatchObject({ unit: "RTU-3", capacity: "88", full: "11 EER", part: "14.6 IEER", economizer: "air", zones: "single zone", heating: "Warm-air furnace", fuel: "Gas", cfm: "3,000", hp: "NOT STATED" });
    expect(rows[3]).toMatchObject({ unit: "RTU-4", capacity: "NOT STATED", cooling: "NOT STATED", condenser: "NOT STATED", economizer: "NOT STATED", cfm: "2,000" });
    for (const t of Object.values(d.tables)) for (const r of t.rows) expect(Object.keys(r).sort()).toEqual(t.columns.map((c) => c.key).sort());
  });

  it("takes values given for the check over the part's, and refuses what it can't use", () => {
    const given = (values: Record<string, unknown>) => check(building({ climateZone: "4A" }), { units: ["RTU-2"], given: { "RTU-2": values } });
    expect(statusOf(given({ cooling_capacity_btuh: 53_999 }).detail!, "RTU-2").economizer).toBe("not_required");
    expect(given({ economizer: "maybe" })).toMatchObject({ detail: null, issues: [expect.stringContaining("economizer is one of none, air, water")] });
    expect(given({ tonnage: 5 })).toMatchObject({ detail: null, issues: [expect.stringContaining("isn't a value this check reads")] });
    expect(check(building(), { given: { "RTU-9": { ieer: 12 } } }).issues[0]).toContain('"RTU-9", which isn\'t one of the units');
    expect(check(building(), { units: ["RTU-9"] }).detail).toBeNull();
  });

  it("checks a part type by its id", () => {
    expect(check(building({ climateZone: "4A" }), { units: ["test:rtu-2@1"] }).detail?.units[0]).toMatchObject({ label: "RTU-2" });
  });

  it("doesn't use an estimated or unknown climate zone", () => {
    const none = check(building());
    expect(none.detail).toMatchObject({ climateZone: null });
    expect(statusOf(none.detail!, "RTU-2").economizer).toBe("unknown");
    expect(none.issues[0]).toContain("climate zone isn't stated");
    expect(check(building(), { climate_zone: "9Z" }).detail?.climateZoneNote).toContain("isn't a climate zone");
  });

  it("leaves out a chiller and a chilled-water unit, and says so", () => {
    const m = building({ climateZone: "4A", units: { "CH-1": { cooling_capacity_btuh: 600_000 }, "RTU-1": UNITS["RTU-1"]! } });
    expect(check(m).detail).toMatchObject({ units: [{ label: "RTU-1" }], skipped: [expect.stringContaining("CH-1: states cooling but no supply airflow")] });
  });

  it("reads a served room's use and area from the model", () => {
    const base = building({ climateZone: "4A" });
    const common = { version: 1, authoredRev: {} } as const;
    const outline = [[0, 0], [12_000, 0], [12_000, 8_000], [0, 8_000]].map(([x, y]) => ({ x: x!, y: y! }));
    const m = { ...base, elements: { ...base.elements,
      room: { ...common, id: "room", kind: "space", number: "101", name: "Meeting", levelId: "L1", bounds: { kind: "outline", outline }, origin: { kind: "drawn" }, use: { libraryId: SPACE_USE_LIBRARY_ID, useId: "conference_meeting", name: "Conference and meeting rooms", revision: 1 } },
      zone: { ...common, id: "zone", kind: "zone", name: "Z", purpose: "thermal", spaceIds: ["room"], servedBy: "rtu-1" },
    } } as unknown as ModelState;
    const dcv = (inputs: Record<string, unknown>) => check(m, { units: ["RTU-1"], ...inputs }).detail!.units[0]!.checks.find((c) => c.id === "demand_control_ventilation")!;
    expect(dcv({}).input).toContain("1,033 ft² at 50 people/1,000 ft²");
    expect(dcv({}).requirement).toBe("unknown");
    expect(dcv({ given: { "RTU-1": { modulating_outdoor_damper: true } } }).requirement).toBe("required");
    expect(dcv({ given: { "RTU-1": { modulating_outdoor_damper: false } } }).requirement).toBe("not_required");
  });
});

describe("the energy-code-option-missing rule", () => {
  const lint = (m: ModelState) => {
    const engine = new LintEngine([energyCodeOptionRule]);
    engine.build(m);
    return engine.check({ config: DEFAULT_LINT_CONFIG });
  };
  const only = (values: Readonly<Record<string, ParamValue>>, climateZone: string | undefined = "4A") => lint(building({ ...(climateZone ? { climateZone } : {}), units: { "RTU-1": values } }));

  it("is one of the installed rules", () => {
    expect(activeLintRules().map((r) => r.id)).toContain("energy-code-option-missing");
  });

  it("warns once, naming the options, when a unit moves up a size without them", () => {
    expect(only(UNITS["RTU-1"]!)).toEqual([]);
    const [f, ...more] = only(UNITS["RTU-2"]!);
    expect(more).toEqual([]);
    expect(f).toMatchObject({ rule: "energy-code-option-missing", severity: "warning", elementIds: ["rtu-1"] });
    expect(f?.message).toBe("RTU-1 (60,000 Btu/h) needs under IECC 2021 C403: air economizer, relief air (not stated), demand control ventilation (not stated).");
    expect(f?.message.length).toBeLessThanOrEqual(160);
    expect(only(UNITS["RTU-3"]!)).toEqual([]);
  });

  it("warns at the threshold and not just under it", () => {
    const at = (cooling_capacity_btuh: number) => only({ cooling_capacity_btuh, supply_airflow_cfm: 1_800 }).length;
    expect([53_999, 54_000].map(at)).toEqual([0, 1]);
  });

  it("stays quiet without a rated capacity or a stated climate zone, or when an exception is claimed", () => {
    expect(only(UNITS["RTU-4"]!)).toEqual([]);
    expect(lint(building())).toEqual([]);
    expect(only({ cooling_capacity_btuh: 60_000, supply_airflow_cfm: 2_000, energy_code_exceptions: "economizer:heat_recovery" })).toEqual([]);
    expect(only({ cooling_capacity_btuh: 60_000, supply_airflow_cfm: 2_000 }, "1A")).toEqual([]);
  });
});
