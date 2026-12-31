// SPDX-License-Identifier: Apache-2.0
/**
 * ACI 318-19 Chapter 11 & §18.10 Reinforced Concrete Structural Shear Wall Design
 * (`struct.rc_shear_wall`) via `structural.rcShearWallCheck` and
 * `structural.rcShearWallBlock`, placing the live calculation block on sheet S-797.
 *
 * Exercises:
 * - Passing special RC shear wall (hw/lw = 2.33, αc = 2.0, flexure-controlled, SBE not required)
 * - High-demand special RC shear wall triggering Special Boundary Elements (§18.10.6.2 & §18.10.6.3)
 * - Net axial tension reduces the concrete shear contribution. All three examples use supplied amplified Ve.
 * - Tension-axial / uplift overturning wall (Pu < 0, neutral axis shift, φf = 0.90)
 *
 * Run it: `npm run example -- rc-shear-wall`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

const CONCRETE_SRC = "Synthetic project structural notes, normalweight concrete";
const STEEL_SRC = "Synthetic ASTM A706 Grade 60 reinforcing steel";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-797", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("ACI 318-19 RC shear wall design on a new sheet");
    ctx.note({
      publicNote:
        "Run ACI 318-19 Chapter 11 and §18.10 reinforced concrete structural shear wall checks via structural.rcShearWallCheck and place the live struct.rc_shear_wall calculation block on sheet S-797.",
    });

    const specialPassingSpec = {
      mark: "SW-1",
      category: "special" as const,
      vu_amplified: true,
      lw_in: 180,
      h_in: 12,
      hw_in: 420,
      h_story_in: 144,
      fc_psi: { value: 5000, source: CONCRETE_SRC },
      fy_psi: { value: 60000, source: STEEL_SRC },
      lambda: 1,
      curtains: 2 as const,
      transverse_bars: { bar_size: "#4" as const, spacing_in: 10 },
      longitudinal_bars: { bar_size: "#4" as const, spacing_in: 10 },
      boundary_bars: { count: 6, bar_size: "#7" as const },
      lbe_in: 24,
      cover_in: 2,
      pu_kip: 450,
      vu_kip: 260,
      mu_kip_ft: 3200,
      delta_u_over_hw: 0.006,
      flexure_controlled_shear: true,
      shear_cap_mode: "single_wall" as const,
      friction_mu: 1.0,
      check_sliding: true,
    };

    const specialPassing = structural.rcShearWallCheck(ctx, specialPassingSpec);

    const sbeTriggered = structural.rcShearWallCheck(ctx, {
      mark: "SW-2",
      category: "special",
      vu_amplified: true,
      lw_in: 144,
      h_in: 12,
      hw_in: 432,
      fc_psi: { value: 4000, source: CONCRETE_SRC },
      fy_psi: { value: 60000, source: STEEL_SRC },
      lambda: 1,
      curtains: 2,
      rho_t: 0.0025,
      s_t_in: 12,
      rho_l: 0.0025,
      s_l_in: 12,
      as_boundary_in2: 6.0,
      lbe_in: 16,
      cover_in: 2,
      pu_kip: 1200,
      vu_kip: 350,
      mu_kip_ft: 4200,
      delta_u_over_hw: 0.012,
      flexure_controlled_shear: false,
      shear_cap_mode: "single_wall",
      friction_mu: 1.0,
      check_sliding: true,
    });

    const upliftWall = structural.rcShearWallCheck(ctx, {
      mark: "SW-4",
      category: "special",
      vu_amplified: true,
      lw_in: 160,
      h_in: 12,
      hw_in: 280,
      fc_psi: { value: 5000, source: CONCRETE_SRC },
      fy_psi: { value: 60000, source: STEEL_SRC },
      lambda: 1,
      curtains: 2,
      rho_t: 0.0035,
      s_t_in: 10,
      rho_l: 0.0035,
      s_l_in: 10,
      as_boundary_in2: 4.8,
      lbe_in: 20,
      cover_in: 2,
      pu_kip: -180,
      vu_kip: 220,
      mu_kip_ft: 1600,
      flexure_controlled_shear: true,
      shear_cap_mode: "single_wall",
      friction_mu: 1.0,
      check_sliding: true,
    });

    const refCount = ctx.calcs().find((c) => c.id === "struct.rc_shear_wall")?.references.count ?? 0;

    ctx.report("RC shear wall checks (ACI 318-19)", {
      reference_cases: refCount,
      sw1_passing: {
        status: specialPassing.status,
        phiVnKip: Math.round(specialPassing.detail.phiVnKip * 100) / 100,
        phiMnKipFt: Math.round(specialPassing.detail.phiMnKipFt * 100) / 100,
        cIn: Math.round(specialPassing.detail.cIn * 100) / 100,
        sbeStatus: specialPassing.detail.sbeStatus,
        phiVnSlidingKip: Math.round(specialPassing.detail.phiVnSlidingKip * 100) / 100,
      },
      sw2_sbe_triggered: {
        status: sbeTriggered.status,
        failedChecks: sbeTriggered.detail.failedChecks,
        cIn: Math.round(sbeTriggered.detail.cIn * 100) / 100,
        cLimitIn: sbeTriggered.detail.cLimitIn !== null ? Math.round(sbeTriggered.detail.cLimitIn * 100) / 100 : null,
        sbeStatus: sbeTriggered.detail.sbeStatus,
        lbeReqIn: sbeTriggered.detail.lbeReqIn !== null ? Math.round(sbeTriggered.detail.lbeReqIn * 100) / 100 : null,
      },
      sw4_uplift: {
        status: upliftWall.status,
        alphaC: upliftWall.detail.alphaC,
        cIn: Math.round(upliftWall.detail.cIn * 100) / 100,
        phiFlexure: upliftWall.detail.phiFlexure,
        phiMnKipFt: Math.round(upliftWall.detail.phiMnKipFt * 100) / 100,
      },
    });

    const block = structural.rcShearWallBlock(specialPassingSpec);
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "RC SHEAR WALL DESIGN (ACI 318-19)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
      title: "RC SHEAR WALL SW-1 (ACI 318-19 Ch. 11 & 18.10)",
      options: block.options,
    });
  },
});
