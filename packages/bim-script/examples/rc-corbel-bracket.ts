// SPDX-License-Identifier: Apache-2.0
/**
 * ACI 318-19 §16.5 Concrete Corbel & Bracket Design (`struct.rc_corbel_bracket`)
 * via `structural.rcCorbelBracket` and `structural.rcCorbelBracketBlock`, placing
 * two side-by-side live calculation blocks (`COR-1` Precast Garage Monolithic
 * Normalweight Corbel and `COR-2` Sand-Lightweight Monolithic Corbel) on sheet S-776.
 *
 * Demonstrates:
 * 1. COR-1: Precast parking garage monolithic normalweight corbel (16x22, d=20, av=6, Vu=90, Nuc=20) -> PASS
 * 2. COR-2: Sand-lightweight monolithic corbel (lambda=0.85, mu=1.19, 800bd cap, Nuc auto-raised to 0.2 Vu) -> PASS
 * 3. Overstressed undersized corbel violating max shear cap and bearing stress -> FAIL
 * 4. Applicability edge violation (av/d = 1.15 > 1.0 and h_outer = 8 < 0.5d = 10) -> FAIL
 *
 * Run it: `npm run example -- rc-corbel-bracket`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-776", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("ACI 318-19 concrete corbel and bracket design on sheet S-776");
    ctx.note({
      publicNote:
        "Run ACI 318-19 §16.5 concrete corbel and bracket checks via structural.rcCorbelBracket for precast monolithic normalweight (COR-1) and sand-lightweight (COR-2) corbels plus failure benchmarks, and place two side-by-side live calculation blocks on a new structural sheet.",
    });

    const cor1Inputs = {
      mark: "COR-1",
      width_in: 16,
      depth_at_face_in: 22,
      effective_depth_in: 20,
      depth_at_outer_bearing_in: 12,
      shear_span_in: 6,
      bearing_plate_width_in: 14,
      bearing_plate_length_in: 6,
      fc_psi: 5000,
      fy_psi: 60000,
      concrete_type: "normalweight" as const,
      interface_condition: "monolithic" as const,
      vu_kips: 90,
      nuc_kips: 20,
      provided_asc_in2: 2.4,
      provided_ah_in2: 1.2,
      design_criteria_source: "Precast parking garage structural notes (synthetic benchmark)",
    };

    const cor2Inputs = {
      mark: "COR-2",
      width_in: 14,
      depth_at_face_in: 20,
      effective_depth_in: 18,
      depth_at_outer_bearing_in: 11,
      shear_span_in: 5.5,
      bearing_plate_width_in: 12,
      bearing_plate_length_in: 6,
      fc_psi: 5000,
      fy_psi: 60000,
      concrete_type: "sand_lightweight" as const,
      interface_condition: "monolithic" as const,
      vu_kips: 75,
      nuc_kips: 5,
      provided_asc_in2: 2.0,
      provided_ah_in2: 0.8,
      design_criteria_source: "Sand-lightweight precast corbel structural notes (synthetic benchmark)",
    };

    const cor1 = structural.rcCorbelBracket(ctx, cor1Inputs);
    const cor2 = structural.rcCorbelBracket(ctx, cor2Inputs);

    const overstressed = structural.rcCorbelBracket(ctx, {
      mark: "COR-OVERSTRESS",
      width_in: 12,
      depth_at_face_in: 16,
      effective_depth_in: 14,
      depth_at_outer_bearing_in: 9,
      shear_span_in: 5,
      bearing_plate_width_in: 8,
      bearing_plate_length_in: 4,
      fc_psi: 4000,
      fy_psi: 60000,
      concrete_type: "normalweight",
      interface_condition: "monolithic",
      vu_kips: 140,
      nuc_kips: 28,
      provided_asc_in2: 3.16,
      provided_ah_in2: 1.2,
    });

    const edgeViolation = structural.rcCorbelBracket(ctx, {
      mark: "COR-EDGE",
      width_in: 16,
      depth_at_face_in: 22,
      effective_depth_in: 20,
      depth_at_outer_bearing_in: 8,
      shear_span_in: 23,
      bearing_plate_width_in: 14,
      bearing_plate_length_in: 6,
      fc_psi: 5000,
      fy_psi: 60000,
      concrete_type: "normalweight",
      interface_condition: "monolithic",
      vu_kips: 60,
      nuc_kips: 12,
      provided_asc_in2: 3.16,
      provided_ah_in2: 1.2,
    });

    const refCount = ctx.calcs().find((c) => c.id === "struct.rc_corbel_bracket")?.references.count ?? 0;

    ctx.report("ACI 318-19 RC corbel & bracket summary", {
      reference_cases: refCount,
      cor1_precast_garage: {
        status: cor1.status,
        av_over_d: cor1.detail.avOverD,
        mu_in_kips: cor1.detail.muFactoredInKips,
        phi_vn_max_kips: cor1.detail.phiVnMaxKips,
        asc_req_in2: Math.round(cor1.detail.ascReqIn2 * 1000) / 1000,
        ah_req_in2: Math.round(cor1.detail.ahReqIn2 * 1000) / 1000,
        phi_bn_kips: cor1.detail.phiBnKips,
      },
      cor2_sand_lightweight: {
        status: cor2.status,
        lambda: cor2.detail.lambda,
        mu_friction: cor2.detail.muFriction,
        nuc_design_kips: cor2.detail.nucDesignKips,
        nuc_min_governed: cor2.detail.nucMinGoverned,
        phi_vn_max_kips: cor2.detail.phiVnMaxKips,
        asc_req_in2: Math.round(cor2.detail.ascReqIn2 * 1000) / 1000,
        ah_req_in2: Math.round(cor2.detail.ahReqIn2 * 1000) / 1000,
      },
      overstressed_benchmark: {
        status: overstressed.status,
        shear_cap_ok: overstressed.detail.shearCapOk,
        bearing_ok: overstressed.detail.bearingOk,
        failed_checks: overstressed.detail.failedChecks,
      },
      edge_applicability_benchmark: {
        status: edgeViolation.status,
        av_over_d_ok: edgeViolation.detail.avOverDOk,
        outer_depth_ok: edgeViolation.detail.outerDepthOk,
        failed_checks: edgeViolation.detail.failedChecks,
      },
    });

    const sheet = documents.sheet(ctx, { number: params.sheet, name: "ACI 318-19 RC CORBEL & BRACKET DESIGN" });
    const cor1Block = structural.rcCorbelBracketBlock({
      ...cor1Inputs,
      title: "COR-1: PRECAST GARAGE MONOLITHIC CORBEL (ACI 318-19 16.5)",
    });
    const cor2Block = structural.rcCorbelBracketBlock({
      ...cor2Inputs,
      title: "COR-2: SAND-LIGHTWEIGHT MONOLITHIC CORBEL (ACI 318-19 16.5)",
    });

    documents.placeCalcBlock(ctx, sheet, cor1Block.template, { x: units.mm(25), y: units.mm(25) }, {
      title: cor1Block.title,
      textSize: units.mm(2.4),
      options: cor1Block.options,
    });
    documents.placeCalcBlock(ctx, sheet, cor2Block.template, { x: units.mm(410), y: units.mm(25) }, {
      title: cor2Block.title,
      textSize: units.mm(2.4),
      options: cor2Block.options,
    });
  },
});
