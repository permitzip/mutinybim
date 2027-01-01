// SPDX-License-Identifier: Apache-2.0
/**
 * ANSI/SDI C-2017, AISI S100, and ACI 318 composite steel floor deck slab
 * design (`struct.steel_deck_sdi`) via `structural.steelDeckSdiCheck` and
 * `structural.steelDeckSdiBlock`, plus a live calculation sheet block placed
 * on a new structural sheet (`S-794`).
 *
 * Evaluates Stage 1 unshored wet-concrete construction (positive/negative
 * bending, web shear, wet-concrete ponding deflection <= min(L/180, 0.75 in),
 * analytical maximum unshored span, and temporary shoring flag), Stage 2
 * hardened composite slab (modular ratio, transformed I_cr / I_u / I_d,
 * composite flexural strength M_n, vertical concrete shear V_c, live-load
 * deflection <= L/360), minimum 2.0 in concrete topping, and §2.4.1
 * shrinkage/temperature WWR selection.
 *
 * Run it: `npm run example -- steel-deck-sdi`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-794", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("Composite steel floor deck slab design on a new sheet");
    ctx.note({
      publicNote:
        "Run ANSI/SDI C-2017 composite steel floor deck slab checks (Stage 1 unshored construction, Stage 2 composite strength & serviceability, and shrinkage/temperature WWR) via structural.steelDeckSdiCheck on illustrative commercial office and over-spanned deck cases, and place the live calculation block on a new sheet.",
    });

    const officeSlab = {
      mark: "SD-1",
      deck_profile: "2VL" as const,
      gage: 20 as const,
      fy_ksi: 40,
      slab_total_depth_in: 5.25,
      concrete_type: "light_weight" as const,
      fc_psi: 3500,
      span_ft: 9,
      span_condition: "triple" as const,
      design_method: "LRFD" as const,
      sdl_psf: 15,
      ll_psf: 50,
    };

    const office = structural.steelDeckSdiCheck(ctx, officeSlab);
    const checked = ctx.calcs().find((c) => c.id === "struct.steel_deck_sdi")?.references.count ?? 0;

    ctx.report("Commercial office composite deck (ANSI/SDI C-2017)", {
      status: office.status,
      properties: office.detail.deckSource ?? "Illustrative section. Supply custom_deck and deck_source.",
      shoring_required: office.shoringRequired,
      max_unshored_span_ft: Number(office.maxUnshoredSpanFt.toFixed(2)),
      topping_in: office.detail.toppingThicknessIn,
      stage1_pos_dc: Number(office.detail.stage1PosMomentUtilization.toFixed(3)),
      stage1_wet_defl_in: Number(office.detail.stage1WetDeflectionIn.toFixed(3)),
      composite_id_in4_ft: Number(office.detail.idIn4Ft.toFixed(2)),
      composite_phi_mn_kip_ft: Number(office.detail.compositeDesignMomentKipFt.toFixed(3)),
      composite_flexure_dc: Number(office.detail.compositeMomentUtilization.toFixed(3)),
      live_defl_in: Number(office.detail.liveLoadDeflectionIn.toFixed(4)),
      recommended_wwr: office.detail.recommendedWwr,
      reference_cases: checked,
    });

    // Over-spanned single-span 1.5VL 22 ga deck triggers shoring_required = true and FAIL.
    const overSpanned = structural.steelDeckSdiCheck(ctx, {
      mark: "SD-2-SHORED",
      deck_profile: "1.5VL",
      gage: 22,
      slab_total_depth_in: 4.5,
      concrete_type: "normal_weight",
      fc_psi: 3500,
      span_ft: 10,
      span_condition: "single",
      design_method: "LRFD",
      sdl_psf: 15,
      ll_psf: 50,
    });
    ctx.report("Over-spanned 1.5VL 22 ga deck (shoring check)", {
      status: overSpanned.status,
      shoring_required: overSpanned.shoringRequired,
      max_unshored_span_ft: Number(overSpanned.maxUnshoredSpanFt.toFixed(2)),
      governing_unshored_limit: overSpanned.detail.governingUnshoredLimit,
      failed_checks: overSpanned.detail.failedChecks,
    });

    const block = structural.steelDeckSdiBlock(officeSlab);
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "COMPOSITE STEEL DECK SLAB (ANSI/SDI C-2017)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
      title: block.title,
      options: block.options,
    });
  },
});
