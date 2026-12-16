// SPDX-License-Identifier: Apache-2.0
import { builtinPartType, type Command, type ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the P-104 moved stacks.
const X0 = 300_000;
const Y0 = 262_000;
const at = (xFt: number, yFt: number) => pt(Math.round(X0 + xFt * FT), Math.round(Y0 + yFt * FT));

export const DOOR_CLEARANCE_SHEET = "sheet-p105-door-clearance";
export const DOOR_CLEARANCE_VIEW = "view-p105-door-clearance";
export const DOOR_CLEARANCE_SYSTEM = "sys-p105-door-clearance";
/** The exterior entry door with a drain stack in its landing (an error). */
export const DOOR_CLEARANCE_ENTRY = "p105-entry-door";
/** The interior door with a sink in its leaf swing (a warning). */
export const DOOR_CLEARANCE_INTERIOR = "p105-interior-door";
/** What the check reports, and what it leaves alone, by element id. */
export const DOOR_CLEARANCE_IDS = {
  stack: "p105-stack-s1",
  overhead: "p105-overhead-s1",
  sinkBeside: "p105-sink-beside",
  sinkInSwing: "p105-sink-swing",
} as const;

const SYSTEM = { id: DOOR_CLEARANCE_SYSTEM, kind: "sanitary" as const, name: "Door clearance demo" };
const pipe2 = { shape: "pipe" as const, nominalMm: 2 * IN, material: "pvc" as const };
const SINK = "builtin:plumbing-mop-sink@1";

/**
 * P-105: the door clearance check (`architecture.door_clearance`). An exterior entry door with a 2 in. drain stack
 * 12 in. in front of it, which the hard clash check passes because the pipe never touches the door; a pipe above the
 * door head and a sink beside the door, both clear; and an interior door whose leaf swings into a sink. Synthetic, on
 * its own system, far outside the campus and hidden in every other view.
 */
export function showcaseDoorClearance(model: ModelState): readonly Command[] {
  const sink = builtinPartType(SINK);
  if (!sink) throw new Error(`showcase: ${SINK} is missing from the part library`);
  const groupId = "group-p105-door-clearance";
  const sinkType = model.elements[SINK] ? {} : { partType: sink.definition };
  const entryWall = "p105-entry-wall";
  const interiorWall = "p105-interior-wall";
  return [
    { type: "create_group", groupId, name: "P-105 Door Clearance", description: "Pipes and fixtures in front of doors; shown only on P-105.", defaultVisibility: "hide" },
    // An exterior 6 in. wall with a 36 x 80 in. exterior entry door that swings in (to +y).
    { type: "create_element", elementId: entryWall, kind: "wall", levelId: "L1", placement: { kind: "line", start: at(0, 0), end: at(14, 0) },
      size: { heightMm: Math.round(9 * FT), thicknessMm: Math.round(6 * IN) }, values: { "architecture.is_external": true } },
    { type: "create_hosted", elementId: DOOR_CLEARANCE_ENTRY, kind: "opening", openingType: "door", hostId: entryWall, s: Math.round(7 * FT), side: 1,
      mark: "P105-1", size: { widthMm: Math.round(36 * IN), heightMm: Math.round(80 * IN) }, values: { "architecture.is_external": true } },
    // The live-job case: a 2 in. drain stack 12 in. in front of the wall face, floor to 8 ft 6 in.
    { type: "route_run", domain: "pipe", system: SYSTEM, idPrefix: "p105-stack", levelId: "L1", size: pipe2, elevationMm: 0,
      points: [{ ...pt(at(7, 0).x + Math.round(4 * IN), at(0, 0).y + Math.round(15 * IN)) }, { ...pt(at(7, 0).x + Math.round(4 * IN), at(0, 0).y + Math.round(15 * IN)), elevationMm: Math.round(8.5 * FT) }] },
    // The cleanout at the stack's base (IPC 708.1.4), 1 ft up.
    { type: "place_run_accessory", accessoryId: "p105-stack-co", segmentId: DOOR_CLEARANCE_IDS.stack, atMm: Math.round(1 * FT), family: "dwv.cleanout_tee" },
    // A pipe above the 80 in. head, crossing in front of the door: clear.
    { type: "route_run", domain: "pipe", system: SYSTEM, idPrefix: "p105-overhead", levelId: "L1", size: pipe2, elevationMm: Math.round(8.5 * FT), points: [at(2, 2), at(12, 2)] },
    // A sink 4 ft along the wall from the door's edge: outside both landings, clear.
    { type: "place_part", partId: DOOR_CLEARANCE_IDS.sinkBeside, typeId: SINK, ...sinkType, levelId: "L1", position: at(12.5, 1.5), mark: "P105-MS1", discipline: "plumbing" },
    // An interior 4 1/2 in. wall 12 ft north with a door hinged on the left whose leaf swings into a sink.
    { type: "create_element", elementId: interiorWall, kind: "wall", levelId: "L1", placement: { kind: "line", start: at(0, 12), end: at(14, 12) },
      size: { heightMm: Math.round(9 * FT), thicknessMm: Math.round(4.5 * IN) } },
    { type: "create_hosted", elementId: DOOR_CLEARANCE_INTERIOR, kind: "opening", openingType: "door", hostId: interiorWall, s: Math.round(7 * FT), side: 1,
      mark: "P105-2", size: { widthMm: Math.round(36 * IN), heightMm: Math.round(80 * IN) }, values: { "architecture.door_operation": "SINGLE_SWING_LEFT" } },
    { type: "place_part", partId: DOOR_CLEARANCE_IDS.sinkInSwing, typeId: SINK, levelId: "L1", position: pt(at(6.25, 12).x, at(0, 12).y + Math.round(16.25 * IN)), mark: "P105-MS2", discipline: "plumbing" },
  ];
}

/** P-105's group, plan, sheet and note. Run after `showcaseDoorClearance`. */
export function showcaseDoorClearanceSheet(model: ModelState): readonly Command[] {
  const groupId = "group-p105-door-clearance";
  const ids = Object.values(model.elements).filter((el) => el.id.startsWith("p105-")).map((el) => el.id);
  return [
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: DOOR_CLEARANCE_VIEW,
      name: "Door clearance for pipes and fixtures",
      viewType: "floor_plan",
      crop: { min: at(-2, -5), max: at(16, 17) },
      props: { level: "Level 1", discipline: "plumbing", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId: DOOR_CLEARANCE_SHEET, number: "P-105", name: "DOOR CLEARANCE FOR PIPES AND FIXTURES", discipline: "plumbing", group: "Plumbing", sortOrder: 605 },
    { type: "place_viewport", viewportId: "vp-p105-door-clearance", sheetId: DOOR_CLEARANCE_SHEET, viewId: DOOR_CLEARANCE_VIEW, center: { x: 300, y: 330 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-p105-door-clearance",
      ownerId: DOOR_CLEARANCE_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: PIPES AND FIXTURES IN FRONT OF DOORS (PLAN BELOW)", bold: true }] },
        { runs: [{ text: "A hard clash check passes a pipe that stands in front of a door, because it never touches the door. The door clearance check (architecture.door_clearance) checks the door's clear floor: the leaf swing the plan draws, and a landing on each side of the doorway as wide as the door plus 3\" at each jamb and 36\" deep from the wall face (IRC R311.3 / VRC; 44\" under IBC 1010.1.6 / VCC). Only what is below the door head counts. Doors in a linked architectural IFC are checked the same way, both landings." }] },
        { runs: [{ text: "READ IT ON THE PLAN", bold: true }] },
        { runs: [{ text: "1. P105-1, an exterior entry door: the 2\" drain stack 12\" in front of it is an ERROR (in its leaf swing and in the landing of an exterior door)." }] },
        { runs: [{ text: "2. The 2\" pipe at 8'-6\" crossing in front of P105-1 is above the 6'-8\" head, and the sink P105-MS1 is 4 ft along the wall from the door: neither is reported." }] },
        { runs: [{ text: "3. P105-2, an interior door: its leaf swings into the sink P105-MS2, a WARNING (in its leaf swing and landing)." }] },
        { runs: [{ text: "Run it: checks.doorClearance(ctx), or checks.clashes(ctx, { types: [\"door_clearance\"] }); the door-clearance-mep script draws the same case. The Coordination panel lists the findings." }] },
      ],
    },
  ];
}
