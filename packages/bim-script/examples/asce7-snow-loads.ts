// SPDX-License-Identifier: Apache-2.0
/**
 * ASCE/SEI 7-22 Chapter 7 roof snow and drift loads (`struct.asce7_snow_loads`)
 * via `structural.asce7SnowLoadsCheck` and `structural.asce7SnowLoadsBlock`,
 * plus a live calculation block placed on a new sheet.
 *
 * Uses ASCE 7-22 reliability-targeted ground snow loads `pg_psf` by Risk Category
 * (no `Is` factor), Table 7.3-1 `Ce`, Table 7.3-2 `Ct`, Table 7.3-4 low-slope
 * minimum `pm`, Fig. 7.4-1 `Cs`, §7.10 rain-on-snow (+8 psf), §7.6.1 unbalanced
 * gable snow, and §7.7–§7.8 leeward/windward drifts with winter wind parameter `W2`.
 *
 * Run it: `npm run example -- asce7-snow-loads`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-796", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("ASCE 7-22 roof snow and drift loads on a new sheet");
    ctx.note({
      publicNote:
        "Evaluate ASCE 7-22 Chapter 7 flat/sloped snow, low-slope minimum pm, §7.10 rain-on-snow surcharge, §7.6.1 unbalanced gable snow, and §7.7–§7.8 W2 step drift on synthetic inputs, then place a live calculation block on a new sheet.",
    });

    const stepRoofSpec = {
      mark: "Low Roof B",
      pg_psf: { value: 40, source: "Synthetic site hazard value (use ASCE 7-22 Hazard Tool, Risk Category II)" },
      risk_category: "II" as const,
      terrain_category: "C" as const,
      roof_exposure: "partially_exposed" as const,
      thermal_condition: "heated" as const,
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      roof_geometry: "flat" as const,
      roof_slope_deg: 0,
      surface_type: "all_other" as const,
      step_height_ft: 6,
      upper_roof_fetch_ft: 100,
      lower_roof_fetch_ft: 60,
      winter_wind_parameter_w2: { value: 0.55, source: "Synthetic site W2 (use ASCE 7-22 Fig. 7.6-1 / Hazard Tool)" },
      provided_capacity_psf: { value: 120, source: "Synthetic roof framing strength-level snow capacity" },
    };

    const stepResult = structural.asce7SnowLoadsCheck(ctx, stepRoofSpec);
    const referenceCount = ctx.calcs().find((c) => c.id === "struct.asce7_snow_loads")?.references.count ?? 0;

    ctx.report("Flat roof + step drift (ASCE 7-22 Ch. 7)", {
      pf_psf: Math.round(stepResult.detail.pfPsf * 100) / 100,
      pm_psf: stepResult.detail.pmPsf,
      gamma_pcf: stepResult.detail.gammaPcf,
      hb_ft: Math.round(stepResult.detail.hbFt * 1000) / 1000,
      hc_ft: stepResult.detail.stepDrift.clearHeightHcFt !== null ? Math.round(stepResult.detail.stepDrift.clearHeightHcFt * 1000) / 1000 : null,
      hd_ft: stepResult.detail.stepDrift.hdFt !== null ? Math.round(stepResult.detail.stepDrift.hdFt * 1000) / 1000 : null,
      pd_psf: stepResult.detail.stepDrift.pdPsf !== null ? Math.round(stepResult.detail.stepDrift.pdPsf * 100) / 100 : null,
      wd_ft: stepResult.detail.stepDrift.wdFt !== null ? Math.round(stepResult.detail.stepDrift.wdFt * 100) / 100 : null,
      governing_psf: Math.round(stepResult.governingPsf * 100) / 100,
      governing_case: stepResult.governingCase,
      utilization: stepResult.detail.utilization !== null ? Math.round(stepResult.detail.utilization * 1000) / 1000 : null,
      status: stepResult.status,
      reference_cases: referenceCount,
    });

    const gableResult = structural.asce7SnowLoadsCheck(ctx, {
      mark: "Gable Wing",
      pg_psf: { value: 60, source: "Synthetic site hazard value (Risk Category III)" },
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
      winter_wind_parameter_w2: { value: 0.45, source: "Synthetic site W2 (ASCE 7-22 Fig. 7.6-1)" },
    });

    ctx.report("Unbalanced 6:12 gable roof (§7.6.1)", {
      cs: Math.round(gableResult.detail.cs * 10000) / 10000,
      ps_psf: Math.round(gableResult.detail.psPsf * 100) / 100,
      windward_psf: gableResult.detail.unbalancedGable.windwardPsf !== null ? Math.round(gableResult.detail.unbalancedGable.windwardPsf * 100) / 100 : null,
      leeward_peak_psf: gableResult.detail.unbalancedGable.leewardPeakPsf !== null ? Math.round(gableResult.detail.unbalancedGable.leewardPeakPsf * 100) / 100 : null,
      surcharge_width_ft: gableResult.detail.unbalancedGable.surchargeWidthFt !== null ? Math.round(gableResult.detail.unbalancedGable.surchargeWidthFt * 100) / 100 : null,
      status: gableResult.status,
    });

    const block = structural.asce7SnowLoadsBlock(stepRoofSpec);
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "ROOF SNOW & DRIFT LOADS (ASCE 7-22)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
      title: block.title,
      textSize: units.mm(1.7),
      options: block.options,
    });
  },
});
