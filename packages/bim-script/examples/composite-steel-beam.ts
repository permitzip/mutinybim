// SPDX-License-Identifier: Apache-2.0
/**
 * Composite steel beam design check per AISC 360-22 Chapter I (LRFD) using
 * `ctx.calc({ calc: "struct.composite_steel_beam", inputs })`, then placing
 * live calculation blocks on a new structural sheet via `documents.placeCalcBlock`.
 *
 * Demonstrates:
 *   1. Interior full-composite W16X26 beam with solid concrete slab (PNA in slab).
 *   2. Spandrel/edge W12X26 beam with perpendicular formed steel deck (R_g / R_p
 *      reductions, lightweight concrete, asymmetric slab edge width, phi_v = 1.00).
 *
 * Run it: `npm run example -- composite-steel-beam`.
 */
import { defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {
    sheet: { type: "text", label: "Number of the new sheet", default: "S-796", maxLength: 20 },
  },
  run(ctx, params) {
    ctx.label("AISC 360-22 composite steel beam calculations and sheet");
    ctx.note({
      publicNote:
        "Run AISC 360-22 Chapter I composite steel beam checks (solid slab full composite and perpendicular metal deck spandrel beam) and place live calculation blocks on a new sheet.",
    });

    const interiorInputs = {
      mark: "B-101",
      section: "W16X26",
      span_ft: 30,
      beam_spacing_ft: 10,
      fy_ksi: 50,
      fc_ksi: 4.0,
      wc_pcf: 145,
      slab_depth_in: 4.5,
      deck_orientation: "solid_slab" as const,
      stud_diameter_in: 0.75,
      stud_fu_ksi: 65,
      studs_per_half_span: 20,
      dead_construction_plf: 600,
      construction_deflection_limit: 240,
      construction_live_plf: 200,
      superimposed_dead_plf: 150,
      live_plf: 800,
    };

    const spandrelInputs = {
      mark: "B-102",
      section: "W12X26",
      span_ft: 24,
      beam_spacing_right_ft: 10,
      edge_distance_left_ft: 1.0,
      fy_ksi: 50,
      fc_ksi: 3.5,
      wc_pcf: 115,
      slab_depth_in: 5.5,
      deck_orientation: "perpendicular" as const,
      deck_depth_in: 2.0,
      deck_rib_width_in: 6.0,
      stud_diameter_in: 0.75,
      stud_fu_ksi: 65,
      stud_spacing_in: 12,
      studs_per_rib: 2,
      e_mid_ht_in: 1.5,
      dead_construction_plf: 350,
      construction_deflection_limit: 240,
      superimposed_dead_plf: 100,
      live_plf: 450,
    };

    const interior = ctx.calc({ calc: "struct.composite_steel_beam", inputs: interiorInputs });
    if (!interior.ok) throw new Error(interior.reason);
    const spandrel = ctx.calc({ calc: "struct.composite_steel_beam", inputs: spandrelInputs });
    if (!spandrel.ok) throw new Error(spandrel.reason);

    const pick = (run: typeof interior.run, key: string) => run.values.find((v) => v.key === key)?.value ?? null;
    const refCount = ctx.calcs().find((c) => c.id === "struct.composite_steel_beam")?.references.count ?? 0;

    ctx.report("Interior composite beam B-101 (W16X26, solid slab)", {
      b_eff_in: pick(interior.run, "b_eff"),
      composite_action_pct: pick(interior.run, "composite_action_pct"),
      pna_location: pick(interior.run, "pna_location"),
      phi_m_n_kip_ft: pick(interior.run, "phi_m_n"),
      flexure_utilization: pick(interior.run, "flexure_utilization"),
      phi_v_n_kip: pick(interior.run, "phi_v_n"),
      i_lb_in4: pick(interior.run, "i_lb"),
      delta_live_in: pick(interior.run, "delta_live"),
      passes: pick(interior.run, "passes"),
      reference_cases: refCount,
    });

    ctx.report("Spandrel composite beam B-102 (W12X26, perpendicular metal deck)", {
      b_eff_in: pick(spandrel.run, "b_eff"),
      r_g: pick(spandrel.run, "r_g"),
      r_p: pick(spandrel.run, "r_p"),
      q_n_kip: pick(spandrel.run, "q_n"),
      composite_action_pct: pick(spandrel.run, "composite_action_pct"),
      pna_location: pick(spandrel.run, "pna_location"),
      phi_m_n_kip_ft: pick(spandrel.run, "phi_m_n"),
      phi_v: pick(spandrel.run, "phi_v"),
      phi_v_n_kip: pick(spandrel.run, "phi_v_n"),
      passes: pick(spandrel.run, "passes"),
    });

    const sheet = documents.sheet(ctx, { number: params.sheet, name: "COMPOSITE STEEL BEAM CALCS (AISC 360-22 CH. I)" });
    documents.placeCalcBlock(ctx, sheet, "struct.composite_steel_beam", { x: units.mm(20), y: units.mm(25) }, {
      title: "COMPOSITE BEAM B-101 — W16X26 INTERIOR",
      textSize: units.mm(1.6),
      options: interiorInputs,
    });
    documents.placeCalcBlock(ctx, sheet, "struct.composite_steel_beam", { x: units.mm(215), y: units.mm(25) }, {
      title: "COMPOSITE BEAM B-102 — W12X26 SPANDREL",
      textSize: units.mm(1.6),
      options: spandrelInputs,
    });
  },
});
