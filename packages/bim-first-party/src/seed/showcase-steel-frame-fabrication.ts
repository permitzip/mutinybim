// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * S-546: the steel an experimental frame fabrication job starts from.
 *
 * Two bays of columns, girders, beams and fillers, live from the model, with the section, grade and length a job reads
 * from them, on its own grid lines. The plates, bolts, rods, welds and marks are not in the model, so none is drawn: a script states the
 * designs, and the export writes files marked NOT FOR FABRICATION (`structural.exportSteelFrameFabrication`).
 *
 * Synthetic, far outside the campus, in its own group shown only on S-546.
 */
const FT = 304.8, X0 = 880_000, Y0 = 700_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const STEEL_FRAME_GROUP = "group-s546-steel-frame";
export const STEEL_FRAME_SHEET = "sheet-s546";
const COLUMNS = [0, 1, 2].flatMap((x) => [0, 1].map((y) => ({ id: `s546-c${x}${y}`, x: 16 * x, y: 20 * y, mark: `SF-C${x}${y}` })));
const GIRDERS = [0, 1, 2].map((x) => ({ id: `s546-g${x}`, section: "W18X35", from: [16 * x, 0], to: [16 * x, 20], mark: `SF-G${x}`, supports: {} }));
const BEAMS = [0, 1].flatMap((x) => [0, 1].map((y) => ({ id: `s546-b${x}${y}`, section: "W12X26", from: [16 * x, 20 * y], to: [16 * x + 16, 20 * y], mark: `SF-B${x}${y}`, supports: {} })));
/** A filler names the girders that carry it. Nothing else in the model says it rests on them. */
const FILLERS = [0, 1].map((x) => ({ id: `s546-f${x}`, section: "W12X26", from: [16 * x, 10], to: [16 * x + 16, 10], mark: `SF-F${x}`, supports: { "struct.start_support": `s546-g${x}`, "struct.end_support": `s546-g${x + 1}` } }));
const LINES = [...GIRDERS, ...BEAMS, ...FILLERS];
export const STEEL_FRAME_BEAM_IDS: readonly string[] = LINES.map((b) => b.id);
/** The lines the erection drawings and the anchor rod plan are set out from. */
const GRIDS = [
  ...[0, 1, 2].map((i) => ({ id: `s546-grid-${i + 1}`, label: `F${i + 1}`, from: [16 * i, -5], to: [16 * i, 25] })),
  ...["FA", "FB"].map((label, i) => ({ id: `s546-grid-${label.toLowerCase()}`, label, from: [-5, 20 * i], to: [37, 20 * i] })),
];
export const STEEL_FRAME_GRID_IDS: readonly string[] = GRIDS.map((g) => g.id);
export const STEEL_FRAME_IDS: readonly string[] = [...COLUMNS.map((c) => c.id), ...STEEL_FRAME_BEAM_IDS];

export const STEEL_FRAME_SCHEDULE: ScheduleDefinitionV2 = {
  name: "STEEL READ FROM THE MODEL",
  source: { kind: "classes", classes: ["struct.column_steel", "struct.beam_steel"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "section", kind: "field", path: "section", heading: "SECTION" },
    { id: "struct.grade", kind: "field", path: "struct.grade", heading: "GRADE" },
    { id: "qto.length", kind: "field", path: "qto.length", heading: "MODEL LENGTH" },
  ],
  filters: [{ path: "group_id", op: "equals", value: STEEL_FRAME_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [], grandTotals: false, itemize: true, presentation: { kind: "list" }, display: { textSizeMm: 3, emptyText: "NONE" },
};

/** Five grid lines, six columns at 16 ft by 20 ft, girders to their flanges, beams to their webs and fillers to the girders. */
export function showcaseSteelFrameMembers(): readonly Command[] {
  return [
    ...GRIDS.map((g): Command => ({ type: "create_element", elementId: g.id, levelId: "L1", kind: "grid", label: g.label, placement: { kind: "line", start: at(g.from[0] ?? 0, g.from[1] ?? 0), end: at(g.to[0] ?? 0, g.to[1] ?? 0) } })),
    ...COLUMNS.map((c): Command => ({
      type: "create_element", elementId: c.id, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(c.x, c.y), rotationDeg: 0 },
      size: { heightMm: 13 * FT }, values: { "struct.section": "W10X33", "struct.grade": "A992", mark: c.mark },
    })),
    ...LINES.map((b): Command => ({
      type: "create_element", elementId: b.id, levelId: "L1", kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: at(b.from[0] ?? 0, b.from[1] ?? 0), end: at(b.to[0] ?? 0, b.to[1] ?? 0) }, baseOffsetMm: 12 * FT,
      values: { "struct.section": b.section, "struct.grade": "A992", mark: b.mark, ...b.supports },
    })),
  ];
}

/** The live plan, elevation, schedule and note. Run after `showcaseSteelFrameMembers`. */
export function showcaseSteelFrameSheet(model: ModelState): readonly Command[] {
  const ids = [...STEEL_FRAME_IDS, ...STEEL_FRAME_GRID_IDS].filter((id) => model.elements[id] !== undefined), show = { [STEEL_FRAME_GROUP]: "show" as const }, plan = "view-s546-plan";
  const tag = (elementId: string, x: number, y: number, turned = false): Command => ({ type: "add_drawing_item", itemId: `tag-${elementId}`, ownerId: plan, shape: "tag", points: [at(x, y)], ...(turned ? { rotationDeg: 90 } : {}), tag: { elementId, template: "mark", leader: false, mask: true } });
  return [
    { type: "create_group", groupId: STEEL_FRAME_GROUP, name: "S-546 Steel frame", description: "A two-bay frame for the steel frame fabrication export, shown only on S-546.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: STEEL_FRAME_GROUP },
    { type: "create_view", viewId: plan, name: "Steel frame plan", viewType: "floor_plan", crop: { min: at(-7, -7), max: at(39, 27) }, props: { level: "Level 1", scale: 32, discipline: "structure", detailLevel: "fine", groupDisplay: show } },
    ...COLUMNS.map((c) => tag(c.id, c.x + (c.x > 16 ? 2 : -2), c.y + (c.y ? 1.8 : -1.8))),
    ...GIRDERS.map((g, x) => tag(g.id, 16 * x + 2, 5)),
    ...[...BEAMS, ...FILLERS].map((b) => tag(b.id, (b.from[0] ?? 0) + 8, (b.from[1] ?? 0) + 1.3)),
    {
      type: "create_view", viewId: "view-s546-elevation", name: "Girder SF-G1 between its columns", viewType: "section", crop: { min: { x: 0, y: -1 * FT }, max: { x: 26 * FT, y: 15 * FT } },
      props: { scale: 32, discipline: "structure", detailLevel: "fine", groupDisplay: show, section: { start: at(13, 23), end: at(13, -3), depthMm: 5 * FT, direction: 1, referencingViewId: plan, showInDisciplines: ["structure"] } },
    },
    { type: "create_view", viewId: "view-s546-schedule", name: "Steel Frame Members", viewType: "schedule", props: { discipline: "structure", scheduleV2: STEEL_FRAME_SCHEDULE } },
    { type: "create_sheet", sheetId: STEEL_FRAME_SHEET, number: "S-546", name: "STEEL FRAME EXPORT STEEL", discipline: "structure", group: "Structural", sortOrder: 368.95 },
    { type: "place_viewport", viewportId: "vp-s546-plan", sheetId: STEEL_FRAME_SHEET, viewId: plan, center: { x: 245, y: 400 } },
    { type: "place_viewport", viewportId: "vp-s546-elevation", sheetId: STEEL_FRAME_SHEET, viewId: "view-s546-elevation", center: { x: 245, y: 150 } },
    { type: "place_viewport", viewportId: "vp-s546-schedule", sheetId: STEEL_FRAME_SHEET, viewId: "view-s546-schedule", center: { x: 620, y: 250 } },
    {
      type: "create_text_note", itemId: "note-s546-basis", ownerId: STEEL_FRAME_SHEET, at: { x: 495, y: 520 }, width: 250, textSize: 3,
      paragraphs: [
        { runs: [{ text: "STEEL FRAME FABRICATION EXPORT (EXPERIMENTAL)", bold: true }] },
        { runs: [{ text: "1. STRUCTURAL.CHECKSTEELFRAMEFABRICATION FINDS THE 18 BEAM ENDS AND 6 COLUMN FEET OF THIS FRAME AND SAYS WHAT EACH STILL NEEDS. THE FILLERS NAME THE GIRDERS THAT CARRY THEM." }] },
        { runs: [{ text: "2. A SCRIPT STATES THE CONNECTION AND BASE PLATE DESIGNS AND WHERE EACH GOES. PLATES, BOLTS, RODS AND WELDS ARE NOT IN THE MODEL, SO THIS SHEET DRAWS NONE." }] },
        { runs: [{ text: "3. STRUCTURAL.EXPORTSTEELFRAMEFABRICATION WRITES A SEPARATE ZIP: PIECE, ASSEMBLY, ERECTION, FIELD CONNECTION AND ANCHOR ROD DRAWINGS, NC1 AND DXF FILES, A 3D MODEL, LISTS AND REGISTERS, EACH MARKED NOT FOR FABRICATION. PLANS GIVE THE TOP OF STEEL OF BEAMS, COLUMNS AND BASE PLATES, AND A LARGE ONE GOES ON TO MORE SHEETS. THE MODEL CAN KEEP EACH ISSUE, SO A LATER ONE KEEPS THE MARKS AND SAYS WHAT CHANGED. NO CONNECTION STRENGTH IS CHECKED." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
