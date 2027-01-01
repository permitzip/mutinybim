// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { STEEL_SHEAR_TAB_SHEET_ID, steelShearTabSheetOptions } from "@permitzip/bim-pack-structural";

/**
 * S-706: the single-plate shear connection check as a live block, on a thin
 * two-bolt tab where eccentricity takes bolt bearing below the demand.
 * The inputs are synthetic and describe no building drawn in this model.
 */

export const SHEAR_TAB_SHOWCASE_SHEET = "sheet-s706-shear-tab";
export const SHEAR_TAB_SHOWCASE_BLOCK = "calc-s706-shear-tab";
export const SHEAR_TAB_SHOWCASE_NOTE = "note-s706-shear-tab";

const s = (value: number) => ({ value, source: "Synthetic value for the Showcase" });

export const SHEAR_TAB_SHOWCASE_INPUTS = {
  mark: "Synthetic 2-bolt tab",
  basis: "lrfd",
  shear_kip: 25,
  bolt_count: 2,
  bolt_diameter_in: 0.75,
  bolt_fnv_ksi: s(84),
  bolt_spacing_in: 3,
  edge_vertical_in: 1.5,
  edge_horizontal_in: 1.5,
  eccentricity_in: 3,
  plate_thickness_in: 0.25,
  plate_length_in: 6,
  plate_fy_ksi: s(36),
  plate_fu_ksi: s(58),
} as const;

export function showcaseShearTabSheet(): readonly Command[] {
  return [
    { type: "create_sheet", sheetId: SHEAR_TAB_SHOWCASE_SHEET, number: "S-706", name: "SHEAR TAB BOLT BEARING", discipline: "structure", group: "Structural", sortOrder: 379.95, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: SHEAR_TAB_SHOWCASE_NOTE, ownerId: SHEAR_TAB_SHOWCASE_SHEET, at: { x: 19, y: 20 }, width: 112, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: ECCENTRICITY IN A SHEAR TAB", bold: true }] },
        { runs: [{ text: "The two bolts sit off the weld line, so they also resist a twist. The bolt group coefficient C is about 1.39, not 2." }] },
        { runs: [{ text: "C multiplies bolt shear and the weakest bolt's bearing or tearout on the plate. Bearing governs here and the tab fails 25 kip." }] },
        { runs: [{ text: "SYNTHETIC CASE: every size, strength and force is typed on the block. They describe no building drawn in this model.", bold: true }] },
        { runs: [{ text: "Not checked here: the support weld and beam web (not given), plate flexure, coped beams and the supporting member." }] },
        { runs: [{ text: "Run it: structural.steelShearTabCheck gives the same answer, and structural.steelShearTabBlock with documents.placeCalcBlock puts this block on a sheet." }] },
      ],
    },
    {
      type: "add_field_block", itemId: SHEAR_TAB_SHOWCASE_BLOCK, sheetId: SHEAR_TAB_SHOWCASE_SHEET, at: { x: 138, y: 20 }, textSize: 1.6,
      block: { template: "Steel single-plate shear connection (AISC 360-22)", title: "SHEAR TAB CHECK (SYNTHETIC CASE)", calc: { template: STEEL_SHEAR_TAB_SHEET_ID, options: steelShearTabSheetOptions(SHEAR_TAB_SHOWCASE_INPUTS) } },
    },
  ];
}
