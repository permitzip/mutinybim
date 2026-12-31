// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * S-546: the steel an experimental frame fabrication job starts from.
 *
 * Two bays of columns, girders, beams and fillers, live from the model, with the section, grade and length a job reads
 * from them, on its own grid lines. The plates, bolts, rods, welds and marks are not in the model, so none is drawn: a script states the
 * designs, and the export writes files marked NOT FOR FABRICATION (`structural.exportSteelFrameFabrication`).
 *
 * Beside it lie eight short pieces of the other shapes the export takes, each with its own outline: two channels, two angles, three tubes
 * and a wide flange no catalog has. They are joined to nothing.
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

type Corner = readonly [number, number];
/** In inches: along a curve about a center, from one angle to another. */
const arc = (x: number, y: number, r: number, from: number, to: number, steps = 12): Corner[] => Array.from({ length: steps + 1 }, (_, i) => { const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
const channel = (d: number, b: number, tw: number, tf: number, r: number): Corner[] => [[0, -d], [b, -d], [b, tf - d], ...arc(tw + r, tf - d + r, r, 270, 180), ...arc(tw + r, -tf - r, r, 180, 90), [b, -tf], [b, 0], [0, 0]];
const angle = (long: number, short: number, t: number): Corner[] => [[0, -long], [t, -long], ...arc(2 * t, -2 * t, t, 180, 90), [short, -t], [short, 0], [0, 0]];
const rounded = (d: number, b: number, r: number, middle: number): Corner[] => { const x = b / 2 - r, y = d / 2 - r; return [...arc(x, middle + y, r, 0, 90), ...arc(-x, middle + y, r, 90, 180), ...arc(-x, middle - y, r, 180, 270), ...arc(x, middle - y, r, 270, 360)]; };
const madeUp = (d: number, b: number, tw: number, tf: number, r: number): Corner[] => { const right: Corner[] = [[b / 2, -d], [b / 2, tf - d], ...arc(tw / 2 + r, tf - d + r, r, 270, 180), ...arc(tw / 2 + r, -tf - r, r, 180, 90), [b / 2, -tf], [b / 2, 0]]; return [...right, ...[...right].reverse().map(([x, y]): Corner => [-x, y])]; };
const tube = (d: number, b: number, wall: number, corner: number) => ({ outline: rounded(d, b, corner, -d / 2), hole: rounded(d - 2 * wall, b - 2 * wall, corner - wall, -d / 2) });
/** One piece of each other family the same export takes, each drawn by its own outline: 3 ft long, 1 ft apart, beyond the frame. Joined to nothing. */
const PIECES: readonly { readonly label: string; readonly outline: readonly Corner[]; readonly hole?: readonly Corner[] }[] = [
  { label: "C10X15.3", outline: channel(10, 2.6, 0.24, 0.436, 0.564) }, { label: "MC10X22", outline: channel(10, 3.32, 0.29, 0.575, 0.735) },
  { label: "L4X4X3/8", outline: angle(4, 4, 0.375) }, { label: "L6X4X1/2", outline: angle(6, 4, 0.5) }, { label: "MADE-UP 12X6", outline: madeUp(12, 6, 0.3125, 0.5, 0.375) },
  { label: "HSS8X4X1/4", ...tube(8, 4, 0.233, 0.466) }, { label: "HSS6X6X3/8", ...tube(6, 6, 0.349, 0.698) }, { label: "HSS6.000X0.250", outline: arc(0, -3, 3, 0, 355, 71), hole: arc(0, -3, 2.767, 0, 355, 71) },
];
const PIECE_TOP = 11, PIECE_Y = 40, pieceX = (i: number) => i;
export const STEEL_PIECE_IDS: readonly string[] = PIECES.map((_, i) => `s546-p${i + 1}`);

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
    ...PIECES.map((p, i): Command => ({
      type: "create_element", elementId: `s546-p${i + 1}`, levelId: "L1", kind: "beam", classId: "struct.beam_steel", label: p.label, placement: { kind: "line", start: at(pieceX(i), PIECE_Y), end: at(pieceX(i), PIECE_Y + 3) }, baseOffsetMm: PIECE_TOP * FT,
      sectionOutline: p.outline.map(([x, y]) => ({ x: x * 25.4, y: y * 25.4 })), ...(p.hole ? { sectionHole: p.hole.map(([x, y]) => ({ x: x * 25.4, y: y * 25.4 })) } : {}), values: { "struct.grade": "A992", mark: `SF-P${i + 1}` },
    })),
  ];
}

/** The live plan, elevation, schedule and note. Run after `showcaseSteelFrameMembers`. */
export function showcaseSteelFrameSheet(model: ModelState): readonly Command[] {
  const ids = [...STEEL_FRAME_IDS, ...STEEL_PIECE_IDS, ...STEEL_FRAME_GRID_IDS].filter((id) => model.elements[id] !== undefined), show = { [STEEL_FRAME_GROUP]: "show" as const }, plan = "view-s546-plan";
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
    {
      type: "create_view", viewId: "view-s546-pieces", name: "One piece of each other shape", viewType: "section", crop: { min: { x: 0, y: 9.7 * FT }, max: { x: 8.2 * FT, y: 11.4 * FT } },
      props: { scale: 8, discipline: "structure", detailLevel: "fine", groupDisplay: show, section: { start: at(-0.6, PIECE_Y + 1.5), end: at(7.8, PIECE_Y + 1.5), depthMm: FT, direction: 1, showInDisciplines: [] } },
    },
    ...STEEL_PIECE_IDS.map((elementId, i): Command => ({ type: "add_drawing_item", itemId: `tag-${elementId}`, ownerId: "view-s546-pieces", shape: "tag", points: [{ x: (pieceX(i) + 0.6) * FT, y: 11.2 * FT }], tag: { elementId, template: "mark", leader: false, mask: true } })),
    { type: "create_view", viewId: "view-s546-schedule", name: "Steel Frame Members", viewType: "schedule", props: { discipline: "structure", scheduleV2: STEEL_FRAME_SCHEDULE } },
    { type: "create_sheet", sheetId: STEEL_FRAME_SHEET, number: "S-546", name: "STEEL FRAME EXPORT STEEL", discipline: "structure", group: "Structural", sortOrder: 368.95 },
    { type: "place_viewport", viewportId: "vp-s546-plan", sheetId: STEEL_FRAME_SHEET, viewId: plan, center: { x: 245, y: 400 } },
    { type: "place_viewport", viewportId: "vp-s546-elevation", sheetId: STEEL_FRAME_SHEET, viewId: "view-s546-elevation", center: { x: 245, y: 140 } },
    { type: "place_viewport", viewportId: "vp-s546-schedule", sheetId: STEEL_FRAME_SHEET, viewId: "view-s546-schedule", center: { x: 620, y: 170 } },
    { type: "place_viewport", viewportId: "vp-s546-pieces", sheetId: STEEL_FRAME_SHEET, viewId: "view-s546-pieces", center: { x: 634, y: 375 } },
    {
      type: "create_text_note", itemId: "note-s546-basis", ownerId: STEEL_FRAME_SHEET, at: { x: 495, y: 475 }, width: 250, textSize: 3,
      paragraphs: [
        { runs: [{ text: "STEEL FRAME FABRICATION EXPORT (EXPERIMENTAL)", bold: true }] },
        { runs: [{ text: "1. STRUCTURAL.CHECKSTEELFRAMEFABRICATION FINDS THE 18 BEAM ENDS AND 6 COLUMN FEET OF THIS FRAME AND SAYS WHAT EACH STILL NEEDS. THE FILLERS NAME THE GIRDERS THAT CARRY THEM." }] },
        { runs: [{ text: "2. A SCRIPT STATES THE CONNECTION AND BASE PLATE DESIGNS AND WHERE EACH GOES. PLATES, BOLTS, RODS AND WELDS ARE NOT IN THE MODEL, SO THIS SHEET DRAWS NONE." }] },
        { runs: [{ text: "3. STRUCTURAL.EXPORTSTEELFRAMEFABRICATION WRITES A SEPARATE ZIP: PIECE, ASSEMBLY, ERECTION, FIELD CONNECTION AND ANCHOR ROD DRAWINGS, NC1 AND DXF FILES, A 3D MODEL, LISTS AND REGISTERS, EACH MARKED NOT FOR FABRICATION. PLANS GIVE THE TOP OF STEEL OF BEAMS, COLUMNS AND BASE PLATES, AND A LARGE ONE GOES ON TO MORE SHEETS. THE MODEL CAN KEEP EACH ISSUE, SO A LATER ONE KEEPS THE MARKS AND SAYS WHAT CHANGED. NO CONNECTION STRENGTH IS CHECKED." }] },
        { runs: [{ text: "4. THE EXPORT READS EACH SHAPE FROM ITS OWN OUTLINE, SO CHANNELS, ANGLES, TUBES AND A MADE-UP WIDE FLANGE GO THE SAME WAY. A SINGLE PLATE STILL JOINS ONLY WIDE FLANGES." }] },
        { runs: [{ text: "5. A DESIGN CAN STATE THE BOLT HARDWARE AND THE TOOL. THE EXPORT THEN CHECKS THAT EVERY BOLT HAS ROOM TO GO IN AND BE TIGHTENED. WITHOUT THEM IT READS NOT CHECKED." }] },
        { runs: [{ text: "6. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
