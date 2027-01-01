// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { saveFabricationJob } from "@permitzip/bim-pack-structural";
import { STEEL_FRAME_SCHEDULE, tube } from "./showcase-steel-frame-fabrication";

/**
 * S-547: tube columns and bolted splices, the joints of a steel frame fabrication job that S-546 does not have.
 *
 * Beams meet the walls of four rectangular tube columns. One beam and one wide flange column are each modeled in two lengths that meet end
 * to end, and the job states a splice there. The plates and bolts are not in the model, so the sheet draws none: Structural > Fabrication
 * view works them out from the job kept with this steel.
 *
 * Synthetic, far outside the campus, in its own group shown only on S-547.
 */
const FT = 304.8, IN = 25.4, X0 = 880_000, Y0 = 720_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const STEEL_SPLICES_GROUP = "group-s547-steel-splices";
export const STEEL_SPLICES_SHEET = "sheet-s547";
export const STEEL_SPLICES_JOB_NAME = "S-547 splices and tubes";

const TUBE_SECTION = "HSS8X4X1/4";
const TUBE = tube(8, 4, 0.233, 0.466), mm = (corners: readonly (readonly [number, number])[], up: number) => corners.map(([x, y]) => ({ x: x * IN, y: (y + up) * IN }));
/** Feet: where each column stands, its foot and its height. The last two are one column in two lengths. */
const COLUMNS = [
  ...[0, 1].flatMap((x) => [0, 1].map((y) => ({ id: `s547-t${x}${y}`, mark: `SP-T${x}${y}`, x: 18 * x, y: 16 * y, foot: 0, high: 13, tube: true }))),
  { id: "s547-w0", mark: "SP-W0", x: 36, y: 0, foot: 0, high: 13, tube: false },
  { id: "s547-w1", mark: "SP-W1", x: 36, y: 16, foot: 0, high: 15, tube: false }, { id: "s547-w1-upper", mark: "SP-W1U", x: 36, y: 16, foot: 15, high: 6, tube: false },
];
/** Two beams along each side, one of them in two lengths, and three across. */
const BEAMS = [
  { id: "s547-b0", mark: "SP-B0", section: "W12X26", from: [0, 0], to: [18, 0] }, { id: "s547-b1", mark: "SP-B1", section: "W12X26", from: [18, 0], to: [36, 0] },
  { id: "s547-g1", mark: "SP-G1", section: "W18X35", from: [0, 16], to: [7, 16] }, { id: "s547-g2", mark: "SP-G2", section: "W18X35", from: [7, 16], to: [18, 16] },
  { id: "s547-b2", mark: "SP-B2", section: "W12X26", from: [18, 16], to: [36, 16] },
  ...[0, 1, 2].map((x) => ({ id: `s547-c${x}`, mark: `SP-C${x}`, section: "W12X26", from: [18 * x, 0], to: [18 * x, 16] })),
];
const GRIDS = [
  ...[0, 1, 2].map((i) => ({ id: `s547-grid-${i + 1}`, label: `H${i + 1}`, from: [18 * i, -4], to: [18 * i, 20] })),
  ...["HA", "HB"].map((label, i) => ({ id: `s547-grid-${label.toLowerCase()}`, label, from: [-5, 16 * i], to: [41, 16 * i] })),
];
export const STEEL_SPLICES_COLUMN_IDS: readonly string[] = COLUMNS.map((c) => c.id);
export const STEEL_SPLICES_BEAM_IDS: readonly string[] = BEAMS.map((b) => b.id);
export const STEEL_SPLICES_GRID_IDS: readonly string[] = GRIDS.map((g) => g.id);
export const STEEL_SPLICES_IDS: readonly string[] = [...STEEL_SPLICES_COLUMN_IDS, ...STEEL_SPLICES_BEAM_IDS];
const SCHEDULE: ScheduleDefinitionV2 = { ...STEEL_FRAME_SCHEDULE, filters: [{ path: "group_id", op: "equals", value: STEEL_SPLICES_GROUP }] };

const DESIGN = { design: { basis: "synthetic_example", document: "SHOWCASE-S547", revision: "A" } } as const, BOLTS = { ...DESIGN, boltDiameter: 0.75 * IN, holeDiameter: 0.8125 * IN, boltGrade: "A325" } as const;
const SINGLE = { ...BOLTS, kind: "single_plate", cope: "none", plateThickness: 0.4375 * IN, plateGrade: "A36", plateWidth: 5 * IN, plateHeight: 9 * IN, boltRows: 3, boltPitch: 3 * IN, boltLength: 2 * IN, boltVerticalEdge: 1.5 * IN, boltLineFromSupport: 3 * IN, plateTopBelowBeamTop: 1.625 * IN, firstBoltBelowBeamTop: 3.125 * IN, weldType: "fillet_both_sides", weldSize: 0.3125 * IN, beamEndGap: 0.5 * IN } as const;
const SPLICE = { ...BOLTS, kind: "splice_plates", plateGrade: "A572 Gr 50", flangePlateThickness: 0.5 * IN, flangeBoltRows: 3, flangeBoltPitch: 3 * IN, flangeBoltEdge: 1.5 * IN, flangeBoltLength: 2.25 * IN, webPlateThickness: 0.375 * IN, webBoltPitch: 3 * IN, webBoltColumnPitch: 3 * IN, webBoltEdge: 1.5 * IN, webBoltLength: 2.25 * IN } as const;
const BASE = { ...DESIGN, kind: "base_plate", modelFoot: "plate_underside", plateThickness: 0.75 * IN, plateLength: 14 * IN, plateWidth: 14 * IN, plateGrade: "A36", holeDiameter: 1.3125 * IN, rodDiameter: 0.75 * IN, rodGrade: "F1554 Gr 36", rodSpacingAlongDepth: 11 * IN, rodSpacingAcross: 9 * IN, rodProjection: 3 * IN, rodEmbedment: 12 * IN, groutThickness: 1.5 * IN, washerSize: 2 * IN, washerThickness: 0.25 * IN, washerHole: 0.8125 * IN, weldType: "fillet_all_around", weldSize: 0.25 * IN } as const;
/** Made-up sizes. Nobody designed them. */
const DESIGNS = {
  "PLATE ON TUBE": { ...SINGLE, support: "column_wall" },
  "DEEP PLATE ON TUBE": { ...SINGLE, support: "column_wall", plateHeight: 12 * IN, boltRows: 4, plateTopBelowBeamTop: 2.75 * IN, firstBoltBelowBeamTop: 4.25 * IN },
  "PLATE ON FLANGE": { ...SINGLE, support: "column_flange" },
  "PLATE ON WEB": { ...SINGLE, support: "column_web", plateWidth: 9 * IN, boltLineFromSupport: 7 * IN },
  "BEAM SPLICE": { ...SPLICE, endGap: 0.5 * IN, flangePlateWidth: 6 * IN, flangePlateLength: 18.5 * IN, flangeBoltGauge: 3.5 * IN, webPlateHeight: 12 * IN, webPlateLength: 12.5 * IN, webBoltRows: 4, webBoltColumns: 2 },
  "COLUMN SPLICE": { ...SPLICE, endGap: 0, flangePlateWidth: 7.5 * IN, flangePlateLength: 18 * IN, flangeBoltGauge: 5.5 * IN, webPlateHeight: 6 * IN, webPlateLength: 6 * IN, webBoltRows: 2, webBoltColumns: 1 },
  "TUBE BASE": BASE,
  "WIDE FLANGE BASE": { ...BASE, plateLength: 15 * IN, plateWidth: 15 * IN, rodSpacingAcross: 11 * IN },
} as const;
type Design = keyof typeof DESIGNS;
const joint = (beam: string, end: "start" | "end", specification: Design) => ({ beam: `s547-${beam}`, end, specification });
const both = (beam: string, a: Design, b: Design = a) => [joint(beam, "start", a), joint(beam, "end", b)];
export const STEEL_SPLICES_JOB = saveFabricationJob(STEEL_SPLICES_JOB_NAME, {
  members: STEEL_SPLICES_IDS, specifications: DESIGNS, columnBases: "in_this_job",
  bases: COLUMNS.filter((c) => c.foot === 0).map((c) => ({ column: c.id, specification: c.tube ? "TUBE BASE" : "WIDE FLANGE BASE" })),
  joints: [...both("b0", "PLATE ON TUBE"), ...both("b1", "PLATE ON TUBE", "PLATE ON WEB"), joint("g1", "start", "DEEP PLATE ON TUBE"), joint("g2", "end", "DEEP PLATE ON TUBE"), ...both("b2", "PLATE ON TUBE", "PLATE ON WEB"), ...both("c0", "PLATE ON TUBE"), ...both("c1", "PLATE ON TUBE"), ...both("c2", "PLATE ON FLANGE")],
  // A column drawn by its own outline has no name in the model, so the job gives it.
  shapes: { members: Object.fromEntries(COLUMNS.filter((c) => c.tube).map((c) => [c.id, TUBE_SECTION])) },
  splices: [{ members: ["s547-g1", "s547-g2"], specification: "BEAM SPLICE" }, { members: ["s547-w1", "s547-w1-upper"], specification: "COLUMN SPLICE" }],
  fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" },
});

/** The grid lines, columns and beams. */
export function showcaseSteelSplicesMembers(): readonly Command[] {
  return [
    ...GRIDS.map((g): Command => ({ type: "create_element", elementId: g.id, levelId: "L1", kind: "grid", label: g.label, placement: { kind: "line", start: at(g.from[0] ?? 0, g.from[1] ?? 0), end: at(g.to[0] ?? 0, g.to[1] ?? 0) } })),
    ...COLUMNS.map((c): Command => ({
      type: "create_element", elementId: c.id, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(c.x, c.y), rotationDeg: 0 }, size: { heightMm: c.high * FT }, ...(c.foot ? { baseOffsetMm: c.foot * FT } : {}),
      ...(c.tube ? { sectionOutline: mm(TUBE.outline, 4), sectionHole: mm(TUBE.hole, 4) } : {}), values: { ...(c.tube ? { "struct.profile_label": TUBE_SECTION } : { "struct.section": "W10X33" }), "struct.grade": c.tube ? "A500 Gr C" : "A992", mark: c.mark },
    })),
    ...BEAMS.map((b): Command => ({
      type: "create_element", elementId: b.id, levelId: "L1", kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: at(b.from[0] ?? 0, b.from[1] ?? 0), end: at(b.to[0] ?? 0, b.to[1] ?? 0) }, baseOffsetMm: 12 * FT,
      values: { "struct.section": b.section, "struct.grade": "A992", mark: b.mark },
    })),
  ];
}

/** The live plan, elevation, schedule and note. Run after `showcaseSteelSplicesMembers`. */
export function showcaseSteelSplicesSheet(model: ModelState): readonly Command[] {
  const ids = [...STEEL_SPLICES_IDS, ...STEEL_SPLICES_GRID_IDS].filter((id) => model.elements[id] !== undefined), show = { [STEEL_SPLICES_GROUP]: "show" as const }, plan = "view-s547-plan", elevation = "view-s547-elevation";
  const tag = (ownerId: string, elementId: string, point: { readonly x: number; readonly y: number }): Command => ({ type: "add_drawing_item", itemId: `tag-${ownerId}-${elementId}`, ownerId, shape: "tag", points: [point], tag: { elementId, template: "mark", leader: false, mask: true } });
  return [
    { type: "create_group", groupId: STEEL_SPLICES_GROUP, name: "S-547 Steel splices and tube columns", description: "A small frame with tube columns, a beam splice and a column splice for the steel frame fabrication export, shown only on S-547.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: STEEL_SPLICES_GROUP },
    { type: "create_view", viewId: plan, name: "Tube columns and splices, plan", viewType: "floor_plan", crop: { min: at(-7, -7), max: at(43, 21) }, props: { level: "Level 1", scale: 32, discipline: "structure", detailLevel: "fine", groupDisplay: show } },
    ...COLUMNS.filter((c) => c.foot === 0).map((c) => tag(plan, c.id, at(c.x + (c.x > 18 ? 2.2 : -2.2), c.y + (c.y ? 1.8 : -1.8)))),
    ...BEAMS.map((b) => { const [x = 0, y = 0] = b.from, [u = 0, v = 0] = b.to; return tag(plan, b.id, x === u ? at(x + 2, 8) : at((x + u) / 2, y === 0 || v === 0 ? 1.3 : 14.7)); }),
    {
      type: "create_view", viewId: elevation, name: "Beam and column in two lengths each", viewType: "section", crop: { min: { x: 0, y: -1 * FT }, max: { x: 46 * FT, y: 23 * FT } },
      props: { scale: 32, discipline: "structure", detailLevel: "fine", groupDisplay: show, section: { start: at(-5, 13), end: at(41, 13), depthMm: 5 * FT, direction: 1, referencingViewId: plan, showInDisciplines: ["structure"] } },
    },
    { type: "create_view", viewId: "view-s547-3d", name: "Tube columns and splices, 3D", viewType: "three_d", crop: { min: at(-7, -7), max: at(43, 23) }, props: { discipline: "structure", visualStyle: "shaded_edges", projection: "perspective", detailLevel: "fine", groupDisplay: show } },
    ...([["g1", 3.5, 9.4], ["g2", 12.5, 9.4], ["w1", 38.2, 7], ["w1-upper", 38.4, 18.5]] as const).map(([id, x, up]) => tag(elevation, `s547-${id}`, { x: (x + 5) * FT, y: up * FT })),
    { type: "create_view", viewId: "view-s547-schedule", name: "Tube Column Frame Members", viewType: "schedule", props: { discipline: "structure", scheduleV2: SCHEDULE } },
    { type: "create_sheet", sheetId: STEEL_SPLICES_SHEET, number: "S-547", name: "STEEL SPLICES AND TUBE COLUMNS", discipline: "structure", group: "Structural", sortOrder: 368.96 },
    { type: "place_viewport", viewportId: "vp-s547-plan", sheetId: STEEL_SPLICES_SHEET, viewId: plan, center: { x: 265, y: 430 } },
    { type: "place_viewport", viewportId: "vp-s547-elevation", sheetId: STEEL_SPLICES_SHEET, viewId: elevation, center: { x: 265, y: 140 } },
    { type: "place_viewport", viewportId: "vp-s547-schedule", sheetId: STEEL_SPLICES_SHEET, viewId: "view-s547-schedule", center: { x: 640, y: 120 } },
    {
      type: "create_text_note", itemId: "note-s547-basis", ownerId: STEEL_SPLICES_SHEET, at: { x: 525, y: 300 }, width: 230, textSize: 3,
      paragraphs: [
        { runs: [{ text: "STEEL FRAME FABRICATION EXPORT: SPLICES AND TUBE COLUMNS (EXPERIMENTAL)", bold: true }] },
        { runs: [{ text: "1. SP-T00 TO SP-T11 ARE HSS8X4X1/4 TUBES, EACH DRAWN FROM ITS OWN OUTLINE AND NAMED IN THE JOB. A BEAM STOPS SHORT OF THE WALL IT MEETS, AND THE JOB STATES A SINGLE PLATE WELDED TO THAT WALL. THEY TAKE BASE PLATES LIKE ANY OTHER COLUMN." }] },
        { runs: [{ text: "2. SP-G1 AND SP-G2 ARE ONE BEAM IN TWO LENGTHS. SP-W1 AND SP-W1U ARE ONE COLUMN IN TWO LENGTHS. THE JOB STATES A BOLTED SPLICE WHERE EACH PAIR MEETS. TWO LENGTHS WITH NO STATED SPLICE ARE REPORTED AND LEFT OUT." }] },
        { runs: [{ text: "3. PLATES, BOLTS, RODS AND WELDS ARE NOT IN THE MODEL, SO THIS SHEET DRAWS NONE. THE JOB IS KEPT IN THE MODEL: STRUCTURAL > FABRICATION VIEW SHOWS THEM IN 3D, WORKED OUT FROM THIS STEEL AS IT NOW IS, AND STRUCTURAL.EXPORTSTEELFRAMEFABRICATION WRITES THE SHOP AND ERECTION FILES, EACH MARKED NOT FOR FABRICATION." }] },
        { runs: [{ text: "4. THE JOB STATES EVERY SIZE. NONE IS WORKED OUT FROM A LOAD AND NO CONNECTION STRENGTH IS CHECKED." }] },
        { runs: [{ text: "5. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
