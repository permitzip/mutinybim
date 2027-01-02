// SPDX-License-Identifier: Apache-2.0
/**
 * AISC Steel Construction Manual (16th Ed.) Part 8 / AISC 360-22 §J2.4
 * eccentrically loaded fillet weld group analysis (`struct.eccentric_weld_group`)
 * via `structural.eccentricWeldGroupCheck` and `structural.eccentricWeldGroupBlock`,
 * placing a live calculation block on sheet S-799.
 *
 * Synthetic benchmark inputs only — compare against an independent engineering check.
 *
 * Run it: `npm run example -- eccentric-weld-group`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {
    sheet: { type: "text", label: "Number of the new sheet", default: "S-799", maxLength: 20 },
  },
  run(ctx, params) {
    ctx.label("AISC 360-22 eccentric fillet weld group calculation on a new sheet");
    ctx.note({
      publicNote:
        "Run AISC Manual 16th Ed. Part 8 / AISC 360-22 J2.4 Instantaneous Center of Rotation (ICR) and Elastic Vector fillet weld group checks on synthetic bracket geometries and place the live calculation block on sheet S-799.",
    });

    const bracketSpec = {
      mark: "BRK-W1",
      shape: "c_shape" as const,
      l_in: 12,
      kl_in: 6,
      weld_size_sixteenths: 5,
      electrode: "E70XX" as const,
      base_metal: {
        t_min_in: 0.5,
        fu_ksi: 65,
        fy_ksi: 50,
        double_sided: false,
      },
      pu_kips: 75,
      load_angle_deg: 0,
      eccentricity_x_in: 10,
      eccentricity_y_in: 0,
      design_method: "LRFD" as const,
    };

    const res = structural.eccentricWeldGroupCheck(ctx, bracketSpec);
    const referenceCount = ctx.calcs().find((c) => c.id === "struct.eccentric_weld_group")?.references.count ?? 0;

    ctx.report("Eccentric weld group (AISC 360-22 J2.4 / Part 8)", {
      mark: bracketSpec.mark,
      status: res.status,
      c_icr: Math.round(res.detail.cIcr * 10000) / 10000,
      phi_rn_icr_kips: Math.round(res.detail.phiRnIcrKips * 100) / 100,
      phi_rn_elastic_kips: Math.round(res.detail.phiRnElasticKips * 100) / 100,
      icr_to_elastic_ratio: Math.round(res.detail.icrToElasticRatio * 1000) / 1000,
      d_req_sixteenths: res.detail.dReqSixteenths,
      utilization: Math.round(res.detail.utilization * 1000) / 1000,
      reference_cases: referenceCount,
    });

    const block = structural.eccentricWeldGroupBlock(bracketSpec);
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "ECCENTRIC FILLET WELD GROUP (AISC 360-22)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(25) }, {
      title: "ECCENTRIC WELD GROUP BRK-W1 (AISC 360-22 J2.4)",
      options: block.options,
    });
  },
});
