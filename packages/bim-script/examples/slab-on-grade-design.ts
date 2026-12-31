// SPDX-License-Identifier: Apache-2.0
/**
 * Industrial concrete slab-on-grade design (ACI 360R-10 / PCA / Westergaard /
 * ACI 318-19 §22.6.5): evaluates a passing warehouse forklift slab (`SOG-1`)
 * and an undersized heavy storage rack post slab (`SOG-2`), records the slab
 * design basis in the Provenance Storybook, and places side-by-side live
 * calculation blocks onto sheet `S-777` with verified non-overlapping paper
 * coordinates.
 *
 * Run: `npm run example -- slab-on-grade-design`
 */
import { defineScript, documents, structural, units, type SlabOnGradeDesignSpec } from "@permitzip/bim-script";

const forkliftSlabSpec: SlabOnGradeDesignSpec = {
  mark: "SOG-1",
  basis: "Warehouse forklift aisle (8.5 kip dual wheel, doweled joints LT = 0.25, 400 psf storage, synthetic)",
  thickness_in: 8.0,
  fc_psi: 4000,
  subgrade_modulus_pci: 150,
  safety_factor: 2.0,
  wheel_load_lb: 8500,
  contact_area_in2: 36,
  load_position: "interior_and_edge",
  load_transfer_factor: 0.25,
  wheel_spacing_in: 42,
  uniform_load_psf: 400,
  joint_spacing_ft: 15,
  subgrade_friction_factor: 1.5,
  steel_fy_ksi: 60,
};

const undersizedRackSpec: SlabOnGradeDesignSpec = {
  mark: "SOG-2",
  basis: "Undersized 5.0 in trial slab under 18 kip back-to-back rack posts on 6x6 in plates (synthetic)",
  thickness_in: 5.0,
  fc_psi: 3500,
  subgrade_modulus_pci: 100,
  safety_factor: 2.0,
  wheel_load_lb: 18000,
  plate_length_in: 6,
  plate_width_in: 6,
  load_position: "interior_and_edge",
  load_transfer_factor: 0.25,
  wheel_spacing_in: 24,
  uniform_load_psf: 600,
  joint_spacing_ft: 15,
  subgrade_friction_factor: 1.5,
  steel_fy_ksi: 60,
};

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet", "drawing_item"], calc: ["struct.slab_on_grade_design"] },
  parameters: {
    sheet: { type: "text", label: "Number of the new sheet", default: "S-777", maxLength: 20 },
  },
  run(ctx, params) {
    ctx.label("Create ACI 360R-10 industrial slab-on-grade calculation sheet");
    ctx.note({
      publicNote:
        "Evaluated SOG-1 (8.0 in warehouse forklift slab, PASS) and SOG-2 (5.0 in undersized heavy rack post slab, FAIL) per ACI 360R-10, PCA/Westergaard, ACI 318-19 §22.6.5 punching shear, and ACI 360R §6.2 subgrade drag, and placed side-by-side live blocks on sheet S-777.",
    });

    const sog1 = structural.slabOnGradeDesign(ctx, forkliftSlabSpec);
    const sog2 = structural.slabOnGradeDesign(ctx, undersizedRackSpec);

    ctx.decisions.record({
      subject: { kind: "model" },
      key: "slab_on_grade_design_basis",
      value: "ACI 360R-10 / PCA Westergaard (SF = 2.0, LT = 0.25 doweled joints, ACI 318-19 §22.6.5 punching)",
      reasoning:
        "SOG-1 (8.0 in, 4000 psi, k = 150 pci) passes both flexure (DCR 0.955) and punching (DCR 0.298). SOG-2 (5.0 in, 3500 psi, k = 100 pci) fails flexure and punching and requires at least 13.5 in or baseplate/concrete redesign.",
      publicNote: "Adopted ACI 360R-10 / PCA Westergaard flexural fatigue basis (SF = 2.0) and ACI 318-19 §22.6.5 punching shear check for SOG-1 and SOG-2.",
      decidedBy: "structural_engineer",
    });

    const sheetNumber = String(params.sheet || "S-777");
    const sheet = documents.sheet(ctx, {
      number: sheetNumber,
      name: "INDUSTRIAL SLAB-ON-GRADE DESIGN (ACI 360R-10)",
    });

    const sog1Block = structural.slabOnGradeDesignBlock(forkliftSlabSpec);
    const sog2Block = structural.slabOnGradeDesignBlock(undersizedRackSpec);

    const sog1ItemId = documents.placeCalcBlock(ctx, sheet, sog1Block.template, { x: units.mm(25), y: units.mm(25) }, {
      title: "SOG-1 - WAREHOUSE FORKLIFT SLAB (8.0 IN, PASS)",
      options: sog1Block.options,
    });
    const sog2ItemId = documents.placeCalcBlock(ctx, sheet, sog2Block.template, { x: units.mm(445), y: units.mm(25) }, {
      title: "SOG-2 - HEAVY RACK POST TRIAL SLAB (5.0 IN, FAIL)",
      options: sog2Block.options,
    });

    const layout = documents.inspectSheetLayout(ctx, sheet);
    const refCount = ctx.calcs().find((c) => c.id === "struct.slab_on_grade_design")?.references.count ?? 0;

    ctx.report("Industrial slab-on-grade design (ACI 360R-10)", {
      sheetNumber,
      referenceCases: refCount,
      sog1: {
        itemId: sog1ItemId,
        status: sog1.status,
        flexuralDcr: sog1.detail.flexuralDcr,
        punchingDcr: sog1.detail.punchingDcr,
        subgradeDragSteelInSqPerFt: sog1.detail.subgradeDragSteelInSqPerFt,
        recommendedThicknessIn: sog1.detail.recommendedThicknessIn,
      },
      sog2: {
        itemId: sog2ItemId,
        status: sog2.status,
        flexuralDcr: sog2.detail.flexuralDcr,
        punchingDcr: sog2.detail.punchingDcr,
        recommendedThicknessIn: sog2.detail.recommendedThicknessIn,
        failedChecks: sog2.detail.failedChecks,
      },
      layout: {
        overlaps: layout.overlaps.length,
        outOfBounds: layout.outOfBounds.length,
        items: layout.items.length,
      },
    });
  },
});
