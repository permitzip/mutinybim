// SPDX-License-Identifier: Apache-2.0
/**
 * Cantilever reinforced concrete retaining wall stability (IBC §1807.2.3 /
 * Rankine earth pressure) and ACI 318-19 / ASCE 7-22 LRFD structural concrete
 * design with `ctx.calc`, plus a live calculation sheet block on a new sheet.
 *
 * Demonstrates:
 *  1. Standard 10 ft level-backfill cantilever wall (PASS all stability and
 *     ACI 318-19 stem, heel and toe checks).
 *  2. Cracked-base eccentricity edge case (`e > B/6`) triggering the triangular
 *     toe bearing pressure formula and uplift warning.
 *  3. Live calculation block placed on a new sheet (`S-795`).
 *
 * Run it: `npm run example -- retaining-wall-cantilever`
 */
import { defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-795", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("Cantilever concrete retaining wall stability and ACI 318-19 design on a new sheet");
    ctx.note({
      publicNote:
        "Run struct.retaining_wall_cantilever (Rankine active pressure, service overturning/sliding/eccentricity/bearing, and ACI 318-19 stem/heel/toe flexure & shear) and place the live calculation block on a new sheet.",
    });

    const wallInputs = {
      mark: "RW-1",
      stem_height_ft: 10,
      stem_top_thickness_in: 12,
      stem_bottom_thickness_in: 12,
      footing_thickness_in: 16,
      toe_length_ft: 2.5,
      heel_length_ft: 4.5,
      soil_unit_weight_pcf: 120,
      soil_friction_deg: 30,
      base_friction_coeff: 0.5,
      allowable_bearing_psf: 3000,
      surcharge_psf: 0,
      fc_psi: 4000,
      fy_psi: 60_000,
      stem_bar_size: "#6" as const,
      stem_bar_spacing_in: 6,
      heel_bar_size: "#5" as const,
      heel_bar_spacing_in: 8,
      toe_bar_size: "#5" as const,
      toe_bar_spacing_in: 8,
    };

    const res = ctx.calc({ calc: "struct.retaining_wall_cantilever", inputs: wallInputs });
    if (!res.ok) throw new Error(res.reason);

    const val = (values: readonly { key: string; value: number | string | boolean | null }[], key: string) =>
      values.find((x) => x.key === key)?.value ?? null;

    const refCount = ctx.calcs().find((c) => c.id === "struct.retaining_wall_cantilever")?.references.count ?? 0;
    ctx.report("Cantilever retaining wall RW-1 (ACI 318-19 / ASCE 7-22)", {
      base_width_ft: val(res.run.values, "base_width_ft"),
      ka: val(res.run.values, "ka"),
      fs_overturning: val(res.run.values, "fs_overturning"),
      fs_sliding: val(res.run.values, "fs_sliding"),
      eccentricity_ft: val(res.run.values, "eccentricity_ft"),
      q_max_psf: val(res.run.values, "q_max_psf"),
      bearing_distribution: val(res.run.values, "bearing_distribution"),
      stem_mu_kip_ft: val(res.run.values, "stem_mu_kip_ft"),
      stem_phi_mn_kip_ft: val(res.run.values, "stem_phi_mn_kip_ft"),
      heel_mu_kip_ft: val(res.run.values, "heel_mu_kip_ft"),
      toe_mu_kip_ft: val(res.run.values, "toe_mu_kip_ft"),
      passes: val(res.run.values, "passes"),
      reference_cases: refCount,
    });

    // Edge case: narrow toe shifts resultant outside the middle third (e > B/6), triggering cracked-base triangular bearing.
    const cracked = ctx.calc({
      calc: "struct.retaining_wall_cantilever",
      inputs: {
        mark: "RW-4",
        stem_height_ft: 12,
        stem_top_thickness_in: 12,
        stem_bottom_thickness_in: 12,
        footing_thickness_in: 18,
        toe_length_ft: 1.0,
        heel_length_ft: 5.0,
        soil_unit_weight_pcf: 120,
        soil_friction_deg: 30,
        base_friction_coeff: 0.6,
        allowable_bearing_psf: 2500,
        surcharge_psf: 100,
        fc_psi: 4000,
        fy_psi: 60_000,
      },
    });
    if (!cracked.ok) throw new Error(cracked.reason);
    ctx.report("Cracked-base eccentricity edge case RW-4", {
      fs_overturning: val(cracked.run.values, "fs_overturning"),
      fs_sliding: val(cracked.run.values, "fs_sliding"),
      bearing_distribution: val(cracked.run.values, "bearing_distribution"),
      q_max_psf: val(cracked.run.values, "q_max_psf"),
      passes: val(cracked.run.values, "passes"),
      warnings: cracked.run.issues.filter((i) => i.severity === "warning").map((i) => i.message),
    });

    const sheet = documents.sheet(ctx, { number: params.sheet, name: "CANTILEVER RETAINING WALL CALCULATION" });
    documents.placeCalcBlock(ctx, sheet, "struct.retaining_wall_cantilever", { x: units.mm(25), y: units.mm(20) }, {
      title: "CANTILEVER RETAINING WALL — RW-1 (ACI 318-19 / ASCE 7-22)",
      options: wallInputs,
    });
  },
});
