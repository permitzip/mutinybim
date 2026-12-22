// SPDX-License-Identifier: Apache-2.0
import { PAD_ASSEMBLY_SHEET_ID, designPadAssembly, padApplyPlan, padFootingAssemblyInputSchema, padInputFromModel, type PadFootingAssemblyInput } from "@permitzip/bim-pack-structural";
import { commandSchema, unitSystemOf, type Command, type ModelState } from "@permitzip/bim-kernel";

/**
 * S-528: a pad footing, base plate and four anchor rods designed by
 * `struct.pad_footing_assembly` and applied to the model, with the calc sheet.
 *
 * A W10X33 gravity column stands on a 5 ft square, 18 in. pad. Auto Design
 * (ACI 318-19, AISC 360-22, Design Guide 1; Tekla Structural Designer 2026 US
 * method) sizes the pad, bars, plate, weld and rods for the reactions below
 * and writes them back the way the editor's Design pad footing dialog does:
 * the footing resized in place (same id, supports kept), a base plate
 * assembly created on it, and the full calc record stored in the model. The
 * sheet's calc block reads that record and rechecks the model as it stands.
 *
 * Reactions, soil and materials are synthetic demonstration values, not from
 * a project. Shown only on S-528.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 660_000;
const Y0 = 420_000;

export const PAD_DESIGN_SHEET = "sheet-s528";
export const PAD_DESIGN_GROUP = "group-s528-pad-design";
export const PAD_DESIGN_PLAN_VIEW = "view-s528-plan";
export const PAD_DESIGN_COLUMN = "s528-col";
export const PAD_DESIGN_FOOTING = "s528-ftg";

/** The engineer's inputs for the demonstration (synthetic). */
export const PAD_DESIGN_INPUT: PadFootingAssemblyInput = {
  units: "imperial",
  mode: "auto",
  design_id: "F528-PAD",
  revision: "A",
  project: "Showcase (synthetic)",
  reactions: [
    { id: "S1", label: "Service D + L", level: "service", compression: 120, uplift: 0, vx: 0, vy: 0, mx: 0, my: 0, torsion: 0 },
    { id: "U1", label: "Strength 1.2D + 1.6L", level: "strength", compression: 168, uplift: 0, vx: 4, vy: 0, mx: 0, my: 0, torsion: 0 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none" },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  column: { section: "W10X33", d: 9.73, bf: 7.96, tf: 0.435, tw: 0.29 },
  plate: { grout_thickness: 1.5 },
  anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125, shear_transfer: "friction" },
};

/** The column and its undersized starting pad. */
export function showcasePadFootingMembers(): readonly Command[] {
  const at = { x: X0, y: Y0 };
  return [
    { type: "create_element", elementId: PAD_DESIGN_COLUMN, levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: at, rotationDeg: 90 }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C528", "struct.section": "W10X33" } },
    { type: "create_element", elementId: PAD_DESIGN_FOOTING, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: at }, baseOffsetMm: -Number(((1.5 + 0.875) * IN).toFixed(6)), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F528", "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": 18 * IN } },
    { type: "set_element_supports", elementId: PAD_DESIGN_FOOTING, supports: [PAD_DESIGN_COLUMN] },
  ];
}

/** Auto Design on the model and the commands that apply it, as the editor's dialog sends them. */
export function showcasePadFootingDesign(model: ModelState): readonly Command[] {
  const find = (id: string) => model.elements[id];
  const fromModel = padInputFromModel(find, { column: PAD_DESIGN_COLUMN, footing: PAD_DESIGN_FOOTING, base: PAD_DESIGN_INPUT, mode: "auto" });
  const detail = designPadAssembly(padFootingAssemblyInputSchema.parse(fromModel.input));
  const ids = new Map<string, number>();
  const plan = padApplyPlan(find, detail, {
    unitSystem: unitSystemOf(model),
    column: PAD_DESIGN_COLUMN,
    footing: PAD_DESIGN_FOOTING,
    savedAt: "2026-12-21T00:00:00.000Z",
    newId: (prefix) => {
      const n = (ids.get(prefix) ?? 0) + 1;
      ids.set(prefix, n);
      return `s528-${prefix}-${n}`;
    },
  });
  return plan.commands.map((c) => commandSchema.parse(c));
}

/** The plan and sheet S-528 with the calc block. Run after `showcasePadFootingDesign`. */
export function showcasePadFootingSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(model.elements).filter((el) => el.id.startsWith("s528-") && el.kind !== "element_type" && !el.id.endsWith("--pad-calc")).map((el) => el.id);
  const show = { [PAD_DESIGN_GROUP]: "show" as const };
  const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });
  return [
    { type: "create_group", groupId: PAD_DESIGN_GROUP, name: "S-528 Pad footing design", description: "A pad footing, base plate and anchor rods designed and applied by struct.pad_footing_assembly, shown only on S-528.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: PAD_DESIGN_GROUP },
    { type: "create_view", viewId: PAD_DESIGN_PLAN_VIEW, name: "Pad footing F528 plan", viewType: "floor_plan", crop: { min: at(-6, -6), max: at(6, 6) }, props: { level: "Level 1", scale: 24, discipline: "structure", groupDisplay: show } },
    { type: "create_sheet", sheetId: PAD_DESIGN_SHEET, number: "S-528", name: "PAD FOOTING AND BASE PLATE", discipline: "structure", group: "Structural", sortOrder: 372 },
    { type: "place_viewport", viewportId: "vp-s528-plan", sheetId: PAD_DESIGN_SHEET, viewId: PAD_DESIGN_PLAN_VIEW, center: { x: 180, y: 300 } },
    {
      type: "add_field_block",
      itemId: "calc-s528-pad",
      sheetId: PAD_DESIGN_SHEET,
      at: { x: 360, y: 24 },
      textSize: 1.6,
      // No input option: the block reads the footing's stored calc record (struct.pad_calc_record) and rechecks the model as it is.
      block: { template: "Pad Footing Assembly (ACI 318-19 / AISC 360-22)", subjectId: PAD_DESIGN_FOOTING, title: "PAD FOOTING F528 — FOOTING, BASE PLATE AND ANCHOR RODS", calc: { template: PAD_ASSEMBLY_SHEET_ID, options: {} } },
    },
    {
      type: "create_text_note",
      itemId: "note-s528-basis",
      ownerId: PAD_DESIGN_SHEET,
      at: { x: 40, y: 470 },
      width: 280,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "PAD FOOTING DESIGN BASIS", bold: true }] },
        { runs: [{ text: "1. GRAVITY COLUMN ON AN ISOLATED PAD, BASE PLATE AND FOUR ANCHOR RODS: ACI 318-19, AISC 360-22, AISC DESIGN GUIDE 1 (3RD ED.); TEKLA STRUCTURAL DESIGNER 2026 (US) PAD BASE METHOD." }] },
        { runs: [{ text: "2. DESIGNED WITH STRUCTURAL > DESIGN PAD FOOTING... (OR structural.applyPadFootingAssembly). THE FOOTING WAS RESIZED IN PLACE; ITS ID AND SUPPORTS ARE KEPT. THE FULL INPUT AND RESULT ARE STORED IN THE MODEL." }] },
        { runs: [{ text: "3. MOMENT BASES, TORSION, UPLIFT BEYOND THE RODS AND SHEAR LUGS ARE NOT COVERED AND ARE REPORTED UNSUPPORTED." }] },
        { runs: [{ text: "4. SYNTHETIC REACTIONS, SOIL AND MATERIALS. NOT FOR CONSTRUCTION. THE ENGINEER OF RECORD REVIEWS AND SEALS ISSUED CALCULATIONS." }] },
      ],
    },
  ];
}
