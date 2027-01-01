// SPDX-License-Identifier: Apache-2.0
/**
 * AISC Steel Construction Manual (16th Ed.) Part 7 / ANSI/AISC 360-22 Chapter J
 * eccentrically loaded bolt group analysis (`struct.eccentric_bolt_group`) via
 * `structural.eccentricBoltGroupCheck` and `structural.eccentricBoltGroupBlock`,
 * plus a live calculation sheet block placed on sheet `S-798`.
 *
 * Computes BOTH the exact 2D Instantaneous Center of Rotation (ICR, Crawford &
 * Kulak 1971 nonlinear load-deformation law) and the Elastic Vector Method
 * side-by-side, checking single-bolt shear (§J3.7), optional plate bearing &
 * tearout (§J3.10), and optional slip-critical resistance (§J3.8, Table J3.1).
 *
 * Run it: `npm run example -- eccentric-bolt-group`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-798", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("AISC 360-22 eccentric bolt group analysis on sheet S-798");
    ctx.note({
      publicNote:
        "Run AISC 16th Ed. Manual Part 7 / AISC 360-22 Chapter J eccentric bolt group ICR and elastic vector analysis on synthetic bracket connections and place a live calculation sheet block on S-798.",
    });

    // Primary passing bracket: 2 cols x 5 rows (3 in pitch, 3 in gage), 7/8 in A325-X double shear,
    // 30 deg inclined load at ex = 12 in with 3/8 in A36 gusset plate bearing check.
    const bracketSpec = {
      mark: "BG-101",
      grid: { rows: 5, cols: 2, pitch_in: 3, gage_in: 3 },
      bolt_diameter_in: 0.875 as const,
      bolt_grade: "A325-X" as const,
      shear_planes: 2 as const,
      plate_bearing: {
        t_in: 0.375,
        fu_ksi: 58,
        lc_edge_in: 2.0,
        lc_spacing_in: 2.0625,
        deformation_considered: true,
      },
      pu_kips: 95,
      load_angle_deg: 30,
      eccentricity_x_in: 12,
      eccentricity_y_in: 0,
      design_method: "LRFD" as const,
    };

    const bracket = structural.eccentricBoltGroupCheck(ctx, bracketSpec);

    // Classic AISC Manual Table 7-6 verification: 1x6 vertical line, s = 3 in, ex = 12 in.
    const table76 = structural.eccentricBoltGroupCheck(ctx, {
      mark: "BG-T76",
      grid: { rows: 6, cols: 1, pitch_in: 3 },
      bolt_diameter_in: 0.75,
      bolt_grade: "A325-N",
      shear_planes: 1,
      pu_kips: 30,
      load_angle_deg: 0,
      eccentricity_x_in: 12,
      design_method: "LRFD",
    });

    const refCount = ctx.calcs().find((c) => c.id === "struct.eccentric_bolt_group")?.references.count ?? 0;

    ctx.report("Eccentric bolt group (AISC 16th Ed. Part 7)", {
      bracket_bg101: {
        status: bracket.status,
        governing_limit_state: bracket.detail.governingLimitState,
        c_icr: Math.round(bracket.detail.cIcr * 10000) / 10000,
        c_elastic: Math.round(bracket.detail.cElastic * 10000) / 10000,
        icr_to_elastic_ratio: Math.round(bracket.detail.icrToElasticRatio * 1000) / 1000,
        single_bolt_avail_kips: Math.round(bracket.detail.singleBoltAvailKips * 1000) / 1000,
        group_avail_icr_kips: Math.round(bracket.detail.groupAvailIcrKips * 100) / 100,
        group_avail_elastic_kips: Math.round(bracket.detail.groupAvailElasticKips * 100) / 100,
        utilization_icr: Math.round(bracket.detail.utilizationIcr * 1000) / 1000,
      },
      table_7_6_1x6: {
        status: table76.status,
        c_icr: Math.round(table76.detail.cIcr * 10000) / 10000,
        r0_in: table76.detail.r0In !== null ? Math.round(table76.detail.r0In * 10000) / 10000 : null,
        c_elastic: Math.round(table76.detail.cElastic * 10000) / 10000,
      },
      reference_cases: refCount,
    });

    const block = structural.eccentricBoltGroupBlock(bracketSpec);
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "ECCENTRIC BOLT GROUP (AISC 360-22)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
      title: "ECCENTRIC BOLT GROUP BG-101 (AISC PART 7)",
      options: block.options,
    });
  },
});
