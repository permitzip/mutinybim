// SPDX-License-Identifier: Apache-2.0
import { builtinPartType, supportRods, type Command, type Vec2 } from "@permitzip/bim-kernel";
import { FLOOR_FRAMING_CATEGORY, FLOOR_FRAMING_CLASS, floorSettingValues } from "@permitzip/bim-pack-structural";

/**
 * P-173 (#547): a pipe hung from a wood floor whose joists cross it. Both hangers were asked for under a joist and stand
 * beside it, so their rods reach the deck without going through one. The script example is hangers-beside-joists.
 * To the right, a pipe under bare metal roof deck hangs from the beam, on its centerline (hangers-under-bare-deck).
 */

const X0 = 1_100_000;
const Y0 = 820_000;
const at = (x: number, y: number): Vec2 => ({ x: X0 + x, y: Y0 + y });
const DECK = 19.05;
/** The floor's top is at Level 2, 12 ft up; its joists are 2x10. */
const LEVEL_2 = 3657.6;
const UNDERSIDE = LEVEL_2 - DECK - 234.95;
const PIPE_AT = 2700;
const SPACING = 609.6;
const RUN = { id: "p173-cold", kind: "domestic_cold_water", name: "Cold water (P-173)" } as const;

export const HANGER_CLEARANCE = {
  sheet: "sheet-p173", group: "group-p173", section: "view-p173-section", plan: "view-p173-plan",
  floor: "p173-floor", framing: "p173-framing", walls: ["p173-ws", "p173-wn"], run: "p173-cw-s1", system: RUN.id,
  /** Each hanger, the joist it was asked for under, and how far along the pipe it stands from that. */
  hangers: [{ id: "p173-h1", joistMm: 2 * SPACING, movedMm: 25 }, { id: "p173-h2", joistMm: 5 * SPACING, movedMm: 25 }],
  roof: { deck: "p173-roof-deck", beams: ["p173-beam", "p173-beam-2"], walls: ["p173-rws", "p173-rwn"], run: "p173-roof-cw-s1", hanger: "p173-h3", beamXMm: 5200, beam2XMm: 6200 },
} as const;
const DECK_DEPTH = 38.1;
const BEAM_DEPTH = 203.2;

export function showcaseHangerClearance(): readonly Command[] {
  const { sheet, group, section, floor, framing, walls, run, hangers } = HANGER_CLEARANCE;
  const wall = (elementId: string, y: number): Command => ({
    type: "create_element", elementId, levelId: "L1", kind: "wall", placement: { kind: "line", start: at(0, y), end: at(4267.2, y) }, size: { thicknessMm: 139.7, heightMm: UNDERSIDE },
  });
  const settings = floorSettingValues({ floorId: floor, joistSize: "2x10", spacingMm: SPACING, directionDeg: 90, supports: [...walls] });
  if ("refused" in settings) throw new Error(`P-173: ${settings.refused}`);
  const clevis = builtinPartType("builtin:hanger-clevis-2@1");
  if (!clevis) throw new Error("P-173 needs builtin:hanger-clevis-2@1");
  const rodStart = supportRods(clevis.definition, {})[0]?.bottom ?? 0;
  const rodLength = LEVEL_2 - DECK - PIPE_AT - rodStart;
  const placed = hangers.flatMap(({ id, joistMm, movedMm }): Command[] => [
    { type: "place_part", partId: id, typeId: "builtin:hanger-clevis-2@1", partType: clevis.definition, levelId: "L1", position: at(joistMm + movedMm, 1500), offsetMm: PIPE_AT, rotationDeg: 0, values: { rod_length: rodLength } },
    { type: "set_run_support", partId: id, segmentId: run },
  ]);
  const { roof } = HANGER_CLEARANCE;
  const beamBottom = LEVEL_2 - DECK_DEPTH - BEAM_DEPTH;
  const roofWall = (elementId: string, y: number): Command => ({
    type: "create_element", elementId, levelId: "L1", kind: "wall", placement: { kind: "line", start: at(5000, y), end: at(6400, y) }, size: { thicknessMm: 139.7, heightMm: beamBottom },
  });
  const bare: readonly Command[] = [
    roofWall(roof.walls[0], 69.85), roofWall(roof.walls[1], 2930.15),
    // A beam under each edge of the deck, so all of its load has somewhere to go.
    ...[roof.beamXMm, roof.beam2XMm].map((x, i): Command => ({ type: "create_element", elementId: roof.beams[i] ?? "", levelId: "L2", kind: "beam", classId: "struct.beam_steel", label: "W8X31", placement: { kind: "line", start: at(x, 69.85), end: at(x, 2930.15), startOffsetMm: -DECK_DEPTH, endOffsetMm: -DECK_DEPTH }, values: { mark: "P173 BM", "struct.section": "W8X31" } }) as Command),
    { type: "create_element", elementId: roof.deck, levelId: "L2", kind: "slab", classId: "struct.metal_deck", placement: { kind: "area", outline: [at(roof.beamXMm, 0), at(roof.beam2XMm, 0), at(roof.beam2XMm, 3000), at(roof.beamXMm, 3000)], spanDirectionDeg: 0 }, size: { thicknessMm: DECK_DEPTH }, values: {
      mark: "P173 ROOF DECK", "struct.occupancy": "struct.roof_ordinary", "struct.deck_profile": "1.5B", "struct.deck_gauge": "22", "struct.deck_self_weight": 2,
      "struct.deck_superimposed_dead": 8, "struct.deck_allowable_load": 40, "struct.deck_max_span": 3048, "struct.deck_capacity_source": "Synthetic table stated for this sheet",
    } } as Command,
    { type: "route_run", idPrefix: "p173-roof-cw", levelId: "L1", domain: "pipe", insulation: null, size: { shape: "pipe", nominalMm: 50.8, material: "copper" }, system: RUN, elevationMm: PIPE_AT, points: [at(5100, 1500), at(6300, 1500)] },
    { type: "place_part", partId: roof.hanger, typeId: "builtin:hanger-clevis-2@1", partType: clevis.definition, levelId: "L1", position: at(roof.beamXMm, 1500), offsetMm: PIPE_AT, rotationDeg: 0, values: { rod_length: beamBottom - PIPE_AT - rodStart } },
    { type: "set_run_support", partId: roof.hanger, segmentId: roof.run },
  ];
  return [
    ...bare,
    wall(walls[0], 69.85), wall(walls[1], 2930.15),
    { type: "create_element", elementId: floor, levelId: "L2", kind: "slab", placement: { kind: "area", outline: [at(0, 0), at(4267.2, 0), at(4267.2, 3000), at(0, 3000)] }, size: { thicknessMm: DECK }, values: { mark: "P173 DECK" } } as Command,
    {
      type: "create_element", elementId: framing, levelId: "L2", kind: "component", category: FLOOR_FRAMING_CATEGORY, classId: FLOOR_FRAMING_CLASS, placement: { kind: "point", position: at(2133.6, 1500), rotationDeg: 0 },
      size: { widthMm: 300, depthMm: 300 }, values: Object.fromEntries(Object.entries(settings.values).filter(([, v]) => v !== null)),
    } as Command,
    { type: "route_run", idPrefix: "p173-cw", levelId: "L1", domain: "pipe", insulation: null, size: { shape: "pipe", nominalMm: 50.8, material: "copper" }, system: RUN, elevationMm: PIPE_AT, points: [at(300, 1500), at(3960, 1500)] },
    ...placed,
    { type: "create_group", groupId: group, name: "Hangers beside joists on P-173", description: "A small synthetic floor and pipe; shown only on P-173.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId: group, ids: [...walls, floor, framing, run, ...hangers.map((h) => h.id), ...roof.walls, ...roof.beams, roof.deck, roof.run, roof.hanger] },
    {
      type: "create_view", viewId: section, name: "Hangers beside joists: section along the pipe", viewType: "section", crop: { min: { x: -100, y: 2450 }, max: { x: 6600, y: 3800 } },
      props: { discipline: "plumbing", scale: 24, detailLevel: "fine", groupDisplay: { [group]: "show" }, section: { start: at(0, 1400), end: at(6500, 1400), direction: 1, depthMm: 400 } },
    },
    { type: "create_sheet", sheetId: sheet, number: "P-173", name: "HANGERS BESIDE JOISTS", discipline: "plumbing", group: "Plumbing", sortOrder: 773, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-p173", viewId: section, sheetId: sheet, center: { x: 185, y: 90 }, scale: 24 },
    {
      type: "create_text_note", itemId: "note-p173", ownerId: sheet, at: { x: 30, y: 165 }, width: 200, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "HANGERS BESIDE JOISTS", bold: true }] },
        { runs: [{ text: "Both hangers were asked for right under a joist, where a rod to the deck would go through it. Each stands at the nearest clear point along the pipe instead, 25 mm away." }] },
        { runs: [{ text: "In a script: routes.placeHanger with clear: { within: units.in(6) }. It reports how far each one moved and what was in the way, and refuses when no point is clear. Example: hangers-beside-joists." }] },
        { runs: [{ text: "Right: under bare metal roof deck nothing is hung from the deck. The rod goes to the beam, on its centerline." }] },
        { runs: [{ text: "Not checked: what the deck or an anchor in it can carry, or hanger spacing. No joist is drilled or changed." }] },
      ],
    },
  ];
}
