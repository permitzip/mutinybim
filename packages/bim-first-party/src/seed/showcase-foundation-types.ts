// SPDX-License-Identifier: Apache-2.0
import type { Command, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import {
  CONCRETE_QUANTITY_SUMMARY,
  CONTINUOUS_FOOTING_SCHEDULE,
  FND_HEIGHT_KEY,
  FND_KEYS as K,
  FND_THICKNESS_KEY,
  FOUNDATION_PEDESTAL_TYPE_SCHEDULE,
  FOUNDATION_TYPE_CLASS,
  PAD_FOOTING_SCHEDULE,
  PIER_SCHEDULE,
} from "@permitzip/bim-pack-structural";

/**
 * S-526: foundation construction types. One schedule row per TYPE, however many footings, pedestals or piers
 * name it; the plan marks are the type marks; the Concrete Quantity Summary sums every placed instance.
 *
 * - F5.0 (three footings) and F5.0A (one): the same 5 ft square plan, a different thickness and bottom bars,
 *   so two types and two rows. Renaming a type renames every tag that reads it.
 * - CF3.0-1.5 is a 20 ft strip footing. Its run length comes from the model and has no schedule column.
 * - PD1 is a square pedestal and P1 a round pier (two of them).
 * - Reinforcement is exactly what the engineer typed. The pier notes are the engineer's too; these are synthetic.
 * Synthetic, in its own group, shown only on S-526.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 330_000;
const Y0 = 520_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const FOUNDATION_TYPES_GROUP = "group-s526-foundation-types";
export const FOUNDATION_TYPES_SHEET = "sheet-s526";
export const FOUNDATION_TYPES_PLAN_VIEW = "view-s526-plan";
export const FOUNDATION_TYPES_TAG_STYLE = "ts-s526-foundation-mark";
export const FOUNDATION_TYPES_ELEMENTS = { pads: ["s526-f1", "s526-f2", "s526-f3"], alternate: "s526-f4", strip: "s526-cf1", piers: ["s526-p1", "s526-p2"], pedestal: "s526-pd1" } as const;
export const FOUNDATION_TYPE_IDS = { f5: "type-s526-f5", f5a: "type-s526-f5a", cf: "type-s526-cf", p1: "type-s526-p1", pd1: "type-s526-pd1" } as const;

const type = (typeId: string, family: string, mark: string, values: Record<string, string | number>): Command =>
  ({ type: "create_element_type", typeId, name: mark, classId: FOUNDATION_TYPE_CLASS, forKinds: ["component"], values: { [K.family]: family, [K.mark]: mark, [K.source]: "manual", ...values } }) as Command;

const footing = (id: string, x: number, y: number, w: number, d: number, typeId: string, classId: string): Command =>
  ({ type: "create_element", elementId: id, levelId: "L1", kind: "component", category: "footing", classId, placement: { kind: "point", position: at(x, y) }, size: { widthMm: w, depthMm: d }, typeId, values: {} }) as Command;

const pedestalAt = (id: string, x: number, y: number, widthMm: number, typeId: string, round: boolean): Command =>
  ({ type: "create_element", elementId: id, levelId: "L1", kind: "component", category: "pedestal", classId: "struct.pedestal", placement: { kind: "point", position: at(x, y) }, size: { widthMm, depthMm: widthMm }, typeId, values: round ? { "struct.pedestal_shape": "round" } : {} }) as Command;

/** The pier schedule's general notes: synthetic demonstration text, not a project's geotechnical or casing notes. */
export const FOUNDATION_TYPES_PIER_NOTES: readonly string[] = ["1. DEMONSTRATION NOTE: THE ENGINEER WRITES THESE.", "2. NOTES ARE KEPT AS TYPED, LINE FOR LINE."];

const view = (viewId: string, name: string, def: ScheduleDefinitionV2): Command => ({ type: "create_view", viewId, name, viewType: "schedule", props: { discipline: "structure", scheduleV2: def } }) as Command;

export function showcaseFoundationTypes(): readonly Command[] {
  const ids = [...FOUNDATION_TYPES_ELEMENTS.pads, FOUNDATION_TYPES_ELEMENTS.alternate, FOUNDATION_TYPES_ELEMENTS.strip, ...FOUNDATION_TYPES_ELEMENTS.piers, FOUNDATION_TYPES_ELEMENTS.pedestal];
  const show = { [FOUNDATION_TYPES_GROUP]: "show" as const };
  const pier: ScheduleDefinitionV2 = { ...PIER_SCHEDULE, footerNotes: [...FOUNDATION_TYPES_PIER_NOTES] };
  return [
    type(FOUNDATION_TYPE_IDS.f5, "pad", "F5.0", { [K.widthMm]: 5 * FT, [K.depthMm]: 5 * FT, [FND_THICKNESS_KEY]: 18 * IN, [K.topReinf]: '#6 @ 12" OC EW', [K.bottomReinf]: '#6 @ 12" OC EW' }),
    type(FOUNDATION_TYPE_IDS.f5a, "pad", "F5.0A", { [K.widthMm]: 5 * FT, [K.depthMm]: 5 * FT, [FND_THICKNESS_KEY]: 24 * IN, [K.topReinf]: '#6 @ 12" OC EW', [K.bottomReinf]: '#7 @ 12" OC EW' }),
    type(FOUNDATION_TYPE_IDS.cf, "continuous", "CF3.0-1.5", { [K.widthMm]: 3 * FT, [FND_THICKNESS_KEY]: 1.5 * FT, [K.topReinf]: '#6 @ 12" T&B EW', [K.bottomReinf]: '#6 @ 12" T&B EW' }),
    type(FOUNDATION_TYPE_IDS.pd1, "pedestal", "PD1", { [K.widthMm]: 24 * IN, [K.depthMm]: 24 * IN, [FND_HEIGHT_KEY]: 30 * IN, [K.vertReinf]: "(4) #6", [K.ties]: '#3 AT 12" OC' }),
    type(FOUNDATION_TYPE_IDS.p1, "pier", "P1", { [K.widthMm]: 24 * IN, [K.penetrationMm]: 3 * FT, [K.vertReinf]: "(6) #6", [K.ties]: '#3 AT 12" OC', [FND_HEIGHT_KEY]: 36 * IN, "struct.pedestal_shape": "round" }),
    ...FOUNDATION_TYPES_ELEMENTS.pads.map((id, i) => footing(id, i * 10, 0, 5 * FT, 5 * FT, FOUNDATION_TYPE_IDS.f5, "struct.footing_pad")),
    footing(FOUNDATION_TYPES_ELEMENTS.alternate, 30, 0, 5 * FT, 5 * FT, FOUNDATION_TYPE_IDS.f5a, "struct.footing_pad"),
    footing(FOUNDATION_TYPES_ELEMENTS.strip, 10, 14, 20 * FT, 3 * FT, FOUNDATION_TYPE_IDS.cf, "struct.footing"),
    pedestalAt(FOUNDATION_TYPES_ELEMENTS.pedestal, 30, 14, 24 * IN, FOUNDATION_TYPE_IDS.pd1, false),
    ...FOUNDATION_TYPES_ELEMENTS.piers.map((id, i) => pedestalAt(id, 40 + i * 8, 14, 24 * IN, FOUNDATION_TYPE_IDS.p1, true)),
    { type: "create_group", groupId: FOUNDATION_TYPES_GROUP, name: "S-526 Foundation types", description: "Footings, a pedestal and piers of five types, shown only on S-526.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: FOUNDATION_TYPES_GROUP },
    { type: "create_view", viewId: FOUNDATION_TYPES_PLAN_VIEW, name: "Foundation types plan", viewType: "floor_plan", crop: { min: at(-6, -8), max: at(60, 24) }, props: { level: "Level 1", scale: 48, discipline: "structure", detailLevel: "fine", groupDisplay: show } },
    { type: "create_tag_style", styleId: FOUNDATION_TYPES_TAG_STYLE, name: "S-526 foundation type mark", lines: ["{fnd.tag_mark}"], box: "none" },
    ...ids.map(
      (id, i): Command => ({ type: "add_drawing_item", itemId: `tag-s526-${i}`, ownerId: FOUNDATION_TYPES_PLAN_VIEW, shape: "tag", points: [at(i < 4 ? i * 10 + 2.5 : 4 + (i - 4) * 9, i < 4 ? -4 : 19)], tag: { elementId: id, template: "auto", leader: false, styleId: FOUNDATION_TYPES_TAG_STYLE } }) as Command,
    ),
    view("view-s526-pad", "Pad footing schedule", PAD_FOOTING_SCHEDULE),
    view("view-s526-cf", "Continuous footing schedule", CONTINUOUS_FOOTING_SCHEDULE),
    view("view-s526-pd", "Pedestal schedule", FOUNDATION_PEDESTAL_TYPE_SCHEDULE),
    view("view-s526-pier", "Pier schedule", pier),
    // The summary covers the whole model; on this sheet it is limited to the demonstration elements so the totals can be checked by hand.
    view("view-s526-qty", "Concrete quantity summary", { ...CONCRETE_QUANTITY_SUMMARY, filters: [...CONCRETE_QUANTITY_SUMMARY.filters, { path: "group_id", op: "equals", value: FOUNDATION_TYPES_GROUP }] }),
    { type: "create_sheet", sheetId: FOUNDATION_TYPES_SHEET, number: "S-526", name: "FOUNDATION TYPES AND SCHEDULES", discipline: "structure", group: "Structural", sortOrder: 369 },
    { type: "place_viewport", viewportId: "vp-s526-plan", sheetId: FOUNDATION_TYPES_SHEET, viewId: FOUNDATION_TYPES_PLAN_VIEW, center: { x: 404, y: 420 } },
    { type: "place_viewport", viewportId: "vp-s526-pad", sheetId: FOUNDATION_TYPES_SHEET, viewId: "view-s526-pad", center: { x: 130, y: 70 } },
    { type: "place_viewport", viewportId: "vp-s526-cf", sheetId: FOUNDATION_TYPES_SHEET, viewId: "view-s526-cf", center: { x: 130, y: 120 } },
    { type: "place_viewport", viewportId: "vp-s526-pd", sheetId: FOUNDATION_TYPES_SHEET, viewId: "view-s526-pd", center: { x: 400, y: 70 } },
    { type: "place_viewport", viewportId: "vp-s526-pier", sheetId: FOUNDATION_TYPES_SHEET, viewId: "view-s526-pier", center: { x: 400, y: 125 } },
    { type: "place_viewport", viewportId: "vp-s526-qty", sheetId: FOUNDATION_TYPES_SHEET, viewId: "view-s526-qty", center: { x: 640, y: 95 } },
  ];
}
