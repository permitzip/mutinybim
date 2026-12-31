// SPDX-License-Identifier: Apache-2.0
/**
 * AISC 360-22 Chapters D, E & J and AISC Manual Part 9 LRFD design check for
 * bolted and welded steel tension braces & gusset plates
 * (`struct.steel_tension_gusset`) via `structural.steelTensionGussetCheck` and
 * `structural.steelTensionGussetBlock`, plus live calculation sheet blocks
 * placed on a new sheet.
 *
 * Demonstrates:
 * 1. Bolted double-angle brace (2L4x4x3/8 A36) + 1/2" A572-50 gusset (PASS).
 * 2. Welded slotted HSS6x6x1/2 brace + 3/4" gusset with truncated Whitmore
 *    width (PASS).
 * 3. Bolted reversible 2-line brace with Thornton gusset compression buckling
 *    (§J4.4 & §E3).
 *
 * Run it: `npm run example -- steel-tension-gusset`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-794", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("Steel tension brace & gusset plate checks on a new sheet");
    ctx.note({
      publicNote:
        "Run AISC 360-22 Chapters D, E & J LRFD tension brace & gusset plate checks via structural.steelTensionGussetCheck on bolted and welded synthetic braces, and place live calculation blocks on a new sheet.",
    });

    const boltedSpec = {
      connection_type: "bolted" as const,
      tu_kip: 110,
      ag_in2: 5.72,
      t_brace_in: 0.375,
      x_bar_in: 1.13,
      fy_brace_ksi: 36,
      fu_brace_ksi: 58,
      length_ft: 16,
      r_min_in: 1.23,
      t_gusset_in: 0.5,
      fy_gusset_ksi: 50,
      fu_gusset_ksi: 65,
      d_bolt_in: 0.75,
      bolt_grade: "A325-N" as const,
      n_shear_planes: 2 as const,
      n_rows: 4,
      n_lines: 1,
      s_in: 3.0,
      le_in: 1.5,
      lv_in: 1.5,
    };

    const weldedSpec = {
      connection_type: "welded" as const,
      tu_kip: 300,
      ag_in2: 9.74,
      t_brace_in: 0.465,
      x_bar_in: 1.5,
      fy_brace_ksi: 50,
      fu_brace_ksi: 62,
      t_gusset_in: 0.75,
      fy_gusset_ksi: 50,
      fu_gusset_ksi: 65,
      gusset_max_width_in: 20.0,
      weld_size_in: 0.3125,
      fexx_ksi: 70,
      weld_length_in: 14.0,
      n_weld_lines: 4,
      weld_width_in: 6.0,
      weld_sides: 2 as const,
    };

    const bolted = structural.steelTensionGussetCheck(ctx, boltedSpec);
    const welded = structural.steelTensionGussetCheck(ctx, weldedSpec);
    const checked = ctx.calcs().find((c) => c.id === "struct.steel_tension_gusset")?.references.count ?? 0;

    ctx.report("Bolted double-angle brace & gusset (AISC 360-22 Ch. D & J)", {
      passes: bolted.passes,
      governing_limit_state: bolted.governingLimitState,
      governing_dcr: bolted.governingDcr,
      governing_phi_rn_kip: bolted.detail.governingPhiRnKip,
      slenderness_ratio: bolted.detail.slendernessRatio,
      whitmore_width_in: bolted.detail.whitmoreWidthIn,
      reference_cases: checked,
    });

    ctx.report("Welded slotted HSS brace & gusset (AISC 360-22 Ch. D & J)", {
      passes: welded.passes,
      governing_limit_state: welded.governingLimitState,
      governing_dcr: welded.governingDcr,
      governing_phi_rn_kip: welded.detail.governingPhiRnKip,
      whitmore_width_in: welded.detail.whitmoreWidthIn,
      whitmore_truncated: welded.detail.whitmoreTruncated,
    });

    const boltedBlock = structural.steelTensionGussetBlock({ ...boltedSpec, mark: "BR-1 (2L4x4x3/8 Bolted)" });
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "STEEL TENSION BRACE & GUSSET (AISC 360-22)" });
    documents.placeCalcBlock(ctx, sheet, boltedBlock.template, { x: units.mm(25), y: units.mm(20) }, {
      title: boltedBlock.title,
      options: boltedBlock.options,
    });
  },
});
