// SPDX-License-Identifier: Apache-2.0
/**
 * Steel beam-to-column welded-flange moment connection checks per AISC 360-22
 * Chapter J10 (LRFD) using `structural.steelMomentConnection` and live
 * calculation blocks (`struct.steel_moment_connection`) on a new sheet.
 *
 * Checks all five AISC 360-22 Section J10 limit states (flange local bending,
 * web local yielding, web local crippling, two-sided web compression buckling,
 * and web panel-zone shear with axial reduction), plus transverse continuity
 * plate and web doubler plate sizing and verification per Section J10.8.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- steel-moment-connection`.
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {
    sheet: { type: "text", label: "Number of the new sheet", default: "S-704", maxLength: 20 },
  },
  run(ctx, params) {
    ctx.label("Steel moment connection checks (AISC 360-22 J10) on a new sheet");
    ctx.note({
      publicNote:
        "Run AISC 360-22 Ch. J10 welded-flange moment connection checks for an unstiffened exterior joint and a stiffened + doubler-plated joint, then place both as live calc blocks on a new sheet.",
    });

    const heavySpec = {
      mark: "MC-1 (W18X50 to W14X132)",
      beam_section: "W18X50",
      column_section: "W14X132",
      fy_beam_ksi: 50,
      fy_column_ksi: 50,
      column_location: "exterior" as const,
      beam_side: "one_sided" as const,
      at_column_top: false,
      story_height_ft: 14,
      pu_column_kip: 250,
      mu_kip_ft: 280,
      panel_zone_inelastic: false,
    };

    const reinforcedSpec = {
      mark: "MC-2 (W24X76 to W14X61)",
      beam_section: "W24X76",
      column_section: "W14X61",
      fy_beam_ksi: 50,
      fy_column_ksi: 50,
      column_location: "exterior" as const,
      beam_side: "one_sided" as const,
      at_column_top: false,
      story_height_ft: 14,
      pu_column_kip: 450,
      mu_kip_ft: 550,
      panel_zone_inelastic: false,
      continuity_plate_thickness_in: 0.5,
      doubler_plate_thickness_in: 0.5,
    };

    const heavy = structural.steelMomentConnection(ctx, heavySpec);
    const reinforced = structural.steelMomentConnection(ctx, reinforcedSpec);

    ctx.report("Steel moment connection checks (AISC 360-22 J10)", {
      mc1: {
        status: heavy.status,
        governingLimitState: heavy.governingLimitState,
        governingDcr: Number(heavy.governingDcr.toFixed(3)),
        continuityPlateRequired: heavy.continuityPlateRequired,
        doublerPlateRequired: heavy.doublerPlateRequired,
      },
      mc2: {
        status: reinforced.status,
        governingLimitState: reinforced.governingLimitState,
        governingDcr: Number(reinforced.governingDcr.toFixed(3)),
        continuityPlateRequired: reinforced.continuityPlateRequired,
        minContinuityPlateThicknessIn: Number(reinforced.minContinuityPlateThicknessIn.toFixed(3)),
        doublerPlateRequired: reinforced.doublerPlateRequired,
        minDoublerPlateThicknessIn: Number(reinforced.minDoublerPlateThicknessIn.toFixed(3)),
      },
    });

    const sheet = documents.sheet(ctx, { number: params.sheet, name: "STEEL MOMENT CONNECTIONS (AISC 360-22 J10)" });
    documents.placeCalcBlock(
      ctx,
      sheet,
      "struct.steel_moment_connection",
      { x: units.mm(20), y: units.mm(24) },
      {
        title: "MC-1: W18X50 TO W14X132 (BARE COLUMN)",
        options: structural.steelMomentConnectionSheetOptions(heavySpec),
      },
    );
    documents.placeCalcBlock(
      ctx,
      sheet,
      "struct.steel_moment_connection",
      { x: units.mm(215), y: units.mm(24) },
      {
        title: "MC-2: W24X76 TO W14X61 (WITH PLATES)",
        options: structural.steelMomentConnectionSheetOptions(reinforcedSpec),
      },
    );
  },
});
