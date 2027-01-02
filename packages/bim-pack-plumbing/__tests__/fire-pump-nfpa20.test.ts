// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Comprehensive verification of `plumbing.fire_pump_nfpa20` (NFPA 20-2022):
 *  - Standard rating selection (Table 4.28(a)), 140% target vs 150% ceiling
 *  - Direct suction and hydrant Q^1.85 flow-test interpolation
 *  - 3-point quadratic curve, churn <= 140%, overload >= 65%, and churn working-pressure check
 *  - Electric motor (Ch. 9 / NEC Art. 695 FLA, LRA, 125% feeder) & diesel engine (Ch. 11 derating & fuel tank)
 *  - Table 4.28(a) minimum pipe/fitting/valve sizes & §4.15.3.1 15 ft/s suction velocity check
 *  - Jockey pump & controller pressure setpoints (§4.26 & Annex A.4.26)
 *  - Live `plumbing.fire_pump_nfpa20` sheet block & script-kit round-trip (`fire-pump-nfpa20` example)
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinCalcRegistry, runReferenceCase } from "@permitzip/bim-calc";
import {
  BLOCKS_CALC_FEATURE,
  DEFAULT_SETTINGS,
  executeCommand,
  withUpgradePolicy,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { calcSheetSpecProblems, placeCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import {
  defineScript,
  plumbing,
  runScript,
  searchReference,
  sliceModel,
  type ScriptOutput,
} from "@permitzip/bim-script";
import firePumpExample from "../../bim-script/examples/fire-pump-nfpa20";
import {
  FIRE_PUMP_NFPA20_CALC_ID,
  FIRE_PUMP_NFPA20_REFERENCES,
  FIRE_PUMP_NFPA20_SHEET_ID,
  NFPA20_TABLE_4_28_A,
  firePumpNfpa20InputsFromOptions,
  firePumpNfpa20SheetOptions,
  firePumpNfpa20SheetSpec,
  runFirePumpNfpa20,
  type FirePumpNfpa20Result,
} from "../src";

installFirstPartyAddOns();
const registry = builtinCalcRegistry();

function emptyModel(): ModelState {
  const base: ModelState = {
    modelId: "nfpa20-test",
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  return withUpgradePolicy(() => true, () => {
    const res = executeCommand(base, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    if (!res.ok) throw new Error(res.error.message);
    return res.model;
  });
}

function runCalc(inputs: Record<string, unknown>): FirePumpNfpa20Result {
  const res = registry.run({ calc: FIRE_PUMP_NFPA20_CALC_ID, inputs });
  if (!res.ok) throw new Error(res.reason);
  return res.run.detail as FirePumpNfpa20Result;
}

describe("plumbing.fire_pump_nfpa20 hand-worked reference cases", () => {
  it.each(FIRE_PUMP_NFPA20_REFERENCES.map((c) => [c.label, c] as const))("%s", (_label, ref) => {
    const result = runReferenceCase(registry, ref);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.mismatches).toEqual([]);
  });
});

describe("plumbing.fire_pump_nfpa20 physics & NFPA 20-2022 compliance", () => {
  it("auto-selects standard ratings within 140% target and warns when explicit rating operates at 145% (<= 150%)", () => {
    const auto = runCalc({
      demand_flow_gpm: 725,
      demand_pressure_psi: 120,
      suction_static_psi: 50,
      suction_residual_psi: 40,
    });
    // 725 / 1.40 = 517.9 -> selects 750 gpm (96.7%) rather than 500 gpm (145%)
    expect(auto.ratedFlowGpm).toBe(750);
    expect(auto.status).toBe("PASS");

    const explicit145 = runCalc({
      demand_flow_gpm: 725,
      demand_pressure_psi: 120,
      suction_static_psi: 50,
      suction_residual_psi: 40,
      rated_flow_gpm: 500,
    });
    expect(explicit145.ratedFlowGpm).toBe(500);
    expect(explicit145.operatingPct).toBeCloseTo(145, 1);
    expect(explicit145.operatingPointOk).toBe(true);
    expect(explicit145.operatingWithinTarget).toBe(false);
    expect(explicit145.warnings.some((w) => w.includes("140%"))).toBe(true);

    const over150 = runCalc({
      demand_flow_gpm: 800,
      demand_pressure_psi: 120,
      suction_static_psi: 50,
      suction_residual_psi: 40,
      rated_flow_gpm: 500,
      rated_pressure_psi: 100,
    });
    expect(over150.operatingPointOk).toBe(false);
    expect(over150.failedChecks).toContain("operating_point");
    expect(over150.status).toBe("FAIL");
  });

  it("interpolates hydrant flow test via Hazen-Williams Q^1.85 and enforces positive suction at 150% flow", () => {
    // Static 60 psi, residual 40 psi at 1,000 gpm -> at 750 gpm: 60 - 20*(0.75^1.85) = 48.25 psi
    // At 150% of 750 gpm (1,125 gpm): 60 - 20*(1.125^1.85) = 35.14 psi
    const ok = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 125,
      flow_test: { static_psi: 60, residual_psi: 40, test_flow_gpm: 1000 },
    });
    expect(ok.suctionSource).toBe("flow_test");
    expect(ok.suctionStaticPsi).toBe(60);
    expect(ok.suctionResidualPsi).toBeCloseTo(60 - 20 * Math.pow(0.75, 1.85), 3);
    expect(ok.suctionPressure150Psi).toBeCloseTo(60 - 20 * Math.pow(1.125, 1.85), 3);
    expect(ok.suctionPositiveOk).toBe(true);

    // Weak municipal main: static 45, residual 15 at 800 gpm -> at 1,500 gpm (150% of 1,000): 45 - 30*(1500/800)^1.85 < 0!
    const negativeSuction = runCalc({
      demand_flow_gpm: 1000,
      demand_pressure_psi: 120,
      flow_test: { static_psi: 45, residual_psi: 15, test_flow_gpm: 800 },
      rated_flow_gpm: 1000,
    });
    expect(negativeSuction.suctionPressure150Psi).toBeLessThan(0);
    expect(negativeSuction.suctionPositiveOk).toBe(false);
    expect(negativeSuction.failedChecks).toContain("suction_positive_pressure");
    expect(negativeSuction.status).toBe("FAIL");

    // Local water purveyor 20 psi residual floor at 150% flow
    const purveyorFloor = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 125,
      suction_static_psi: 55,
      suction_residual_psi: 40,
      min_suction_150_psi: 25,
    });
    expect(purveyorFloor.suctionPressure150Psi).toBeCloseTo(23.25, 1);
    expect(purveyorFloor.suctionPositiveOk).toBe(false);
    expect(purveyorFloor.failedChecks).toContain("suction_positive_pressure");
  });

  it("checks NFPA 20 §6.2 curve bounds (churn <= 140%, overload >= 65%) and demand pressure delivery", () => {
    const highChurn = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 120,
      suction_static_psi: 40,
      suction_residual_psi: 35,
      rated_flow_gpm: 750,
      rated_pressure_psi: 90,
      churn_pressure_psi: 130, // 144.4% > 140%
      component_rating_psi: 300,
    });
    expect(highChurn.churnRatioOk).toBe(false);
    expect(highChurn.failedChecks).toContain("curve_churn_limit");

    const lowOverload = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 120,
      suction_static_psi: 40,
      suction_residual_psi: 35,
      rated_flow_gpm: 750,
      rated_pressure_psi: 90,
      overload_pressure_psi: 54, // 60% < 65%
    });
    expect(lowOverload.overloadRatioOk).toBe(false);
    expect(lowOverload.failedChecks).toContain("curve_overload_limit");

    const shortHead = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 140,
      suction_static_psi: 50,
      suction_residual_psi: 40,
      rated_flow_gpm: 750,
      rated_pressure_psi: 85, // 40 + 85 = 125 < 140
    });
    expect(shortHead.demandPressureOk).toBe(false);
    expect(shortHead.demandPressureMarginPsi).toBeCloseTo(-15, 2);
    expect(shortHead.failedChecks).toContain("demand_pressure_met");
  });

  it("flags churn overpressure on 175 psi components and passes when upgraded to 300 psi rating", () => {
    const fail175 = runCalc({
      demand_flow_gpm: 500,
      demand_pressure_psi: 155,
      suction_static_psi: 70,
      suction_residual_psi: 55,
      rated_flow_gpm: 500,
      component_rating_psi: 175,
    });
    expect(fail175.maxSystemPressurePsi).toBeCloseTo(190, 1);
    expect(fail175.pressureReliefOrHighRatingRequired).toBe(true);
    expect(fail175.status).toBe("FAIL");

    const pass300 = runCalc({
      demand_flow_gpm: 500,
      demand_pressure_psi: 155,
      suction_static_psi: 70,
      suction_residual_psi: 55,
      rated_flow_gpm: 500,
      component_rating_psi: 300,
    });
    expect(pass300.maxSystemPressurePsi).toBeCloseTo(190, 1);
    expect(pass300.pressureReliefOrHighRatingRequired).toBe(false);
    expect(pass300.status).toBe("PASS");
  });

  it("sizes electric motor (SF, FLA, LRA, 125% feeder) and diesel engine (altitude/temp derating & 1.10 gal/hp tank)", () => {
    // Sea-level cool diesel -> 0% derating
    const seaLevelDiesel = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 125,
      suction_static_psi: 55,
      suction_residual_psi: 40,
      driver_type: "diesel",
      elevation_ft: 200,
      ambient_temp_f: 70,
    });
    expect(seaLevelDiesel.elevationDeratePct).toBe(0);
    expect(seaLevelDiesel.temperatureDeratePct).toBe(0);
    expect(seaLevelDiesel.totalDeratePct).toBe(0);
    expect(seaLevelDiesel.dieselDerateFactor).toBe(1);
    expect(seaLevelDiesel.requiredDriverHp).toBeCloseTo(seaLevelDiesel.bhpPeak, 2);
    expect(seaLevelDiesel.selectedDriverHp).toBe(60); // peak bhp 55.78 -> 60 hp
    expect(seaLevelDiesel.minFuelTankGal).toBeCloseTo(66.0, 2); // 1.10 * 60
    expect(seaLevelDiesel.fullLoadAmps).toBeNull();

    // Undersized explicit electric motor fails driver_capacity
    const underMotor = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 125,
      suction_static_psi: 55,
      suction_residual_psi: 40,
      driver_type: "electric",
      driver_hp: 40, // required 48.51 hp
    });
    expect(underMotor.driverCapacityOk).toBe(false);
    expect(underMotor.failedChecks).toContain("driver_capacity");
    expect(underMotor.status).toBe("FAIL");
  });

  it("looks up NFPA 20 Table 4.28(a) sizes and auto-upsizes suction pipe when 150% velocity exceeds 15 ft/s", () => {
    expect(NFPA20_TABLE_4_28_A).toHaveLength(21);
    // 3,000 gpm demand / 1.40 = 2,143 -> auto-selects 2,500 gpm pump & 12" suction (above Table 4.28(a) 10" floor) to stay <= 15 ft/s
    const auto2500 = runCalc({
      demand_flow_gpm: 3000,
      demand_pressure_psi: 130,
      suction_static_psi: 45,
      suction_residual_psi: 45,
      component_rating_psi: 175,
    });
    expect(auto2500.ratedFlowGpm).toBe(2500);
    expect(auto2500.tableRow.suctionIn).toBe(10);
    expect(auto2500.tableRow.dischargeIn).toBe(10);
    expect(auto2500.tableRow.hoseValveCount).toBe(8);
    expect(auto2500.tableRow.testHeaderSupplyIn).toBe(10);
    expect(auto2500.selectedSuctionPipeIn).toBe(12);
    expect(auto2500.suctionVelocity150Fps).toBeLessThanOrEqual(15);
    expect(auto2500.suctionVelocityOk).toBe(true);
    expect(auto2500.status).toBe("PASS");

    // Undersized explicit suction pipe fails both Table 4.28(a) size and velocity
    const smallPipe = runCalc({
      demand_flow_gpm: 750,
      demand_pressure_psi: 125,
      suction_static_psi: 55,
      suction_residual_psi: 40,
      suction_pipe_in: 4, // Table 4.28(a) min is 6"
    });
    expect(smallPipe.suctionSizeOk).toBe(false);
    expect(smallPipe.suctionVelocityOk).toBe(false);
    expect(smallPipe.failedChecks).toEqual(expect.arrayContaining(["suction_pipe_size", "suction_velocity"]));
  });

  it("refuses conflicting or invalid inputs cleanly", () => {
    const both = registry.run({
      calc: FIRE_PUMP_NFPA20_CALC_ID,
      inputs: {
        demand_flow_gpm: 750,
        demand_pressure_psi: 125,
        suction_static_psi: 55,
        suction_residual_psi: 40,
        flow_test: { static_psi: 55, residual_psi: 40, test_flow_gpm: 750 },
      },
    });
    expect(both.ok).toBe(false);

    const inverted = registry.run({
      calc: FIRE_PUMP_NFPA20_CALC_ID,
      inputs: {
        demand_flow_gpm: 750,
        demand_pressure_psi: 125,
        suction_static_psi: 40,
        suction_residual_psi: 55,
      },
    });
    expect(inverted.ok).toBe(false);

    const nonStandardFlow = registry.run({
      calc: FIRE_PUMP_NFPA20_CALC_ID,
      inputs: {
        demand_flow_gpm: 750,
        demand_pressure_psi: 125,
        suction_static_psi: 55,
        suction_residual_psi: 40,
        rated_flow_gpm: 600,
      },
    });
    expect(nonStandardFlow.ok).toBe(false);
  });
});

describe("plumbing.fire_pump_nfpa20 live calc sheet block & script kit", () => {
  const ratedPump = { rated_flow_gpm: 750, rated_pressure_psi: 100, demand_pressure_psi: 110 } as const;
  function dischargeCells(input: Parameters<typeof plumbing.firePumpNfpa20Block>[0]) {
    const block = plumbing.firePumpNfpa20Block(input);
    expect(block.template).toBe(FIRE_PUMP_NFPA20_SHEET_ID);
    const saved: typeof block = JSON.parse(JSON.stringify(block));
    expect(firePumpNfpa20InputsFromOptions(saved.options)).toEqual({ inputs: input });
    const sheet = firePumpNfpa20SheetSpec(saved);
    if ("refused" in sheet) throw new Error(sheet.refused);
    const rows = sheet.sections?.[0]?.rows;
    return {
      rated: rows?.find((row) => row[0] === "100% Rated")?.[3],
      overload: rows?.find((row) => row[0] === "150% Overload")?.[3],
      demand: rows?.find((row) => row[0] === "Design demand")?.[3],
    };
  }

  it("keeps rated discharge at rated flow when demand changes on a saved pump block", () => {
    const flow_test = { static_psi: 55, residual_psi: 40, test_flow_gpm: 1000 };
    const atRating = { ...ratedPump, flow_test, demand_flow_gpm: 750 };
    const aboveRating = { ...atRating, demand_flow_gpm: 900 };
    // Rated discharge = 100 psi boost + 55 psi static - 15 psi drop scaled to 750 gpm.
    const expected = 100 + 55 - 15 * (750 / 1000) ** 1.85;
    expect(dischargeCells(atRating)).toEqual({ rated: "146.2 psi", overload: "101.3 psi", demand: "146.2 psi" });
    expect(dischargeCells(aboveRating)).toEqual({ rated: "146.2 psi", overload: "101.3 psi", demand: "130.7 psi" });
    expect(runCalc(aboveRating).dischargePressureAtRatedPsi).toBeCloseTo(expected, 8);
  });

  it.each([400, 750, 1000, 1125])("uses measured or flow-test suction at each discharge point for %i gpm demand", (flow) => {
    const input = { ...ratedPump, demand_pressure_psi: 125, demand_flow_gpm: flow };
    const direct = { ...input, suction_static_psi: 60, suction_residual_psi: 40 };
    const result = runCalc(direct);
    expect(result.dischargePressureAtRatedPsi).toBe(flow === 750 ? 140 : null);
    expect(result.dischargePressureAtOverloadPsi).toEqual(flow === 1125 ? expect.closeTo(105, 8) : null);
    expect(dischargeCells(direct)).toMatchObject({
      rated: flow === 750 ? "140.0 psi" : "Unavailable",
      overload: flow === 1125 ? "105.0 psi" : "Unavailable",
    });
    // The separate 150% suction check still evaluates the existing extrapolation.
    expect(result.suctionPressure150Psi).toBeCloseTo(60 - 20 * (1125 / flow) ** 1.85, 8);

    const tested = { ...input, flow_test: { static_psi: 60, residual_psi: 40, test_flow_gpm: 1000 } };
    expect(runCalc(tested).dischargePressureAtOverloadPsi).toBeCloseTo(65 + 60 - 20 * (1125 / 1000) ** 1.85, 8);
    expect(dischargeCells(tested)).toMatchObject({ rated: "148.3 psi", overload: "100.1 psi" });
  });

  it("does not infer either discharge from the 400 gpm reading alone", () => {
    const direct = {
      ...ratedPump,
      demand_flow_gpm: 400,
      demand_pressure_psi: 125,
      suction_static_psi: 60,
      suction_residual_psi: 60 - 20 * (400 / 1000) ** 1.85,
    };
    expect(dischargeCells(direct)).toMatchObject({ rated: "Unavailable", overload: "Unavailable" });
  });

  it("refuses incomplete direct suction readings", () => {
    expect(firePumpNfpa20SheetSpec({ options: { ...ratedPump, demand_flow_gpm: 750, suction_static_psi: 55 } }))
      .toHaveProperty("refused", expect.stringContaining("suction_residual_psi"));
  });

  it("round-trips flat block options, refuses unknown options, and evaluates cleanly via placeCalcSheet", () => {
    const input = {
      mark: "FP-2D",
      demand_flow_gpm: 1200,
      demand_pressure_psi: 145,
      flow_test: { static_psi: 65, residual_psi: 48, test_flow_gpm: 1200 },
      driver_type: "diesel" as const,
      elevation_ft: 4300,
      ambient_temp_f: 97,
      component_rating_psi: 300,
    };
    const built = firePumpNfpa20SheetOptions(input);
    expect("refused" in built).toBe(false);
    if ("refused" in built) return;

    const restored = firePumpNfpa20InputsFromOptions(built.options);
    expect("refused" in restored).toBe(false);
    if ("refused" in restored) return;
    expect(runFirePumpNfpa20(restored.inputs as typeof input).detail).toEqual(runFirePumpNfpa20(input).detail);

    const unknown = firePumpNfpa20SheetSpec({ options: { ...built.options, bogusOption: 1 } });
    expect("refused" in unknown).toBe(true);

    const placed = placeCalcSheet(
      emptyModel(),
      FIRE_PUMP_NFPA20_SHEET_ID,
      { options: built.options },
      { tables: { table: () => null }, limits: { project: [], firm: [] } },
    );
    expect("refused" in placed).toBe(false);
    if ("refused" in placed) return;
    expect(calcSheetSpecProblems(placed.spec)).toEqual([]);
    expect(placed.spec.title).toContain("FP-2D");
    expect(placed.evaluation.values.p_max_sys).toBeCloseTo(203, 1);
    expect(placed.evaluation.values.p_fp_start).toBeCloseTo(188, 1);
  });

  it("executes the fire-pump-nfpa20 example script end-to-end and discovers the helpers in searchReference", async () => {
    const hits = searchReference("NFPA 20 fire pump churn jockey", 5).map((h) => h.name);
    expect(hits).toContain("plumbing.firePumpNfpa20");

    const model = emptyModel();
    const slice = sliceModel(model, firePumpExample.manifest.reads, [], [BLOCKS_CALC_FEATURE]);
    const out = (await runScript(firePumpExample, {
      slice,
      values: {},
      scriptHash: "sha256:fire-pump-nfpa20",
    })) as ScriptOutput;
    expect(out.kind).toBe("edits");
    const fp1 = out.report?.find((r) => r.label === "FP-1 Electric Fire Pump (NFPA 20)")?.value as Record<string, unknown>;
    const fp2 = out.report?.find((r) => r.label === "FP-2D Diesel Fire Pump (NFPA 20)")?.value as Record<string, unknown>;
    expect(fp1).toMatchObject({
      status: "PASS",
      ratedFlowGpm: 750,
      ratedPressurePsi: 85,
      dischargePressureAtRatedPsi: 125,
      dischargePressureAtOverloadPsi: null,
      maxSystemPressurePsi: 157,
      driverHp: 50,
      suctionPipeIn: 6,
      jockeyFlowGpm: 10,
      firePumpStartPsi: 142,
    });
    expect(fp2).toMatchObject({
      status: "PASS",
      ratedFlowGpm: 1000,
      ratedPressurePsi: 115,
      dischargePressureAtRatedPsi: expect.closeTo(115 + 65 - 17 * (1000 / 1200) ** 1.85, 8),
      dischargePressureAtOverloadPsi: expect.closeTo(115 * 0.65 + 65 - 17 * (1500 / 1200) ** 1.85, 8),
      maxSystemPressurePsi: 203,
      totalDeratePct: 14,
      driverHp: 125,
      minFuelTankGal: 137.5,
      suctionPipeIn: 8,
    });

    // Apply edits cleanly onto the model
    if (out.kind === "edits") {
      let cur = model;
      withUpgradePolicy(() => true, () => {
        for (const batch of out.batches) {
          for (const cmd of batch.commands) {
            const applied = executeCommand(cur, cmd);
            expect(applied.ok ? "ok" : applied.error.message).toBe("ok");
            if (applied.ok) cur = applied.model;
          }
        }
      });
      const sheet = Object.values(cur.elements).find((e) => e.kind === "sheet" && e.number === "FP-502");
      expect(sheet).toBeDefined();
    }
  });

  it("refuses misspelled nested flow_test options on plumbing.firePumpNfpa20 and firePumpNfpa20Block", async () => {
    expect(() =>
      plumbing.firePumpNfpa20Block({
        demand_flow_gpm: 750,
        demand_pressure_psi: 125,
        flow_test: { static_psi: 60, residual_psi: 40, test_flow_gpm: 1000, typo_field: 1 } as never,
      }),
    ).toThrow(/typo_field/);

    const badScript = defineScript({
      kind: "layout",
      parameters: {},
      reads: { calc: ["plumbing.fire_pump_nfpa20"] },
      run(ctx) {
        plumbing.firePumpNfpa20(ctx, {
          demand_flow_gpm: 750,
          demand_pressure_psi: 125,
          suction_static_psi: 55,
          suction_residual_psi: 40,
          unknownKey: 1,
        } as never);
      },
    });
    const slice = sliceModel(emptyModel(), badScript.manifest.reads);
    await expect(runScript(badScript, { slice, values: {}, scriptHash: "sha256:bad-fp" })).rejects.toThrow(/unknownKey/);
  });

  it("validates 3-point curve anchor compatibility through calc, script, and reopened sheet (#5076)", async () => {
    const sharedBase = {
      mark: "FP-5076",
      demand_flow_gpm: 750,
      demand_pressure_psi: 110,
      suction_static_psi: 55,
      suction_residual_psi: 40,
      rated_flow_gpm: 750 as const,
      rated_pressure_psi: 100,
      component_rating_psi: 300,
      pump_efficiency_rated: 0.75,
      pump_efficiency_overload: 0.75,
      service_factor: 1,
    };

    // 1. Valid control: 120 / 100 / 65 reproduces 100 psi at 750 gpm and 65 psi at 1,125 gpm
    const validInput = { ...sharedBase, churn_pressure_psi: 120, overload_pressure_psi: 65 };
    const validCalc = runFirePumpNfpa20(validInput);
    expect(validCalc.detail.status).toBe("PASS");
    expect(validCalc.detail.curveAnchorsOk).toBe(true);
    expect(validCalc.detail.curveConflicts).toEqual([]);
    expect(validCalc.detail.pumpBoostAtRatedPsi).toBeCloseTo(100, 4);
    expect(validCalc.detail.pumpBoostAtOverloadPsi).toBeCloseTo(65, 4);
    expect(validCalc.detail.pumpBoostAtDemandPsi).toBeCloseTo(100, 4);
    expect(validCalc.detail.dischargePressureAtDemandPsi).toBeCloseTo(140, 4);

    const validBuilt = firePumpNfpa20SheetOptions(validInput);
    expect("refused" in validBuilt).toBe(false);
    if ("refused" in validBuilt) return;
    const validPlaced = placeCalcSheet(
      emptyModel(),
      FIRE_PUMP_NFPA20_SHEET_ID,
      { options: validBuilt.options },
      { tables: { table: () => null }, limits: { project: [], firm: [] } },
    );
    expect("refused" in validPlaced).toBe(false);
    if ("refused" in validPlaced) return;
    expect(calcSheetSpecProblems(validPlaced.spec)).toEqual([]);
    const validCurveRows = validPlaced.spec.sections?.[0]?.rows ?? [];
    const validAnchorRow = validCurveRows.find((r) => r[0] === "Curve anchor check");
    expect(validAnchorRow?.[5]).toBe("PASS");
    expect(validAnchorRow?.[2]).toContain("120.0 / 100.0 / 65.0");

    // 2. Incompatible triple: 80 / 100 / 85 must NOT silently PASS in calc, script, or reopened sheet
    const badInput = { ...sharedBase, churn_pressure_psi: 80, overload_pressure_psi: 85 };
    const badCalc = runFirePumpNfpa20(badInput);
    expect(badCalc.detail.status).toBe("FAIL");
    expect(badCalc.detail.curveAnchorsOk).toBe(false);
    expect(badCalc.detail.failedChecks).toContain("curve_anchor_compatibility");
    expect(badCalc.detail.churnPressurePsi).toBe(80);
    expect(badCalc.detail.ratedPressurePsi).toBe(100);
    expect(badCalc.detail.overloadPressurePsi).toBe(85);
    expect(badCalc.detail.pumpBoostAtRatedPsi).toBeCloseTo(80, 4);
    expect(badCalc.detail.pumpBoostAtOverloadPsi).toBeCloseTo(80, 4);
    expect(badCalc.detail.dischargePressureAtRatedPsi).toBeCloseTo(120, 4);
    expect(badCalc.detail.dischargePressureAtRatedPsi).toBe(badCalc.detail.dischargePressureAtDemandPsi);
    expect(badCalc.detail.curveConflicts.some((c) => c.includes("0% churn") && c.includes("100% rated"))).toBe(true);
    expect(badCalc.detail.curveConflicts.some((c) => c.includes("150% overload") && c.includes("0% churn"))).toBe(true);
    expect(badCalc.detail.curveConflicts.some((c) => c.includes("modeled 100% rated boost"))).toBe(true);
    expect(badCalc.detail.curveConflicts.some((c) => c.includes("modeled 150% overload boost"))).toBe(true);
    expect(badCalc.issues.some((iss) => iss.severity === "error" && iss.message.includes("Incompatible pump curve anchors"))).toBe(true);

    // Script surface exposes FAIL and full conflict explanation
    const checkScript = defineScript({
      kind: "layout",
      parameters: {},
      reads: { calc: ["plumbing.fire_pump_nfpa20"] },
      run(ctx) {
        const res = plumbing.firePumpNfpa20(ctx, badInput);
        ctx.report("incompatible", {
          status: res.status,
          curveAnchorsOk: res.detail.curveAnchorsOk,
          curveConflicts: res.detail.curveConflicts,
          failedChecks: res.detail.failedChecks,
          issues: res.calculation.ok ? res.calculation.run.issues.map((x) => x.message) : [],
        });
      },
    });
    const scriptOut = (await runScript(checkScript, {
      slice: sliceModel(emptyModel(), checkScript.manifest.reads),
      values: {},
      scriptHash: "sha256:fp-5076-bad",
    })) as ScriptOutput;
    const reported = scriptOut.report?.find((r) => r.label === "incompatible")?.value as {
      status: string;
      curveAnchorsOk: boolean;
      curveConflicts: string[];
      failedChecks: string[];
      issues: string[];
    };
    expect(reported.status).toBe("FAIL");
    expect(reported.curveAnchorsOk).toBe(false);
    expect(reported.failedChecks).toContain("curve_anchor_compatibility");
    expect(reported.curveConflicts.length).toBeGreaterThanOrEqual(4);
    expect(reported.issues.some((m) => m.includes("Incompatible pump curve anchors") && m.includes("1125 gpm"))).toBe(true);

    // Reopening older saved flat options keeps supplied pressures (80 / 100 / 85) unmodified and flags FAIL on sheet
    const savedOptions = {
      mark: "FP-5076",
      demand_flow_gpm: 750,
      demand_pressure_psi: 110,
      suction_static_psi: 55,
      suction_residual_psi: 40,
      rated_flow_gpm: 750,
      rated_pressure_psi: 100,
      churn_pressure_psi: 80,
      overload_pressure_psi: 85,
      component_rating_psi: 300,
      pump_efficiency_rated: 0.75,
      pump_efficiency_overload: 0.75,
      service_factor: 1,
    };
    const reopenedInputs = firePumpNfpa20InputsFromOptions(savedOptions);
    expect("refused" in reopenedInputs).toBe(false);
    if ("refused" in reopenedInputs) return;
    expect(reopenedInputs.inputs).toMatchObject({
      churn_pressure_psi: 80,
      rated_pressure_psi: 100,
      overload_pressure_psi: 85,
    });
    const badPlaced = placeCalcSheet(
      emptyModel(),
      FIRE_PUMP_NFPA20_SHEET_ID,
      { options: savedOptions },
      { tables: { table: () => null }, limits: { project: [], firm: [] } },
    );
    expect("refused" in badPlaced).toBe(false);
    if ("refused" in badPlaced) return;
    expect(calcSheetSpecProblems(badPlaced.spec)).toEqual([]);
    expect(badPlaced.evaluation.values.p_ch).toBe(80);
    expect(badPlaced.evaluation.values.p_rat).toBe(100);
    expect(badPlaced.evaluation.values.p_150).toBe(85);
    expect(badPlaced.spec.result.label).toContain("FAIL");
    const badCurveRows = badPlaced.spec.sections?.[0]?.rows ?? [];
    expect(badCurveRows.find((r) => r[0] === "0% Churn (shutoff)")?.[5]).toBe("FAIL");
    expect(badCurveRows.find((r) => r[0] === "Design demand")?.[5]).toBe("FAIL");
    expect(badCurveRows.find((r) => r[0] === "100% Rated")?.[5]).toBe("FAIL");
    expect(badCurveRows.find((r) => r[0] === "150% Overload")?.[5]).toBe("FAIL");
    // Declared 100 and 85 psi remain visible, but the capped model delivers 80 psi at both points.
    expect(badCurveRows.find((r) => r[0] === "100% Rated")?.[3]).toBe("120.0 psi");
    expect(badCurveRows.find((r) => r[0] === "150% Overload")?.[3]).toBe("Unavailable");
    const atOverload = { ...badInput, demand_flow_gpm: 1125 };
    expect(dischargeCells(atOverload)).toMatchObject({ rated: "Unavailable", overload: "120.0 psi" });
    const badAnchorRow = badCurveRows.find((r) => r[0] === "Curve anchor check");
    expect(badAnchorRow?.[5]).toBe("FAIL");
    expect(badAnchorRow?.[2]).toContain("80.0 / 80.0 / 80.0");
    expect(badAnchorRow?.[3]).toContain("80.0 / 100.0 / 85.0");
    expect(badAnchorRow?.[4]).toContain("0% churn");
    expect(badAnchorRow?.[4]).toContain("150% overload");

    // 3. Default curve (1.20 churn / 0.65 overload, omitted explicit churn/overload) verified separately
    const defaultCurve = runFirePumpNfpa20(sharedBase);
    expect(defaultCurve.detail.status).toBe("PASS");
    expect(defaultCurve.detail.curveAnchorsOk).toBe(true);
    expect(defaultCurve.detail.churnPressurePsi).toBeCloseTo(120, 4);
    expect(defaultCurve.detail.overloadPressurePsi).toBeCloseTo(65, 4);
    expect(defaultCurve.detail.pumpBoostAtRatedPsi).toBeCloseTo(100, 4);
    expect(defaultCurve.detail.pumpBoostAtOverloadPsi).toBeCloseTo(65, 4);

    // 4. Independent single-point conflicts: churn < rated only (90 / 100 / 65) and overload > rated (120 / 100 / 110)
    const churnLowOnly = runFirePumpNfpa20({ ...sharedBase, churn_pressure_psi: 90, overload_pressure_psi: 65 });
    expect(churnLowOnly.detail.status).toBe("FAIL");
    expect(churnLowOnly.detail.curveAnchorsOk).toBe(false);
    expect(churnLowOnly.detail.pumpBoostAtRatedPsi).toBeCloseTo(90, 4);
    expect(churnLowOnly.detail.pumpBoostAtOverloadPsi).toBeCloseTo(65, 4);
    expect(churnLowOnly.detail.curveConflicts.some((c) => c.includes("modeled 100% rated boost"))).toBe(true);
    expect(churnLowOnly.detail.curveConflicts.some((c) => c.includes("modeled 150% overload boost"))).toBe(false);

    const overloadRising = runFirePumpNfpa20({ ...sharedBase, churn_pressure_psi: 120, overload_pressure_psi: 110 });
    expect(overloadRising.detail.status).toBe("FAIL");
    expect(overloadRising.detail.curveAnchorsOk).toBe(false);
    expect(overloadRising.detail.curveConflicts.some((c) => c.includes("150% overload (110 psi) exceeds declared 100% rated (100 psi)"))).toBe(true);
  });
});
