// SPDX-License-Identifier: Apache-2.0
/**
 * ACI 318-19 Chapter 17 cast-in-place headed concrete anchor bolt tension,
 * shear & combined interaction check (`struct.anchor_bolt_aci318`) via
 * `structural.aciAnchorBoltCheck` and `structural.aciAnchorBoltBlock`, plus
 * live calculation blocks placed on a new sheet.
 *
 * Evaluates all tension limit states (§17.6: steel, concrete breakout with
 * narrow-section h'_ef and deep-embedment N_b, pullout, side-face blowout),
 * shear limit states (§17.7: steel with grout-pad option, concrete breakout,
 * concrete pryout), seismic 0.75 concrete factor (§17.10.5.4), and combined
 * tension-shear interaction (§17.8 trilinear + 5/3 power-law).
 *
 * Run it: `npm run example -- aci-anchor-bolt`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-795", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("Concrete anchor bolt tension, shear & interaction on a new sheet");
    ctx.note({
      publicNote:
        "Run ACI 318-19 Chapter 17 cast-in headed anchor bolt design checks via structural.aciAnchorBoltCheck for a 4-bolt base-plate group and a seismic pedestal group, and place live calculation blocks on a new sheet.",
    });

    const basePlateGroup = {
      steel_grade: "F1554-36" as const,
      d_a_in: 0.75,
      nx: 2,
      ny: 2,
      sx_in: 8,
      sy_in: 8,
      h_ef_in: 10,
      h_a_in: 18,
      c_a1_in: 15,
      c_a2_in: 15,
      fc_psi: 4000,
      lambda_a: 1.0,
      cracked: true,
      condition: "B" as const,
      grout_pad: false,
      seismic: false,
      n_ua_kip: 25,
      v_ua_kip: 10,
    };

    const seismicPedestal = {
      steel_grade: "F1554-105" as const,
      d_a_in: 0.875,
      nx: 2,
      ny: 2,
      sx_in: 6,
      sy_in: 6,
      h_ef_in: 12,
      h_a_in: 24,
      c_a1_in: 6,
      c_a1_neg_in: 6,
      c_a2_in: 6,
      c_a2_neg_in: 6,
      fc_psi: 12000,
      lambda_a: 0.85,
      cracked: true,
      condition: "B" as const,
      grout_pad: true,
      seismic: true,
      n_ua_kip: 8,
      v_ua_kip: 2.5,
    };

    const bpCheck = structural.aciAnchorBoltCheck(ctx, basePlateGroup);
    const seisCheck = structural.aciAnchorBoltCheck(ctx, seismicPedestal);
    const checked = ctx.calcs().find((c) => c.id === "struct.anchor_bolt_aci318")?.references.count ?? 0;

    ctx.report("4-bolt F1554 Gr. 36 base-plate group (ACI 318-19 Ch. 17)", {
      passes: bpCheck.passes,
      overall_utilization: bpCheck.overallUtilization,
      governing_tension_mode: bpCheck.governingTensionMode,
      phi_n_n_kip: bpCheck.detail.phiNNKip,
      governing_shear_mode: bpCheck.governingShearMode,
      phi_v_n_kip: bpCheck.detail.phiVNKip,
      trilinear_sum: bpCheck.detail.trilinearSum,
      power_5_3_value: bpCheck.detail.power53Value,
      side_face_blowout_status: bpCheck.detail.sideFaceBlowoutStatus,
      reference_cases: checked,
    });

    ctx.report("Seismic SDC D pedestal group (0.75x concrete, grout pad, narrow h'_ef, f'c cap)", {
      status: seisCheck.status,
      passes: seisCheck.passes,
      overall_utilization: seisCheck.overallUtilization,
      h_ef_eff_in: seisCheck.detail.hEfEffIn,
      sqrt_fc_eff_psi: seisCheck.detail.sqrtFcEffPsi,
      phi_n_n_kip: seisCheck.detail.phiNNKip,
      phi_v_n_kip: seisCheck.detail.phiVNKip,
    });

    const sheet = documents.sheet(ctx, { number: params.sheet, name: "CONCRETE ANCHOR BOLT DESIGN (ACI 318-19 CH. 17)" });
    const bpBlock = structural.aciAnchorBoltBlock({ ...basePlateGroup, mark: "BP-1 Base Plate (2x2 3/4 in)" });
    documents.placeCalcBlock(ctx, sheet, bpBlock.template, { x: units.mm(25), y: units.mm(20) }, {
      title: bpBlock.title,
      options: bpBlock.options,
    });

    const seisBlock = structural.aciAnchorBoltBlock({ ...seismicPedestal, mark: "BP-2 Seismic Pedestal (SDC D)" });
    documents.placeCalcBlock(ctx, sheet, seisBlock.template, { x: units.mm(225), y: units.mm(20) }, {
      title: seisBlock.title,
      options: seisBlock.options,
    });
  },
});
