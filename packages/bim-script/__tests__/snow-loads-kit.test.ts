// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Script-kit exposure for ASCE 7-22 Chapter 7 roof snow & drift loads
 * (`structural.asce7SnowLoadsCheck`, `structural.asce7SnowLoadsBlock`),
 * upfront `assertKnownOptions` refusal, and live sheet block placement.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import {
  checkScriptOutput,
  defineScript,
  documents,
  runScript,
  sliceModel,
  structural,
  units,
  type Asce7SnowLoadsSpec,
  type ScriptContext,
} from "../src";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "snow-loads-kit-test",
  revision: 1 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

const STEP_SPEC: Asce7SnowLoadsSpec = {
  mark: "Low Roof B",
  pg_psf: { value: 40, source: "Synthetic ASCE 7-22 Hazard Tool (Risk Category II)" },
  risk_category: "II",
  terrain_category: "C",
  roof_exposure: "partially_exposed",
  thermal_condition: "heated",
  heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
  roof_geometry: "flat",
  roof_slope_deg: 0,
  surface_type: "all_other",
  step_height_ft: 6,
  upper_roof_fetch_ft: 100,
  lower_roof_fetch_ft: 60,
  winter_wind_parameter_w2: { value: 0.55, source: "Synthetic ASCE 7-22 Fig. 7.6-1" },
  provided_capacity_psf: { value: 120, source: "Synthetic framing capacity" },
};

describe("structural.asce7SnowLoadsCheck and structural.asce7SnowLoadsBlock", () => {
  it("runs structural.asce7SnowLoadsCheck read-only and returns exact ASCE 7-22 values", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const step = structural.asce7SnowLoadsCheck(ctx, STEP_SPEC);
        const gable = structural.asce7SnowLoadsCheck(ctx, {
          pg_psf: { value: 60, source: "Synthetic Risk Category III" },
          risk_category: "III",
          terrain_category: "D",
          roof_exposure: "fully_exposed",
          thermal_condition: "heated",
          heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
          roof_geometry: "gable",
          roof_pitch_in_per_ft: 6,
          surface_type: "unobstructed_slippery",
          warm_slippery_qualified: true,
          eave_to_ridge_ft: 30,
          winter_wind_parameter_w2: { value: 0.45, source: "Synthetic W2" },
        });
        ctx.report("Snow loads", {
          stepStatus: step.status,
          stepGoverningPsf: Math.round(step.governingPsf * 100) / 100,
          stepGoverningCase: step.governingCase,
          gableLeewardPsf: Math.round((gable.detail.unbalancedGable.leewardPeakPsf ?? 0) * 100) / 100,
          gableStatus: gable.status,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:snow-loads-check-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
    const report = out.report?.find((r) => r.label === "Snow loads")?.value as Record<string, unknown>;
    expect(report).toEqual({
      stepStatus: "pass",
      stepGoverningPsf: 105.59,
      stepGoverningCase: "step_drift_peak",
      gableLeewardPsf: 60.03,
      gableStatus: "not_checked",
    });
  });

  it("places a live struct.asce7_snow_loads calc block via structural.asce7SnowLoadsBlock + documents.placeCalcBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const block = structural.asce7SnowLoadsBlock(STEP_SPEC);
        const sheet = documents.sheet(ctx, { number: "S-796", name: "ROOF SNOW & DRIFT LOADS" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
          title: block.title,
          options: block.options,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:snow-loads-block-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("refuses misspelled top-level and nested options upfront before calling ctx.calc", () => {
    const calc = jest.fn();
    const fakeCtx = { calc, edit: () => undefined, id: () => "x", report: () => undefined } as unknown as ScriptContext;

    expect(() => structural.asce7SnowLoadsCheck(fakeCtx, { ...STEP_SPEC, pgPsf: 40 } as unknown as Asce7SnowLoadsSpec)).toThrow(/pgPsf/);
    expect(() => structural.asce7SnowLoadsCheck(fakeCtx, { ...STEP_SPEC, pg_psf: { value: 40, src: "x" } as never })).toThrow(/src/);
    expect(() =>
      structural.asce7SnowLoadsCheck(fakeCtx, { ...STEP_SPEC, winter_wind_parameter_w2: { value: 0.55, typo: "x" } as never }),
    ).toThrow(/typo/);
    expect(() =>
      structural.asce7SnowLoadsCheck(fakeCtx, { ...STEP_SPEC, provided_capacity_psf: { value: 120, bad: "x" } as never }),
    ).toThrow(/bad/);
    expect(calc).not.toHaveBeenCalled();

    expect(() => structural.asce7SnowLoadsBlock({ ...STEP_SPEC, badKey: 1 } as unknown as Asce7SnowLoadsSpec)).toThrow(/badKey/);
    expect(() => structural.asce7SnowLoadsBlock({ ...STEP_SPEC, terrain_category: "above_treeline", roof_exposure: "sheltered" })).toThrow(/sheltered/);
  });
});
