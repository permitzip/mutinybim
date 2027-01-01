// SPDX-License-Identifier: Apache-2.0
/**
 * Industrial concrete slab-on-grade design (ACI 360R-10 / PCA / Westergaard /
 * ACI 318-19 §22.6.5): compares a warehouse forklift slab (`SOG-1`)
 * and an undersized heavy storage rack post slab (`SOG-2`), reports the slab
 * design basis and first passing trial, and places side-by-side live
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
  wheel_interaction_factor: 2,
  wheel_interaction_source: "Linear envelope of two equal wheel peaks over all trial thicknesses.",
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
    const trial = structural.slabOnGradeDesign(ctx, forkliftSlabSpec);
    const checkedForklift = {
      ...forkliftSlabSpec,
      thickness_in: trial.detail.recommendedThicknessIn ?? forkliftSlabSpec.thickness_in,
    };
    const sog1 = structural.slabOnGradeDesign(ctx, checkedForklift);
    const sog2 = structural.slabOnGradeDesign(ctx, undersizedRackSpec);
    const sheetNumber = String(params.sheet || "S-777");
    ctx.note({
      publicNote:
        `Synthetic trial on ${sheetNumber}: SOG-1 ${trial.detail.thicknessIn} in (${trial.status}), ` +
        `rechecked at ${sog1.detail.thicknessIn} in (${sog1.status}). SOG-2 ${sog2.detail.thicknessIn} in (${sog2.status}). ` +
        "ACI 360R-10 / PCA, SF = 2.0, assumed LT = 0.25, separate aisle and wheel cases, ACI 318-19 punching.",
    });
    const sheet = documents.sheet(ctx, {
      number: sheetNumber,
      name: "INDUSTRIAL SLAB-ON-GRADE DESIGN (ACI 360R-10)",
    });

    const sog1Block = structural.slabOnGradeDesignBlock(checkedForklift);
    const sog2Block = structural.slabOnGradeDesignBlock(undersizedRackSpec);

    const sog1ItemId = documents.placeCalcBlock(ctx, sheet, sog1Block.template, { x: units.mm(25), y: units.mm(25) }, {
      title: "SOG-1 - WAREHOUSE FORKLIFT SLAB",
      options: sog1Block.options,
    });
    const sog2ItemId = documents.placeCalcBlock(ctx, sheet, sog2Block.template, { x: units.mm(445), y: units.mm(25) }, {
      title: "SOG-2 - HEAVY RACK POST TRIAL SLAB",
      options: sog2Block.options,
    });

    const layout = documents.inspectSheetLayout(ctx, sheet);
    const refCount = ctx.calcs().find((c) => c.id === "struct.slab_on_grade_design")?.references.count ?? 0;

    ctx.report("Industrial slab-on-grade design (ACI 360R-10)", {
      sheetNumber,
      referenceCases: refCount,
      initialForklift: { thicknessIn: trial.detail.thicknessIn, status: trial.status, flexuralDcr: trial.detail.flexuralDcr },
      sog1: {
        thicknessIn: sog1.detail.thicknessIn,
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
