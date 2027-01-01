// SPDX-License-Identifier: Apache-2.0
/**
 * ANSI/AWC SDPWS-2021 Chapter 4 wood structural panel shear wall design
 * (`struct.wood_shear_wall`) via `structural.woodShearWallCheck` and
 * `structural.woodShearWallBlock`, plus live calculation blocks placed on a
 * new sheet.
 *
 * AWC SDPWS-2021 Table 4.3A nominal unit shear capacity (`nominal_unit_shear_plf`)
 * and apparent shear stiffness (`apparent_shear_stiffness_kips_in`), plus NDS
 * Table 12.3.3A specific gravity (`specific_gravity`), always go in explicitly
 * as `{ value, source }`. Omitting optional capacities or deflection parameters
 * returns `null` with explicit `"Not checked"` warnings, never silent zero.
 *
 * Run it: `npm run example -- wood-shear-wall`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-794", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("AWC SDPWS-2021 wood shear wall design on a new sheet");
    ctx.note({
      publicNote:
        "Run ANSI/AWC SDPWS-2021 Ch. 4 wood structural panel shear wall checks via structural.woodShearWallCheck (seismic ASD single-sided and multi-segment seismic LRFD with 2b/h aspect ratio reduction & C_d drift check) and place live calculation blocks on a new sheet.",
    });

    const seismicAsdInputs = {
      basis: "ASD" as const,
      load_type: "seismic" as const,
      panel_grade: "structural_i" as const,
      panel_thickness_in: 0.46875,
      nail_size: "8d_common" as const,
      edge_nail_spacing_in: 4,
      field_nail_spacing_in: 12,
      stud_spacing_in: 16,
      blocked: true,
      sheathing_sides: 1 as const,
      specific_gravity: { value: 0.5, source: "NDS Table 12.3.3A, Douglas Fir-Larch (example G = 0.50)" },
      nominal_unit_shear_plf: { value: 1205, source: "AWC SDPWS-2021 Table 4.3A, 15/32 in Structural I, 8d common @ 4 in o.c. (example)" },
      apparent_shear_stiffness_kips_in: { value: 22, source: "AWC SDPWS-2021 Table 4.3A, 15/32 in Structural I, 8d common @ 4 in o.c. (example)" },
      v_demand_kip: 2.8,
      sds: { value: 1, source: "Illustrative site spectrum" },
      cd: { value: 6.5, source: "Illustrative wood system" },
      drift_shear_kip: { value: 4, source: "Illustrative strength-level seismic shear" },
      hold_down_capacity_kip: { value: 4.5, source: "Project hold-down allowable tension capacity (example)" },
      anchor_bolt_capacity_kip: { value: 1.2, source: "NDS sill anchor bolt ASD shear capacity (example)" },
      chord_area_in2: 16.5,
      chord_e_psi: 1_600_000,
      delta_a_in: 0.08,
      allowable_drift_ratio: { value: 0.02, source: "ASCE 7-22 Table 12.12-1 (0.020 h_sx)" },
      segments: [
        { id: "SW-1", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 },
      ],
    };

    const seismicAsd = structural.woodShearWallCheck(ctx, seismicAsdInputs);
    const referenceCount = ctx.calcs().find((c) => c.id === "struct.wood_shear_wall")?.references.count ?? 0;

    ctx.report("Wood shear wall — Seismic ASD (15/32 in Structural I, 8d@4 in DF-L)", {
      passes: seismicAsd.passes,
      base_design_capacity_plf: seismicAsd.detail.baseDesignCapacityPlf,
      max_shear_utilization: seismicAsd.detail.maxShearUtilization,
      max_hold_down_tension_kip: seismicAsd.detail.maxHoldDownTensionKip,
      max_hold_down_utilization: seismicAsd.detail.maxHoldDownUtilization,
      max_design_deflection_in: seismicAsd.detail.maxDesignDeflectionIn,
      max_drift_utilization: seismicAsd.detail.maxDriftUtilization,
      reference_cases: referenceCount,
    });

    // Multi-segment Seismic LRFD wall line with slender segment (h/b = 3.0 -> 2b/h) and SPF (G = 0.42).
    const multiSegInputs = {
      basis: "LRFD" as const,
      load_type: "seismic" as const,
      panel_grade: "sheathing" as const,
      panel_thickness_in: 0.46875,
      nail_size: "8d_common" as const,
      edge_nail_spacing_in: 3,
      field_nail_spacing_in: 12,
      stud_spacing_in: 16,
      blocked: true,
      sheathing_sides: 1 as const,
      specific_gravity: { value: 0.42, source: "NDS Table 12.3.3A, Spruce-Pine-Fir (example G = 0.42)" },
      nominal_unit_shear_plf: { value: 1370, source: "AWC SDPWS-2021 Table 4.3A, 15/32 in Sheathing, 8d common @ 3 in o.c. (example)" },
      apparent_shear_stiffness_kips_in: { value: 28, source: "AWC SDPWS-2021 Table 4.3A, 15/32 in Sheathing, 8d common @ 3 in o.c. (example)" },
      v_demand_kip: 5.0,
      hold_down_capacity_kip: { value: 7, source: "Illustrative LRFD hold-down strength" },
      chord_area_in2: 16.5,
      chord_e_psi: 1_400_000,
      delta_a_in: 0.06,
      cd: { value: 6.5, source: "ASCE 7-22 Table 12.2-1, light-frame wood structural panel shear wall (C_d = 6.5)" },
      ie: { value: 1.0, source: "ASCE 7-22 Table 1.5-2, Risk Category II" },
      allowable_drift_ratio: { value: 0.025, source: "ASCE 7-22 Table 12.12-1 (0.025 h_sx)" },
      segments: [
        { id: "SW-1", length_ft: 4, height_ft: 12 },
        { id: "SW-2", length_ft: 8, height_ft: 12 },
      ],
    };

    const multiSeg = structural.woodShearWallCheck(ctx, multiSegInputs);
    ctx.report("Wood shear wall — Multi-segment Seismic LRFD (h/b = 3.0 & 1.5, SPF)", {
      passes: multiSeg.passes,
      cg_factor: multiSeg.detail.cgFactor,
      base_design_capacity_plf: multiSeg.detail.baseDesignCapacityPlf,
      max_shear_utilization: multiSeg.detail.maxShearUtilization,
      max_design_deflection_in: multiSeg.detail.maxDesignDeflectionIn,
      max_drift_utilization: multiSeg.detail.maxDriftUtilization,
      segments: multiSeg.detail.segments.map((s) => ({
        id: s.id,
        aspect_ratio: s.aspectRatio,
        aspect_factor: s.aspectFactor,
        shear_kip: s.shearKip,
        unit_shear_plf: s.unitShearPlf,
        design_deflection_in: s.designDeflectionIn,
      })),
    });

    const block1 = structural.woodShearWallBlock({ ...seismicAsdInputs, mark: "Grid A — Seismic ASD" });
    const block2 = structural.woodShearWallBlock({ ...multiSegInputs, mark: "Grid B — Multi-Seg LRFD" });
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "WOOD SHEAR WALL DESIGN (AWC SDPWS-2021)" });
    documents.placeCalcBlock(ctx, sheet, block1.template, { x: units.mm(25), y: units.mm(25) }, {
      title: block1.title,
      options: block1.options,
    });
    documents.placeCalcBlock(ctx, sheet, block2.template, { x: units.mm(440), y: units.mm(25) }, {
      title: block2.title,
      options: block2.options,
    });
  },
});
