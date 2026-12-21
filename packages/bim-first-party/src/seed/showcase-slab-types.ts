// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { SLAB_TAG_LINES, SLAB_TYPE_KEYS as K, slabLegendSchedule, slabQuantitySchedule } from "@permitzip/bim-pack-structural";

/**
 * S-524: slab types, the slab notes and key, the legend and the quantities.
 *
 * Two types (S1: 5 in., #4 at 12 in. each way, top; S2: 8 in., #5 at 12 in.
 * each way, top and bottom) and four slabs drawn on Level 1:
 *
 * - SL-A and SL-B are S1. SL-B sits 6 in. lower, so the two S1 slabs print
 *   different TOSC elevations from the one type.
 * - SL-C is S2. Its annotation style is the key: it shows "S2" and the
 *   legend carries the rest. The others show the direct note.
 * - SL-D has no type: it shows no reinforcement (none was entered), counts as
 *   NO TYPE in the quantities, and is left out of the legend.
 *
 * The legend (mark, thickness, reinforcement, notes) and the quantity schedule
 * (type, thickness, area, concrete, with a total) are separate tables over the
 * same type data. Changing a slab's annotation style never changes a quantity.
 * Synthetic, in its own group, shown only on S-524.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 330_000;
const Y0 = 470_000;
const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });
const rect = (x: number, y: number, w: number, d: number) => [at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)];

export const SLAB_TYPES_GROUP = "group-s524-slab-types";
export const SLAB_TYPES_SHEET = "sheet-s524";
export const SLAB_TYPES_PLAN_VIEW = "view-s524-plan";
export const SLAB_TYPES_SECTION_VIEW = "view-s524-section";
export const SLAB_TYPES_LEGEND_VIEW = "view-s524-legend";
export const SLAB_TYPES_QUANTITY_VIEW = "view-s524-quantities";
export const SLAB_TYPES_TAG_STYLE = "ts-s524-slab";
export const SLAB_TYPES_SLABS = { "SL-A": "s524-a", "SL-B": "s524-b", "SL-C": "s524-c", "SL-D": "s524-d" } as const;

const slabDef = (id: string, mark: string, x: number, typeId: string | null, offsetIn: number, extra: Record<string, unknown> = {}): readonly Command[] => {
  const outline = rect(x, 0, 20, 14);
  return [
    { type: "create_element", elementId: id, levelId: "L1", kind: "slab", placement: { kind: "area", outline }, ...(typeId ? { typeId } : { size: { thicknessMm: Math.round(6 * IN) } }), values: { mark, "material.id": "architecture.concrete_slab", ...extra } },
    { type: "set_element_placement", elementId: id, placement: { kind: "area", levelId: "L1", outline, offsetMm: Math.round(offsetIn * IN), vertical: "top" } },
  ] as never;
};

const typeDef = (typeId: string, mark: string, thicknessIn: number, bar: string, layer: string, notes: string): Command =>
  ({ type: "create_element_type", typeId, name: `Slab ${mark}`, forKinds: ["slab"], size: { thicknessMm: Math.round(thicknessIn * IN) }, values: { [K.mark]: mark, [K.rebarSize]: bar, [K.rebarSpacingMm]: 12 * IN, [K.rebarDirection]: "EW", [K.rebarLayer]: layer, [K.notes]: notes } }) as never;

/** The types, the four slabs and the sheet. */
export function showcaseSlabTypes(): readonly Command[] {
  const ids = Object.values(SLAB_TYPES_SLABS);
  const show = { [SLAB_TYPES_GROUP]: "show" as const };
  const scope = { groupId: SLAB_TYPES_GROUP };
  return [
    typeDef("type-s524-s1", "S1", 5, "#4", "top", "TYPICAL SLAB"),
    typeDef("type-s524-s2", "S2", 8, "#5", "both", "ON PREPARED SUBGRADE"),
    ...slabDef(SLAB_TYPES_SLABS["SL-A"], "SL-A", 0, "type-s524-s1", 0),
    ...slabDef(SLAB_TYPES_SLABS["SL-B"], "SL-B", 24, "type-s524-s1", -6),
    ...slabDef(SLAB_TYPES_SLABS["SL-C"], "SL-C", 48, "type-s524-s2", 0, { [K.annotation]: "mark" }),
    ...slabDef(SLAB_TYPES_SLABS["SL-D"], "SL-D", 72, null, 0),
    { type: "create_group", groupId: SLAB_TYPES_GROUP, name: "S-524 Slab types", description: "Slabs of two types and one untyped slab, shown only on S-524.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: SLAB_TYPES_GROUP },
    { type: "create_view", viewId: SLAB_TYPES_PLAN_VIEW, name: "Slab types plan", viewType: "floor_plan", crop: { min: at(-4, -8), max: at(96, 22) }, props: { level: "Level 1", scale: 96, discipline: "structure", detailLevel: "fine", groupDisplay: show } },
    {
      type: "create_view",
      viewId: SLAB_TYPES_SECTION_VIEW,
      name: "Section through the slabs",
      viewType: "section",
      crop: { min: { x: 0, y: -4 * FT }, max: { x: 100 * FT, y: 4 * FT } },
      props: { scale: 96, discipline: "structure", groupDisplay: show, section: { start: at(-4, 7), end: at(96, 7), depthMm: 10 * FT, direction: 1, referencingViewId: SLAB_TYPES_PLAN_VIEW, showInDisciplines: ["structure"] } },
    },
    { type: "create_tag_style", styleId: SLAB_TYPES_TAG_STYLE, name: "S-524 slab note or key", lines: [...SLAB_TAG_LINES], box: "none" },
    ...Object.entries(SLAB_TYPES_SLABS).map(([, id], i) => ({ type: "add_drawing_item", itemId: `tag-s524-${i}`, ownerId: SLAB_TYPES_PLAN_VIEW, shape: "tag", points: [at(i * 24 + 10, 7)], tag: { elementId: id, template: "auto", leader: false, styleId: SLAB_TYPES_TAG_STYLE } }) as never as Command),
    { type: "create_view", viewId: SLAB_TYPES_LEGEND_VIEW, name: "Slab type legend", viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...slabLegendSchedule(scope), name: "SLAB TYPE LEGEND" } } },
    { type: "create_view", viewId: SLAB_TYPES_QUANTITY_VIEW, name: "Slab quantities by type", viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...slabQuantitySchedule(scope), name: "SLAB CONCRETE BY TYPE" } } },
    { type: "create_sheet", sheetId: SLAB_TYPES_SHEET, number: "S-524", name: "SLAB TYPES, LEGEND AND QUANTITIES", discipline: "structure", group: "Structural", sortOrder: 368 },
    { type: "place_viewport", viewportId: "vp-s524-plan", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_PLAN_VIEW, center: { x: 260, y: 300 } },
    { type: "place_viewport", viewportId: "vp-s524-section", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_SECTION_VIEW, center: { x: 260, y: 130 } },
    { type: "place_viewport", viewportId: "vp-s524-legend", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_LEGEND_VIEW, center: { x: 580, y: 330 } },
    { type: "place_viewport", viewportId: "vp-s524-quantities", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_QUANTITY_VIEW, center: { x: 580, y: 200 } },
    {
      type: "create_text_note",
      itemId: "note-s524-basis",
      ownerId: SLAB_TYPES_SHEET,
      at: { x: 450, y: 440 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "SLAB TYPES", bold: true }] },
        { runs: [{ text: "1. THICKNESS AND REINFORCEMENT BELONG TO THE TYPE; THE TOSC ELEVATION BELONGS TO EACH SLAB. SL-A AND SL-B ARE BOTH S1 AND PRINT DIFFERENT ELEVATIONS." }] },
        { runs: [{ text: "2. REINFORCEMENT IS WHAT THE ENGINEER ENTERED. NOTHING IS INFERRED FROM THICKNESS: SL-D HAS NO TYPE AND SHOWS NONE." }] },
        { runs: [{ text: "3. EACH SLAB SHOWS EITHER THE DIRECT NOTE OR THE TYPE KEY (SL-C), NEVER BOTH. THE QUANTITY SCHEDULE IS UNAFFECTED BY THE CHOICE." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION SLABS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ] as never;
}
