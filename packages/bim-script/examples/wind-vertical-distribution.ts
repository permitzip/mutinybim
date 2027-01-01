// SPDX-License-Identifier: Apache-2.0
/**
 * Vertical distribution of ASCE 7-22 Ch. 27 MWFRS wind pressures to horizontal
 * diaphragms (`struct.wind_vertical`, #2318): per-level Kz(z), qz/qh, windward
 * and leeward pressures, tributary diaphragm line loads w_i and forces F_i,
 * optional roof parapet load (§27.3.4), cumulative story shears V_i, story and
 * base overturning moments M_i / M_base, and the §27.1.5 16 psf minimum wall
 * load check.
 *
 * Every site wind speed, exposure category and code coefficient carries its
 * explicit `{ value, source }`: none are invented. Places the same calculation
 * as a live calculation block on a new sheet via `structural.windVerticalBlock`
 * and `documents.placeCalcBlock`.
 *
 * Run it: `npm run example -- wind-vertical-distribution`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

const SITE = "Synthetic site basis (use ASCE 7-22 hazard tool and project drawings)";
const site = (value: number, note: string) => ({ value, source: `${SITE}: ${note}` });
const table = (value: number, where: string) => ({ value, source: `${where} (example value)` });

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-793", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("Wind vertical distribution to diaphragms (ASCE 7-22 Ch. 27 MWFRS)");
    ctx.note({
      publicNote:
        "Run ASCE 7-22 Ch. 27 MWFRS wind vertical distribution to horizontal diaphragms (with roof parapet and §27.1.5 16 psf minimum check) on synthetic inputs, and place the live calculation block on a new sheet.",
    });

    const spec = {
      vMph: site(130, "basic wind speed V"),
      exposure: { value: "B" as const, source: `${SITE}: ASCE 7-22 §26.7 Exposure B` },
      kd: table(0.85, "ASCE 7-22 Table 26.6-1, Buildings MWFRS"),
      kzt: table(1.0, "ASCE 7-22 §26.8.2, flat terrain"),
      ke: table(1.0, "ASCE 7-22 Table 26.9-1, sea level / conservative"),
      g: table(0.85, "ASCE 7-22 §26.11.1, rigid structure"),
      cpWindward: table(0.8, "ASCE 7-22 Fig. 27.3-1, windward wall"),
      cpLeeward: table(-0.5, "ASCE 7-22 Fig. 27.3-1, leeward wall L/B <= 1"),
      widthFt: 80,
      parapet: {
        heightFt: 4,
        gcpn: table(1.5, "ASCE 7-22 §27.3.4, windward parapet GCpn"),
      },
      levels: [
        { name: "Level 2", elevationFt: 12 },
        { name: "Level 3", elevationFt: 24 },
        { name: "Level 4", elevationFt: 36 },
        { name: "Roof", elevationFt: 48 },
      ],
    };

    const res = structural.windVertical(ctx, spec);
    const d = res.detail;
    const checked = ctx.calcs().find((c) => c.id === "struct.wind_vertical")?.references.count ?? 0;

    ctx.report("Wind vertical distribution (ASCE 7-22 Ch. 27 MWFRS)", {
      mean_roof_height_ft: d.meanRoofHeightFt,
      qh_psf: Math.round(d.qhPsf * 100) / 100,
      parapet_force_kip: d.parapet ? Math.round(d.parapet.forceKip * 100) / 100 : null,
      story_forces_kip: d.levels.map((l) => Math.round(l.forceKip * 100) / 100),
      story_shears_kip: d.levels.map((l) => Math.round(l.storyShearKip * 100) / 100),
      overturning_moments_kip_ft: d.levels.map((l) => Math.round(l.overturningMomentKipFt * 100) / 100),
      calculated_base_shear_kip: Math.round(d.calculatedBaseShearKip * 100) / 100,
      minimum_wall_shear_kip: Math.round(d.minimumWallShearKip * 100) / 100,
      governs_minimum: d.governsMinimum,
      base_shear_kip: Math.round(d.baseShearKip * 100) / 100,
      base_overturning_moment_kip_ft: Math.round(d.baseOverturningMomentKipFt * 100) / 100,
      reference_cases: checked,
    });

    // Low-wind check: demonstrate ASCE 7-22 §27.1.5 16 psf minimum governing.
    const lowWind = structural.windVertical(ctx, {
      ...spec,
      vMph: site(95, "low-wind speed check"),
      widthFt: 60,
      parapet: undefined,
      levels: [
        { name: "Level 2", elevationFt: 12 },
        { name: "Roof", elevationFt: 24 },
      ],
    });
    ctx.report("Low-wind minimum check (§27.1.5)", {
      calculated_base_shear_kip: Math.round(lowWind.detail.calculatedBaseShearKip * 100) / 100,
      minimum_wall_shear_kip: Math.round(lowWind.detail.minimumWallShearKip * 100) / 100,
      governs_minimum: lowWind.detail.governsMinimum,
      base_shear_kip: Math.round(lowWind.detail.baseShearKip * 100) / 100,
    });

    // Place the same calculation as a live sheet block.
    const block = structural.windVerticalBlock({ ...spec, mark: "Synthetic 4-story + parapet" });
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "WIND VERTICAL DISTRIBUTION (SYNTHETIC CASE)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(22), y: units.mm(20) }, {
      title: "WIND VERTICAL DISTRIBUTION TO DIAPHRAGMS (SYNTHETIC CASE)",
      textSize: units.mm(1.65),
      options: block.options,
    });
  },
});
