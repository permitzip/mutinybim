// SPDX-License-Identifier: Apache-2.0
/**
 * ACI 318-19 Chapter 23 Strut-and-Tie Method (STM) & §9.9 Deep Beam and Transfer
 * Girder Design via `structural.deepBeamStm` and `structural.deepBeamStmBlock`,
 * placing two side-by-side live calculation blocks (`TG-1` Transfer Girder and
 * `DB-2` Short-Span Deep Beam) on a new structural sheet (`S-797`).
 *
 * Demonstrates:
 * 1. TG-1 commercial transfer girder (24x72 in, a=60 in, Pu=600 kip, #5@10 H&V) -> PASS
 * 2. DB-2 short-span twin-load deep beam (20x60 in, a=48 in, 2x280 kip, #5@10 H&V) -> PASS
 * 3. DB-NO-GRID without §23.5 crack-control grid (beta_s drops 0.75 -> 0.40) -> FAIL
 * 4. TG-SHEAR-CAP exceeding ACI §9.9.2.1 maximum shear limit -> FAIL
 *
 * Run it: `npm run example -- deep-beam-stm`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-797", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("ACI 318-19 deep beam STM transfer girder calculations on a new sheet");
    ctx.note({
      publicNote:
        "Run ACI 318-19 Ch. 23 strut-and-tie and §9.9 deep-beam checks via structural.deepBeamStm for commercial transfer girder TG-1 and short-span twin-load deep beam DB-2, report pass/fail benchmarks (including beta_s = 0.75 vs 0.40 and §9.9.2.1 shear cap), and place both live blocks side by side on sheet S-797.",
    });

    const tg1Inputs = {
      mark: "TG-1",
      width_in: 24,
      depth_in: 72,
      clear_span_in: 102,
      center_span_in: 120,
      shear_span_in: 60,
      load_configuration: "single_point" as const,
      load_bearing_length_in: 24,
      support_bearing_length_in: 18,
      tie_centroid_from_bottom_in: 6,
      top_node_height_in: 12,
      fc_psi: 5000,
      fy_psi: 60000,
      lambda_concrete: 1.0,
      factored_point_load_kips: 600,
      vertical_bar_size: "#5" as const,
      vertical_legs: 2,
      vertical_spacing_in: 10,
      horizontal_bar_size: "#5" as const,
      horizontal_legs: 2,
      horizontal_spacing_in: 10,
      provided_tie_area_in2: 12.0,
      tie_bar_size: "#9" as const,
      support_overhang_in: 24,
      end_cover_in: 2,
    };
    const tg1 = structural.deepBeamStm(ctx, tg1Inputs);

    const db2Inputs = {
      mark: "DB-2",
      width_in: 20,
      depth_in: 60,
      clear_span_in: 150,
      center_span_in: 168,
      shear_span_in: 48,
      load_configuration: "twin_symmetric" as const,
      load_bearing_length_in: 18,
      support_bearing_length_in: 18,
      tie_centroid_from_bottom_in: 5,
      top_node_height_in: 10,
      fc_psi: 5000,
      fy_psi: 60000,
      lambda_concrete: 1.0,
      factored_point_load_kips: 280,
      include_self_weight: true,
      vertical_bar_size: "#5" as const,
      vertical_legs: 2,
      vertical_spacing_in: 10,
      horizontal_bar_size: "#5" as const,
      horizontal_legs: 2,
      horizontal_spacing_in: 10,
      provided_tie_area_in2: 9.0,
      tie_bar_size: "#9" as const,
      support_overhang_in: 24,
      end_cover_in: 2,
    };
    const db2 = structural.deepBeamStm(ctx, db2Inputs);

    const noGridFail = structural.deepBeamStm(ctx, {
      mark: "DB-NO-GRID",
      width_in: 24,
      depth_in: 60,
      clear_span_in: 102,
      center_span_in: 120,
      shear_span_in: 60,
      load_configuration: "single_point",
      load_bearing_length_in: 24,
      support_bearing_length_in: 18,
      tie_centroid_from_bottom_in: 5,
      top_node_height_in: 10,
      fc_psi: 4000,
      factored_point_load_kips: 700,
      provided_tie_area_in2: 12.0,
      tie_bar_size: "#10",
    });

    const shearCapFail = structural.deepBeamStm(ctx, {
      mark: "TG-SHEAR-CAP",
      width_in: 20,
      depth_in: 60,
      clear_span_in: 96,
      center_span_in: 120,
      shear_span_in: 60,
      load_configuration: "single_point",
      load_bearing_length_in: 30,
      support_bearing_length_in: 24,
      tie_centroid_from_bottom_in: 6,
      top_node_height_in: 12,
      fc_psi: 4000,
      factored_point_load_kips: 1200,
      vertical_bar_size: "#5",
      vertical_legs: 2,
      vertical_spacing_in: 10,
      horizontal_bar_size: "#5",
      horizontal_legs: 2,
      horizontal_spacing_in: 10,
      provided_tie_area_in2: 20.0,
      tie_bar_size: "#11",
    });

    const refCount = ctx.calcs().find((c) => c.id === "struct.deep_beam_stm")?.references.count ?? 0;

    ctx.report("ACI 318-19 deep beam STM summary", {
      reference_cases: refCount,
      tg1_transfer_girder: {
        status: tg1.status,
        theta_deg: tg1.detail.strutAngleDeg,
        beta_s: tg1.detail.betaS,
        governing_check: tg1.detail.governingCheck,
        governing_dc: tg1.detail.governingDc,
        anchorage_mode: tg1.detail.anchorageMode,
      },
      db2_short_span: {
        status: db2.status,
        theta_deg: db2.detail.strutAngleDeg,
        beta_s: db2.detail.betaS,
        design_shear_kips: db2.detail.designShearKips,
        governing_check: db2.detail.governingCheck,
        governing_dc: db2.detail.governingDc,
      },
      no_grid_bottle_strut_fail: {
        status: noGridFail.status,
        beta_s: noGridFail.detail.betaS,
        diagonal_strut_dc: noGridFail.detail.diagonalStrutDc,
        failed_checks: noGridFail.detail.failedChecks,
      },
      shear_cap_edge_fail: {
        status: shearCapFail.status,
        shear_cap_dc: shearCapFail.detail.shearCapDc,
        failed_checks: shearCapFail.detail.failedChecks,
      },
    });

    const tg1Block = structural.deepBeamStmBlock(tg1Inputs);
    const db2Block = structural.deepBeamStmBlock(db2Inputs);
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "DEEP BEAM STM (ACI 318-19 CH. 23)" });
    documents.placeCalcBlock(ctx, sheet, tg1Block.template, { x: units.mm(22), y: units.mm(20) }, {
      title: tg1Block.title,
      options: tg1Block.options,
      textSize: units.mm(1.8),
    });
    documents.placeCalcBlock(ctx, sheet, db2Block.template, { x: units.mm(440), y: units.mm(20) }, {
      title: db2Block.title,
      options: db2Block.options,
      textSize: units.mm(1.8),
    });
  },
});
