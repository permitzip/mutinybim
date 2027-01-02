/**
 * @jest-environment node
 *
 * Tests for `mech.erv_psychrometric_sizing` (ASHRAE Fundamentals Ch. 1,
 * AHRI 1060, ASHRAE 90.1-2022 §6.5.6.1, ASHRAE HVAC Systems & Equipment Ch. 26)
 * and its live `CALC_SHEET_POINT` sheet block.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import {
  ERV_MIN_FAN_KW_FOR_COP,
  ervDecimals,
  ERV_PSYCHROMETRIC_SHEET,
  ERV_PSYCHROMETRIC_SHEET_ID,
  ERV_PSYCHROMETRIC_SIZING_CALC_ID,
  ashrae901EnergyRecoveryRule,
  ervPsychrometricInputsFromOptions,
  ervPsychrometricSheetOptions,
  runErvPsychrometricSizing,
  type ErvPsychrometricSizingInput,
} from "../src";

installFirstPartyAddOns();
const registry = builtinCalcRegistry();

const BASE_WHEEL: ErvPsychrometricSizingInput = {
  mark: "ERV-1",
  device_type: "enthalpy_wheel",
  oa_cfm: 3000,
  ea_cfm: 3000,
  supply_cfm: 3000,
  elevation_ft: 0,
  sensible_effectiveness: 0.75,
  latent_effectiveness: 0.7,
  eatr_pct: 0,
  oacf: 1,
  climate_zone: "4A",
  operating_hours_per_year: 3500,
  cooling: { oa_db_f: 95, oa_wb_f: 75, ea_db_f: 75, ea_rh_pct: 50 },
  heating: { oa_db_f: 15, oa_rh_pct: 70, ea_db_f: 70, ea_rh_pct: 35 },
  oa_pd_inwg: 0.75,
  ea_pd_inwg: 0.75,
  fan_efficiency: 0.65,
  motor_efficiency: 0.9,
};

const EMPTY_MODEL: ModelState = {
  modelId: "erv-test",
  revision: 0 as ModelState["revision"],
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

describe("mech.erv_psychrometric_sizing physics and standards", () => {
  it("preserves adverse latent transfer and refuses unverified savings", () => {
    const dry = runErvPsychrometricSizing({
      ...BASE_WHEEL, heating: undefined, climate_zone: undefined,
      cooling: { oa_db_f: 95, oa_rh_pct: 10, ea_db_f: 75, ea_rh_pct: 50 },
    }).detail;
    const cool = dry.cooling!;
    expect(cool.sensible_mbh).toBeGreaterThan(0);
    expect(cool.latent_mbh).toBeLessThan(0);
    expect(cool.sensible_mbh + cool.latent_mbh).toBeCloseTo(cool.total_mbh, 8);
    expect(dry.status).toBe("NOT_EVALUATED");
    expect(dry.code_check.recovery_required).toBeNull();
    const neutral = runErvPsychrometricSizing({
      ...BASE_WHEEL, cooling: { oa_db_f: 75, oa_rh_pct: 50, ea_db_f: 75, ea_rh_pct: 50 },
    }).detail;
    expect(neutral.cooling!.coil_load_reduction_pct).toBeNull();
    expect(neutral.status).not.toBe("PASS");
  });

  it("computes altitude-corrected ASHRAE Ch. 1 psychrometrics and dual-season recovery", () => {
    const sea = runErvPsychrometricSizing(BASE_WHEEL).detail;
    const denver = runErvPsychrometricSizing({ ...BASE_WHEEL, elevation_ft: 5280 }).detail;

    expect(sea.barometric_pressure_psia).toBeCloseTo(14.696, 2);
    expect(denver.barometric_pressure_psia).toBeCloseTo(12.10, 2);
    expect(denver.cooling!.sensible_factor_ip).toBeLessThan(sea.cooling!.sensible_factor_ip * 0.85);
    expect(denver.cooling!.total_factor_ip).toBeLessThan(sea.cooling!.total_factor_ip * 0.85);

    // Sensible + latent equals total recovered load
    const cool = sea.cooling!;
    expect(cool.sensible_mbh + cool.latent_mbh).toBeCloseTo(cool.total_mbh, 6);
    expect(cool.total_tons).toBeCloseTo(cool.total_mbh / 12, 6);
    expect(cool.sa.db_f).toBeCloseTo(80.0, 1);
    expect(cool.err_net).toBeGreaterThan(0.7);
    expect(cool.coil_load_reduction_pct).toBeCloseTo(cool.err_apparent * 100, 1);

    const heat = sea.heating!;
    expect(heat.sensible_mbh + heat.latent_mbh).toBeCloseTo(heat.total_mbh, 6);
    expect(heat.la.db_f).toBeCloseTo(28.75, 1);
    expect(sea.frost.frost_risk).toBe(false);
    expect(sea.frost.preheat_mbh).toBe(0);
    expect(sea.status).toBe("PASS");
  });

  it("handles all five recovery device types and refuses latent effectiveness on sensible-only devices", () => {
    for (const device of ["enthalpy_wheel", "enthalpy_core"] as const) {
      const r = registry.run({
        calc: ERV_PSYCHROMETRIC_SIZING_CALC_ID,
        inputs: { ...BASE_WHEEL, device_type: device },
      });
      expect(r.ok).toBe(true);
    }

    for (const device of ["sensible_plate", "heat_pipe", "runaround_loop"] as const) {
      const ok = registry.run({
        calc: ERV_PSYCHROMETRIC_SIZING_CALC_ID,
        inputs: { ...BASE_WHEEL, device_type: device, latent_effectiveness: 0 },
      });
      expect(ok.ok).toBe(true);

      const bad = registry.run({
        calc: ERV_PSYCHROMETRIC_SIZING_CALC_ID,
        inputs: { ...BASE_WHEEL, device_type: device, latent_effectiveness: 0.4 },
      });
      expect(bad.ok).toBe(false);
      expect(!bad.ok && bad.reason).toContain("sensible-only");
    }
  });

  it("scales supply recovery by C_min/C_max for unbalanced airflows and applies EATR/OACF", () => {
    const balanced = runErvPsychrometricSizing({ ...BASE_WHEEL, cooling: BASE_WHEEL.cooling, heating: undefined }).detail;
    const unbalanced = runErvPsychrometricSizing({
      ...BASE_WHEEL,
      ea_cfm: 1800,
      eatr_pct: 6,
      oacf: 1.05,
      heating: undefined,
    });

    expect(unbalanced.detail.net_oa_cfm).toBeCloseTo(3000 * 0.94, 2);
    expect(unbalanced.detail.intake_oa_cfm).toBeCloseTo(3000 * 1.05, 2);
    expect(unbalanced.detail.cooling!.mass_flow_ratio_cmin_cmax).toBeLessThan(0.65);
    expect(unbalanced.detail.cooling!.total_mbh).toBeLessThan(balanced.cooling!.total_mbh * 0.7);
    expect(unbalanced.detail.cooling!.err_net).toBeLessThan(unbalanced.detail.cooling!.err_apparent);
    expect(unbalanced.issues.some((iss) => iss.severity === "warning" && iss.message.includes("EATR"))).toBe(true);
    expect(unbalanced.issues.some((iss) => iss.severity === "warning" && iss.message.includes("imbalance"))).toBe(true);
  });

  it("evaluates ASHRAE 90.1-2022 Tables 6.5.6.1-1 (<8,000 hrs) and 6.5.6.1-2 (>=8,000 hrs)", () => {
    // Table 6.5.6.1-1: CZ 3B is NR for < 8,000 hrs/yr
    const cz3bShort = ashrae901EnergyRecoveryRule("3B", 80, 20_000, 3500);
    expect(cz3bShort.table).toBe("Table 6.5.6.1-1");
    expect(cz3bShort.thresholdCfm).toBeNull();
    expect(cz3bShort.recoveryRequired).toBe(false);

    // Table 6.5.6.1-2: CZ 3B requires recovery at >= 8,000 hrs/yr above 120 cfm for >= 80% OA
    const cz3bLong = ashrae901EnergyRecoveryRule("3B", 80, 500, 8760);
    expect(cz3bLong.table).toBe("Table 6.5.6.1-2");
    expect(cz3bLong.thresholdCfm).toBe(120);
    expect(cz3bLong.recoveryRequired).toBe(true);
    expect(cz3bLong.requiredMinErr).toBe(0.6);

    // < 10% OA is never required
    const lowOa = ashrae901EnergyRecoveryRule("7", 8, 50_000, 8760);
    expect(lowOa.recoveryRequired).toBe(false);

    // Boundary < 200 cfm uses strict > (120 cfm in CZ 4A >= 80% OA)
    expect(ashrae901EnergyRecoveryRule("4A", 80, 120, 3500).recoveryRequired).toBe(false);
    expect(ashrae901EnergyRecoveryRule("4A", 80, 121, 3500).recoveryRequired).toBe(true);

    // Boundary >= 200 cfm uses >= (5,500 cfm in CZ 4A 30-40% OA)
    expect(ashrae901EnergyRecoveryRule("4A", 35, 5499, 3500).recoveryRequired).toBe(false);
    expect(ashrae901EnergyRecoveryRule("4A", 35, 5500, 3500).recoveryRequired).toBe(true);
  });

  it("flags winter exhaust frost risk, sizes exact OA preheat coil, and verifies zero frost after preheating", () => {
    const cold = runErvPsychrometricSizing({
      mark: "HRV-COLD",
      device_type: "sensible_plate",
      oa_cfm: 2000,
      ea_cfm: 2000,
      supply_cfm: 2000,
      sensible_effectiveness: 0.72,
      latent_effectiveness: 0,
      climate_zone: "7",
      heating: { oa_db_f: -10, oa_rh_pct: 80, ea_db_f: 70, ea_rh_pct: 35 },
    });

    expect(cold.detail.frost.frost_risk).toBe(true);
    expect(cold.detail.frost.la_db_f).toBeCloseTo(12.4, 1);
    expect(cold.detail.frost.frost_free_oa_db_f).toBeCloseTo(17.22, 1);
    expect(cold.detail.frost.preheat_mbh).toBeGreaterThan(65);
    expect(cold.detail.frost.mitigation_options.length).toBeGreaterThanOrEqual(2);
    expect(cold.issues.some((iss) => iss.severity === "warning" && iss.message.includes("frost"))).toBe(true);

    // Re-running with OA preheated to frost_free_oa_db_f clears frost risk (LA DB == 32 °F)
    const preheated = runErvPsychrometricSizing({
      mark: "HRV-PREHEATED",
      device_type: "sensible_plate",
      oa_cfm: 2000,
      ea_cfm: 2000,
      supply_cfm: 2000,
      sensible_effectiveness: 0.72,
      latent_effectiveness: 0,
      climate_zone: "7",
      heating: { oa_db_f: cold.detail.frost.frost_free_oa_db_f! + 0.1, oa_rh_pct: 30, ea_db_f: 70, ea_rh_pct: 35 },
    });
    expect(preheated.detail.frost.frost_risk).toBe(false);
    expect(preheated.detail.frost.la_db_f!).toBeGreaterThanOrEqual(32);
  });

  it("computes fan power penalty and thermal recovery COP accurately", () => {
    const res = runErvPsychrometricSizing(BASE_WHEEL).detail;
    const expectedFanKw = ((3000 * 0.75 + 3000 * 0.75) * 0.7457) / (6356 * 0.65 * 0.9);
    expect(res.fan_balance.fan_penalty_kw).toBeCloseTo(expectedFanKw, 4);
    expect(res.fan_balance.recovery_cop).toBeCloseTo(res.fan_balance.peak_recovered_kw_th / expectedFanKw, 2);
    expect(res.fan_balance.recovery_cop).toBeGreaterThan(15);
  });

  it("refuses invalid inputs cleanly (missing seasons, WB > DB, supply < OA, unknown keys)", () => {
    const noSeasons = registry.run({
      calc: ERV_PSYCHROMETRIC_SIZING_CALC_ID,
      inputs: { device_type: "enthalpy_wheel", oa_cfm: 1000, sensible_effectiveness: 0.7 },
    });
    expect(noSeasons.ok).toBe(false);

    const badWb = registry.run({
      calc: ERV_PSYCHROMETRIC_SIZING_CALC_ID,
      inputs: {
        ...BASE_WHEEL,
        cooling: { oa_db_f: 80, oa_wb_f: 85, ea_db_f: 75, ea_rh_pct: 50 },
      },
    });
    expect(badWb.ok).toBe(false);

    const badSupply = registry.run({
      calc: ERV_PSYCHROMETRIC_SIZING_CALC_ID,
      inputs: { ...BASE_WHEEL, oa_cfm: 3000, supply_cfm: 2000 },
    });
    expect(badSupply.ok).toBe(false);
  });
});

describe("mech.erv_psychrometric_sizing CALC_SHEET_POINT block", () => {
  it("round-trips typed inputs through flat sheet options and builds a live CalcSheet", () => {
    const built = ervPsychrometricSheetOptions(BASE_WHEEL);
    expect("options" in built).toBe(true);
    if (!("options" in built)) return;

    const roundTrip = ervPsychrometricInputsFromOptions(built.options);
    expect("inputs" in roundTrip).toBe(true);

    const spec = ERV_PSYCHROMETRIC_SHEET.build(EMPTY_MODEL, {
      options: built.options,
    });
    expect("refused" in spec).toBe(false);
    if ("refused" in spec) return;

    expect(spec.template).toBe(ERV_PSYCHROMETRIC_SHEET_ID);
    expect(spec.title).toContain("ERV-1");
    expect(spec.sections?.length).toBe(3);
    expect(spec.citations.length).toBeGreaterThanOrEqual(4);
    expect(spec.steps.some((s) => s.key === "fan_kw")).toBe(true);
    const allStrings = [
      spec.title,
      spec.result.label,
      ...spec.inputs.flatMap((inp) => [inp.label, inp.basis ?? ""]),
      ...spec.steps.map((st) => st.label),
      ...spec.citations.flatMap((c) => [c.section, c.note]),
      ...(spec.sections ?? []).flatMap((sec) => [sec.title, ...sec.headers, ...sec.rows.flat()]),
    ];
    for (const sVal of allStrings) {
      expect(sVal).not.toContain("|");
    }
  });

  /** The block as drawn: the worked COP line, the COP in the last table, and the whole text. */
  const drawn = (input: ErvPsychrometricSizingInput) => {
    const built = ervPsychrometricSheetOptions(input);
    if ("refused" in built) throw new Error(built.refused);
    const spec = ERV_PSYCHROMETRIC_SHEET.build(EMPTY_MODEL, { options: built.options });
    if ("refused" in spec) throw new Error(spec.refused);
    const evaluation = evaluateCalcSheet(EMPTY_MODEL, spec, { tables: { table: () => null }, limits: { project: [], firm: [] } });
    if ("refused" in evaluation) throw new Error(evaluation.refused);
    const { text, unresolved } = renderCalcSheet(spec, evaluation);
    return {
      step: evaluation.values.cop_th,
      fanStep: evaluation.values.fan_kw,
      stepText: text.split("\n").find((l) => l.startsWith("Thermal recovery to fan penalty COP"))?.split(" | ")[1],
      tableText: /COP (?:= )?([\d.,]+|not applicable)/.exec(text.split("\n").find((l) => l.startsWith("Core Fan Penalty")) ?? "")?.[1],
      tableKw: [...(text.split("\n").find((l) => l.startsWith("Core Fan Penalty")) ?? "").matchAll(/([\d.,]+) kW(?!_)/g)].map((m) => Number(m[1])),
      unresolved,
    };
  };
  const copOf = (input: ErvPsychrometricSizingInput) => runErvPsychrometricSizing(input);

  it.each([
    ["3,000 cfm", BASE_WHEEL],
    ["59 cfm", { ...BASE_WHEEL, oa_cfm: 59, ea_cfm: 59, supply_cfm: 59 }],
    ["10 cfm", { ...BASE_WHEEL, oa_cfm: 10, ea_cfm: 10, supply_cfm: 10 }],
    ["1 cfm and 1 °F", { ...BASE_WHEEL, oa_cfm: 1, ea_cfm: 1, supply_cfm: 1, cooling: undefined, heating: { oa_db_f: 69, oa_rh_pct: 50, ea_db_f: 70, ea_rh_pct: 50 } }],
    ["long fan and motor efficiencies", { ...BASE_WHEEL, fan_efficiency: 0.6543, motor_efficiency: 0.9127 }],
  ] as const)("prints the solver's own COP in the step and the table: %s", (_label, input) => {
    const cop = copOf(input).detail.fan_balance.recovery_cop;
    const sheet = drawn(input);
    expect(sheet.step! / cop).toBeCloseTo(1, 10);
    expect(sheet.tableText).toBe(sheet.stepText);
    expect(Number(sheet.tableText)).toBeCloseTo(cop, 2);
  });

  /** The double `steps` places away from a positive one. */
  const beside = (v: number, steps: number) => {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, v);
    view.setBigInt64(0, view.getBigInt64(0) + BigInt(steps));
    return view.getFloat64(0);
  };

  it.each([
    ["8.045, unequal pressure drops", 5.851276930594658, 4.787408397759266, 8.045],
    ["14.005, equal pressure drops", null, null, 14.005],
  ] as const)("prints one COP where the third decimal is a 5, and on the next numbers each side: %s", (_label, oaPd, eaPd, target) => {
    const at = (oa_pd_inwg: number, ea_pd_inwg = oa_pd_inwg) => ({ ...BASE_WHEEL, oa_pd_inwg, ea_pd_inwg });
    // COP goes as one over the pressure drop.
    const tuned = oaPd ?? copOf(at(1)).detail.fan_balance.recovery_cop / target;
    const cops = Array.from({ length: 17 }, (_, i) => {
      const input = at(beside(tuned, i - 8), eaPd ?? undefined);
      const run = copOf(input);
      const { recovery_cop: cop, fan_penalty_kw: fan } = run.detail.fan_balance;
      const sheet = drawn(input);
      expect([sheet.step, sheet.fanStep]).toEqual([cop, fan]);
      expect(sheet.tableText).toBe(sheet.stepText);
      expect(run.values.find((v) => v.key === "recovery_cop")?.value).toBe(Number(sheet.stepText));
      expect(run.steps.at(-1)?.detail).toContain(`COP = ${sheet.stepText}.`);
      return cop;
    });
    expect(Math.min(...cops)).toBeLessThan(target);
    expect(Math.max(...cops)).toBeGreaterThanOrEqual(target);
    expect(cops[8]).toBeCloseTo(target, 12);
  });

  it.each([["none", 0], ["next to none", 1e-7]] as const)("says a COP is not applicable when the fan power is %s", (_label, pd) => {
    const input = { ...BASE_WHEEL, oa_pd_inwg: pd, ea_pd_inwg: pd };
    const run = copOf(input);
    // The number stays a number for scripts that format it; the flag says not to use it.
    expect(run.detail.fan_balance).toMatchObject({ recovery_cop: 0, recovery_cop_applicable: false });
    expect(run.values.find((v) => v.key === "recovery_cop")?.value).toBeNull();
    expect(run.steps.at(-1)?.detail).toContain("recovery COP not applicable");
    expect(drawn(input)).toMatchObject({ step: undefined, stepText: undefined, tableText: "not applicable", unresolved: [] });
  });

  it("uses one cutoff for the solver and the sheet", () => {
    // Fan power is in proportion to the pressure drop, so these sit just under and just over the cutoff.
    const at = (pd: number) => ({ ...BASE_WHEEL, oa_pd_inwg: pd, ea_pd_inwg: pd });
    const fanKwPerInch = copOf(at(1)).detail.fan_balance.fan_penalty_kw;
    for (const [pd, applicable] of [[(ERV_MIN_FAN_KW_FOR_COP * 0.999) / fanKwPerInch, false], [(ERV_MIN_FAN_KW_FOR_COP * 1.001) / fanKwPerInch, true]] as const) {
      expect(copOf(at(pd)).detail.fan_balance.recovery_cop_applicable).toBe(applicable);
      expect(drawn(at(pd)).step !== undefined).toBe(applicable);
    }
  });

  it.each([["1 cfm", 1, 0.8], ["just over the cutoff", 3000, 1e-6]] as const)("never prints 0 kW of fan power beside a COP: %s", (_label, cfm, pd) => {
    const input = { ...BASE_WHEEL, oa_cfm: cfm, ea_cfm: cfm, supply_cfm: cfm, oa_pd_inwg: pd, ea_pd_inwg: pd };
    const run = copOf(input);
    const { fan_penalty_kw: fan, recovery_cop: cop, recovery_cop_applicable } = run.detail.fan_balance;
    expect(recovery_cop_applicable).toBe(true);
    const kw = drawn(input).tableKw;
    expect(kw).toHaveLength(3);
    for (const part of kw) expect(part).toBeGreaterThan(0);
    // Three figures, so heat over fan power worked by hand lands within 1% of the printed COP.
    expect(kw[2]! / fan).toBeCloseTo(1, 2);
    expect(run.detail.fan_balance.peak_recovered_kw_th / kw[2]! / cop).toBeCloseTo(1, 2);
    expect(run.values.find((v) => v.key === "fan_penalty_kw")?.value).toBeGreaterThan(0);
    expect(run.steps.at(-1)?.detail).not.toMatch(/\(0 kW\)|= 0 kW|e-\d/);
  });

  it("keeps the usual decimals for an ordinary fan power", () => {
    expect([0, 0.1, 2.345, 0.0213, 0.00001234].map((v) => ervDecimals(v, 3))).toEqual([3, 3, 3, 4, 7]);
  });

  it("refuses unknown sheet block options", () => {
    const refused = ERV_PSYCHROMETRIC_SHEET.build(EMPTY_MODEL, {
      options: { device_type: "enthalpy_wheel", bad_option: 1 },
    });
    expect("refused" in refused).toBe(true);
  });
});
