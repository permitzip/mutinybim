// SPDX-License-Identifier: Apache-2.0
import { OPENING_SILL_KEY, type Command } from "@permitzip/bim-kernel";
import { roofShapeZones, type RoofShape } from "@permitzip/bim-pack-architecture";
import {
  FLOOR_FRAMING_CATEGORY, FLOOR_FRAMING_CLASS, FLOOR_FRAMING_SHEET_ID, floorSettingValues, FRAMING_KEYS, GRAVITY_TRANSFER_CATEGORY, GRAVITY_TRANSFER_CLASS, GRAVITY_TRANSFER_SHEET_ID, ROOF_FRAMING_CATEGORY, ROOF_FRAMING_CLASS,
  ROOF_FRAMING_SHEET_ID, roofSettingValues, transferSettingValues, WALL_FRAMING_CATEGORY, WALL_FRAMING_CLASS,
} from "@permitzip/bim-pack-structural";

/**
 * S-635 to S-637: wood framing that isn't square. A gambrel, a mansard with a flat top and a Dutch hip, on beams where
 * their pitch changes; a floor with a curved edge and an angled stair opening, and a floor that slopes; a shed roof
 * with a raked wall under it and a dormer and a chimney standing on its rafters, carried to the footings. As the
 * example residential-complex-framing. Every value is invented; far from the campus and hidden elsewhere.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 1_000_000;
const Y0 = 940_000;
/** Inches from this study's corner. */
const at = (x: number, y: number) => ({ x: X0 + x * IN, y: Y0 + y * IN });
type P = readonly [number, number];
const plumb = (depthIn: number, rise: number) => depthIn * Math.hypot(1, rise);
const ok = <T>(r: { readonly values: T } | { readonly refused: string }): T => { if ("refused" in r) throw new Error(`S-635 to S-637: ${r.refused}`); return r.values; };
const present = (v: Readonly<Record<string, string | number | null>>) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null)) as Record<string, string | number>;

export const ROOF_SHAPES_SHEET = "sheet-s635-roof-shapes";
export const SHAPED_FLOORS_SHEET = "sheet-s636-shaped-floors";
export const RAKED_WALL_SHEET = "sheet-s637-raked-wall";
export const ROOF_SHAPES_GROUP = "group-s635-roof-shapes";
export const SHAPED_FLOORS_GROUP = "group-s636-shaped-floors";
export const RAKED_WALL_GROUP = "group-s637-raked-wall";
export const COMPLEX_FRAMING_GROUPS = [ROOF_SHAPES_GROUP, SHAPED_FLOORS_GROUP, RAKED_WALL_GROUP] as const;
export const COMPLEX_FRAMING_IDS = {
  gambrel: "s635-gambrel-framing", mansard: "s635-mansard-framing", dutchHip: "s635-dutch-hip-framing",
  curved: "s636-curved-framing", ramp: "s636-ramp-framing",
  roof: "s637-roof-framing", wall: "s637-side-framing", transfer: "s637-transfer", face: "s637-face", cheek: "s637-cheek",
} as const;
const ids = COMPLEX_FRAMING_IDS;

const wall = (elementId: string, from: P, to: P, heightIn: number, thickIn = 5.5, over: Record<string, unknown> = {}): Command => ({
  type: "create_element", elementId, levelId: "L1", kind: "wall", placement: { kind: "line", start: at(...from), end: at(...to) }, size: { thicknessMm: thickIn * IN, heightMm: heightIn * IN }, ...over,
} as Command);
const set = (elementId: string, category: string, classId: string, p: P, size: P, values: Record<string, string | number>, rotationDeg = 0, levelId = "L1"): Command => ({
  type: "create_element", elementId, levelId, kind: "component", category, classId, placement: { kind: "point", position: at(...p), rotationDeg }, size: { widthMm: Math.round(size[0] * IN), depthMm: Math.round(size[1] * IN) }, values,
} as Command);

/** A 40 ft x 24 ft roof of one shape on four 8 ft walls, its low edge at x, and its framing. */
function shaped(id: string, setId: string, x: number, shape: RoofShape, baseIn: number, framing: Omit<Parameters<typeof roofSettingValues>[0], "roofId" | "supports" | "rafterSize" | "spacingMm">): Command[] {
  const [w, d, t] = [480, 288, 2.75];
  const outline = [at(x, 0), at(x + w, 0), at(x + w, d), at(x, d)];
  const made = roofShapeZones(outline, shape);
  if ("refused" in made) throw new Error(`S-635: ${made.refused}`);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const zones = Object.fromEntries(made.zones.map((z, i) => [`architecture.slope_zone_${i + 1}`, JSON.stringify({ outline: z.outline.map((p) => [r3(p.x), r3(p.y)]), rise: z.rise, directionDeg: z.directionDeg, ...(z.aboveMm ? { aboveMm: r3(z.aboveMm) } : {}), ...(z.step ? { step: z.step } : {}) })]));
  const walls = [`${id}-s`, `${id}-n`, `${id}-w`, `${id}-e`];
  return [
    wall(walls[0] as string, [x, t], [x + w, t], 96), wall(walls[1] as string, [x, d - t], [x + w, d - t], 96),
    wall(walls[2] as string, [x + t, 5.5], [x + t, d - 5.5], 96), wall(walls[3] as string, [x + w - t, 5.5], [x + w - t, d - 5.5], 96),
    { type: "create_element", elementId: `${id}-roof`, kind: "architecture.roof", levelId: "L1", placement: { kind: "area", outline }, size: { thicknessMm: 0.5 * IN }, values: { ...zones, "architecture.base_offset_mm": r3(baseIn * IN), mark: id.toUpperCase().replace("S635-", "S635 ") } } as Command,
    set(setId, ROOF_FRAMING_CATEGORY, ROOF_FRAMING_CLASS, [x + w / 2, d / 2], [w, d], present(ok(roofSettingValues({ roofId: `${id}-roof`, rafterSize: "2x8", spacingMm: 16 * IN, supports: shape.form === "gambrel" ? walls.slice(0, 2) : walls, ...framing })))),
  ];
}

const post = (postSize: string, ...inches: number[]) => ({ postsMm: inches.map((v) => v * IN), postSize, postBaseZMm: 0 });
const corners = (postSize: string, by: Readonly<Record<string, readonly number[]>>) => ({ postsMm: [], postSize, postBaseZMm: 0, byBreak: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.map((n) => n * IN)])) });

function roofs(): Command[] {
  const LOWER = 20 / 12;
  return [
    ...shaped("s635-gambrel", ids.gambrel, 0, { form: "gambrel", directionDeg: 90, lowerRise: LOWER, upperRise: 0.5, breakMm: 6 * FT }, 96 + plumb(7.25, LOWER) - 3, {
      ridge: "beam", ridgeSize: "3-2x12", ridgePosts: post("6x6", 2.75, 240, 477.25), breaks: { size: "2-2x10", ...post("4x4", 2.75, 120, 240, 360, 477.25) },
    }),
    ...shaped("s635-mansard", ids.mansard, 600, { form: "mansard", lowerRise: 2, upperRise: 0, breakMm: 4 * FT }, 96 + plumb(7.25, 2) - 4, {
      hipSize: "2-2x10", flatDirectionDeg: 90, breaks: { size: "2-2x10", ...corners("4x4", { BK1: [0, 96, 192], BK2: [0, 128, 256, 384], BK3: [0, 128, 256, 384], BK4: [0, 96, 192] }) },
    }),
    ...shaped("s635-dutch-hip", ids.dutchHip, 1200, { form: "dutch_hip", directionDeg: 90, rise: 0.5, gabletMm: 6 * FT }, 96 + plumb(7.25, 0.5) - 2, {
      hipSize: "2x10", ridge: "beam", ridgeSize: "3-2x12", ridgePosts: post("6x6", 3, 168, 333), breaks: { size: "2-2x10", ...post("4x4", 0, 72, 144) },
    }),
  ];
}

/** The floor's stated framing; without the rim and the opening's edges stated, it is refused and framed square. */
export function curvedFloorValues(stated = true): Record<string, string | number | null> {
  return ok(floorSettingValues({
    floorId: "s636-curved-floor", joistSize: "2x10", spacingMm: 16 * IN, directionDeg: 0, supports: ["s636-west", "s636-east"], headerPlies: 2, trimmerPlies: 2, cantilevers: { "s636-east": 3 * FT },
    ...(stated ? { curvedRim: true, openings: { hole1: { follow: true } } } : {}),
  }));
}

const RAMP = 1 / 12;
function floors(): Command[] {
  const arc = Array.from({ length: 13 }, (_, i): P => { const a = Math.asin(0.6) * (i / 6 - 1); return [96 + 120 * Math.cos(a), 72 + 120 * Math.sin(a)]; });
  const Y = 480;
  const low = 40 + plumb(9.25, RAMP) - 0.25;
  return [
    wall("s636-west", [2.75, Y], [2.75, Y + 144], 134), wall("s636-east", [189.25, Y], [189.25, Y + 144], 134),
    {
      type: "create_element", elementId: "s636-curved-floor", levelId: "L2", kind: "slab", size: { thicknessMm: 0.75 * IN }, values: { mark: "S636 CURVED" },
      placement: { kind: "area", outline: [at(0, Y), ...arc.map(([x, y]) => at(x, Y + y)), at(0, Y + 144)], holes: [[at(48, Y + 36), at(108, Y + 36), at(108, Y + 108), at(72, Y + 108)]] },
    } as Command,
    set(ids.curved, FLOOR_FRAMING_CATEGORY, FLOOR_FRAMING_CLASS, [108, Y + 72], [216, 144], present(curvedFloorValues()), 0, "L2"),
    wall("s636-low", [360, Y + 1.75], [552, Y + 1.75], 40, 3.5), wall("s636-high", [360, Y + 142.25], [552, Y + 142.25], 40 + RAMP * 140.5, 3.5),
    {
      type: "create_element", elementId: "s636-ramp-floor", levelId: "L1", kind: "slab", size: { thicknessMm: 0.75 * IN }, baseOffsetMm: (low + 0.75) * IN, values: { mark: "S636 RAMP" },
      placement: { kind: "area", outline: [at(360, Y), at(552, Y), at(552, Y + 144), at(360, Y + 144)], slope: { directionDeg: 90, rise: RAMP } },
    } as Command,
    set(ids.ramp, ROOF_FRAMING_CATEGORY, ROOF_FRAMING_CLASS, [456, Y + 72], [192, 144], present(ok(roofSettingValues({ roofId: "s636-ramp-floor", rafterSize: "2x10", spacingMm: 16 * IN, supports: ["s636-low", "s636-high"] })))),
  ];
}

const RISE = 0.25;
const SHED = 840;
const DEPTH = plumb(9.25, RISE);
const BASE = 96 + DEPTH - 1.5 - RISE * 12;
const under = (y: number) => BASE + RISE * (y + 12);
function shed(): Command[] {
  const footing = (n: number, y: number): Command => ({
    type: "create_element", elementId: `s637-f${n}`, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: at(96, SHED + y), rotationDeg: 0 },
    size: { widthMm: Math.round(216 * IN), depthMm: Math.round(20 * IN) }, values: { "struct.footing_thickness_mm": Math.round(10 * IN), mark: `F${n}` },
  } as Command);
  const cheek = { kind: "line", levelId: "L1", start: at(48.75, SHED + 62), end: at(48.75, SHED + 110), startOffsetMm: (under(62) + 0.5) * IN, endOffsetMm: (under(110) + 0.5) * IN, lateral: "center", vertical: "bottom" };
  return [
    wall("s637-front", [0, SHED + 1.75], [192, SHED + 1.75], 96, 3.5), wall("s637-back", [0, SHED + 142.25], [192, SHED + 142.25], under(140.5) - DEPTH + 1.5, 3.5),
    footing(1, 1.75), footing(2, 142.25),
    {
      type: "create_element", elementId: "s637-roof", kind: "architecture.roof", levelId: "L1", placement: { kind: "area", outline: [at(0, SHED - 12), at(192, SHED - 12), at(192, SHED + 144), at(0, SHED + 144)] }, size: { thicknessMm: 0.5 * IN },
      values: { "architecture.roof_form": "shed", "architecture.slope_direction_deg": 90, "architecture.slope_rise": RISE, "architecture.base_offset_mm": Math.round(BASE * IN * 1000) / 1000, mark: "S637 SHED" },
    } as Command,
    set(ids.roof, ROOF_FRAMING_CATEGORY, ROOF_FRAMING_CLASS, [96, SHED + 66], [192, 156], present(ok(roofSettingValues({ roofId: "s637-roof", rafterSize: "2x10", spacingMm: 16 * IN, supports: ["s637-front", "s637-back"] })))),
    // The side wall's top follows the rafters' underside.
    {
      type: "create_element", elementId: "s637-side", levelId: "L1", kind: "wall", placement: { kind: "line", start: at(1.75, SHED + 3.5), end: at(1.75, SHED + 140.5) }, size: { thicknessMm: 3.5 * IN },
      topSurface: { to: "roof", elementId: "s637-roof", offsetMm: -DEPTH * IN },
    } as Command,
    { type: "create_hosted", elementId: "s637-w1", kind: "opening", openingType: "window", hostId: "s637-side", s: 8 * FT, side: 1, mark: "W1", size: { widthMm: 3 * FT, heightMm: 4 * FT }, values: { [OPENING_SILL_KEY]: 36 * IN } } as Command,
    set(ids.wall, WALL_FRAMING_CATEGORY, WALL_FRAMING_CLASS, [1.75, SHED + 72], [137, 3.5], {
      [FRAMING_KEYS.wall]: "s637-side", [FRAMING_KEYS.studSize]: "2x4", [FRAMING_KEYS.studSpacing]: 16 * IN, [FRAMING_KEYS.topPlates]: 2, [FRAMING_KEYS.bearing]: "non_bearing", [FRAMING_KEYS.headerSize]: "2-2x6", [FRAMING_KEYS.jacksPerSide]: 1,
    }, 90),
    // A dormer's face across the rafters, and its cheek up the slope from it.
    wall(ids.face, [48.75, SHED + 60], [128.75, SHED + 60], 48, 3.5, { baseOffsetMm: (under(60) + 0.5) * IN }), wall(ids.cheek, [48.75, SHED + 62], [48.75, SHED + 110], 36, 3.5),
    { type: "set_element_placement", elementId: ids.cheek, placement: cheek } as Command,
    set(ids.transfer, GRAVITY_TRANSFER_CATEGORY, GRAVITY_TRANSFER_CLASS, [-24, SHED - 24], [12, 12], present(ok(transferSettingValues({
      framing: [ids.roof], roofLoads: { dead: { psf: 15, source: "Synthetic roof dead load" }, snow: { psf: 25, source: "Synthetic roof snow" } },
      added: [
        { id: "dormer face", on: ids.face, case: "dead", plf: 60, source: "Synthetic" }, { id: "dormer cheek", on: ids.cheek, case: "dead", plf: 40, source: "Synthetic" },
        { id: "chimney", on: ids.roof, case: "dead", lb: 600, x_mm: at(160, 0).x, y_mm: at(0, SHED + 100).y, source: "Synthetic" },
      ],
    })))),
  ];
}

export function showcaseComplexFraming(): readonly Command[] {
  const parts = [[ROOF_SHAPES_GROUP, "S-635 Roof Shapes", roofs()], [SHAPED_FLOORS_GROUP, "S-636 Shaped Floors", floors()], [RAKED_WALL_GROUP, "S-637 Raked Wall and Dormer Loads", shed()]] as const;
  return parts.flatMap(([groupId, name, commands]): Command[] => [
    ...commands,
    { type: "create_group", groupId, name, description: `Synthetic framing shown only on ${name.slice(0, 5)}.`, defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId, ids: [...new Set(commands.flatMap((c) => ("elementId" in c ? [c.elementId as string] : [])))] },
  ]);
}

export function showcaseComplexFramingSheets(): readonly Command[] {
  const show = (groupId: string) => ({ groupDisplay: { [groupId]: "show" as const }, discipline: "structure" });
  const plan = (viewId: string, name: string, groupId: string, level: string, scale: number, min: P, max: P, extra: Record<string, unknown> = {}): Command =>
    ({ type: "create_view", viewId, name, viewType: "floor_plan", crop: { min: at(...min), max: at(...max) }, props: { ...show(groupId), level, scale, detailLevel: "medium", ...extra } } as Command);
  const threeD = (viewId: string, name: string, groupId: string, scale: number, min: P, max: P, topFt: number): Command[] => [
    { type: "create_view", viewId, name, viewType: "three_d", crop: { min: at(...min), max: at(...max) }, props: { ...show(groupId), scale } } as Command,
    { type: "set_3d_crop_box", viewId, box: { center: { ...at((min[0] + max[0]) / 2, (min[1] + max[1]) / 2), z: (topFt / 2) * FT }, halfSize: { x: ((max[0] - min[0]) / 2) * IN, y: ((max[1] - min[1]) / 2) * IN, z: (topFt / 2 + 1) * FT }, rotationDeg: 0 } },
  ];
  const sheet = (sheetId: string, number: string, name: string, sortOrder: number): Command => ({ type: "create_sheet", sheetId, number, name, discipline: "structure", group: "Structural", sortOrder });
  const port = (sheetId: string, viewId: string, x: number, y: number): Command => ({ type: "place_viewport", viewportId: viewId.replace("view-", "vp-"), sheetId, viewId, center: { x, y } });
  const block = (itemId: string, sheetId: string, x: number, y: number, subjectId: string, title: string, template: string, options: Record<string, unknown> = {}): Command =>
    ({ type: "add_field_block", itemId, sheetId, at: { x, y }, textSize: 1.5, block: { template: title, subjectId, title, calc: { template, options } } } as Command);
  const note = (itemId: string, sheetId: string, x: number, y: number, width: number, title: string, lines: readonly string[]): Command => ({
    type: "create_text_note", itemId, ownerId: sheetId, at: { x, y }, width, textSize: 2.1, paragraphs: [{ runs: [{ text: title, bold: true }] }, ...lines.map((text) => ({ runs: [{ text }] }))],
  } as Command);
  const [A, B, C] = [ROOF_SHAPES_SHEET, SHAPED_FLOORS_SHEET, RAKED_WALL_SHEET];
  return [
    plan("view-s635-gambrel", "Gambrel Roof Framing", ROOF_SHAPES_GROUP, "Level 1", 96, [-24, -24], [504, 312]),
    plan("view-s635-mansard", "Mansard Roof Framing, Flat Top", ROOF_SHAPES_GROUP, "Level 1", 96, [576, -24], [1104, 312]),
    plan("view-s635-dutch-hip", "Dutch Hip Roof Framing", ROOF_SHAPES_GROUP, "Level 1", 96, [1176, -24], [1704, 312]),
    ...threeD("view-s635-gambrel-3d", "Gambrel, 3D", ROOF_SHAPES_GROUP, 96, [-24, -24], [504, 312], 24),
    ...threeD("view-s635-mansard-3d", "Mansard, 3D", ROOF_SHAPES_GROUP, 96, [576, -24], [1104, 312], 20),
    ...threeD("view-s635-dutch-hip-3d", "Dutch Hip, 3D", ROOF_SHAPES_GROUP, 96, [1176, -24], [1704, 312], 18),
    sheet(A, "S-635", "GAMBREL, MANSARD AND DUTCH HIP FRAMING", 367.9999984),
    port(A, "view-s635-gambrel", 95, 95), port(A, "view-s635-mansard", 95, 260), port(A, "view-s635-dutch-hip", 95, 425),
    port(A, "view-s635-gambrel-3d", 250, 95), port(A, "view-s635-mansard-3d", 250, 260), port(A, "view-s635-dutch-hip-3d", 250, 425),
    block("calc-s635-gambrel", A, 336, 24, ids.gambrel, "GAMBREL (LAYOUT, NOT A DESIGN)", ROOF_FRAMING_SHEET_ID),
    block("calc-s635-mansard", A, 490, 24, ids.mansard, "MANSARD (LAYOUT, NOT A DESIGN)", ROOF_FRAMING_SHEET_ID),
    block("calc-s635-dutch-hip", A, 644, 24, ids.dutchHip, "DUTCH HIP (LAYOUT, NOT A DESIGN)", ROOF_FRAMING_SHEET_ID),
    note("note-s635-basis", A, 336, 400, 300, "ROOFS OF MORE THAN ONE PITCH", [
      "1. WHERE THE PITCH CHANGES, BOTH SETS OF RAFTERS BEAR ON A BEAM ON POSTS. THE BEAM AND ITS POSTS ARE STATED; A BREAK WITH NOTHING UNDER IT IS AN ERROR.",
      "2. THE MANSARD'S FLAT TOP IS JOISTS IN THE DIRECTION STATED. DRAINAGE ON IT IS NOT CHECKED HERE.",
      "3. THE DUTCH HIP'S END PLANES STOP ON A BEAM UNDER EACH GABLET. THE GABLET'S OWN STUDS ARE NOT DRAWN.",
      "SYNTHETIC. NOTHING IS SIZED. NOT FOR CONSTRUCTION.",
    ]),
    plan("view-s636-curved", "Curved Floor Framing Plan", SHAPED_FLOORS_GROUP, "Level 2", 32, [-24, 456], [252, 648], { detailLevel: "fine" }),
    plan("view-s636-ramp", "Sloped Floor Framing Plan", SHAPED_FLOORS_GROUP, "Level 1", 32, [336, 456], [576, 648]),
    ...threeD("view-s636-3d", "Curved and Sloped Floors, 3D", SHAPED_FLOORS_GROUP, 64, [-24, 456], [576, 648], 13),
    sheet(B, "S-636", "CURVED AND SLOPED FLOOR FRAMING", 367.9999985),
    port(B, "view-s636-curved", 160, 110), port(B, "view-s636-ramp", 150, 300), port(B, "view-s636-3d", 160, 460),
    block("calc-s636-curved", B, 340, 24, ids.curved, "CURVED FLOOR (LAYOUT, NOT A DESIGN)", FLOOR_FRAMING_SHEET_ID),
    block("calc-s636-ramp", B, 580, 24, ids.ramp, "SLOPED FLOOR (LAYOUT, NOT A DESIGN)", ROOF_FRAMING_SHEET_ID),
    note("note-s636-basis", B, 580, 130, 210, "FLOORS THAT AREN'T SQUARE", [
      "1. THE CURVED RIM IS CUT IN THE EDGE'S OWN STRAIGHT PIECES, AS STATED. EACH JOIST IS CUT TO THE PIECE IN FRONT OF IT. HOW THE PIECES ARE SPLICED IS NOT SHOWN.",
      "2. THE STAIR'S ANGLED EDGE HAS ITS OWN HEADER, HUNG IN THE SQUARE FRAME ROUND THE OPENING, WITH SHORT JOISTS TO IT.",
      "3. THE SLOPED FLOOR IS A PLANE OF RAFTERS. THE LOADS ON IT ARE THE FLOOR'S.",
      "SYNTHETIC. NOTHING IS SIZED. NOT FOR CONSTRUCTION.",
    ]),
    { type: "create_view", viewId: "view-s637-side", name: "Raked Side Wall Framing", viewType: "section", crop: { min: { x: -1 * FT, y: -1 * FT }, max: { x: 14 * FT, y: 15 * FT } }, props: { ...show(RAKED_WALL_GROUP), scale: 32, section: { start: at(8, SHED - 12), end: at(8, SHED + 156), depthMm: 1 * FT, direction: 1 } } } as Command,
    plan("view-s637-plan", "Shed Roof Framing and What Stands on It", RAKED_WALL_GROUP, "Level 1", 48, [-36, SHED - 36], [228, SHED + 168]),
    ...threeD("view-s637-3d", "Raked Wall, Dormer and Rafters, 3D", RAKED_WALL_GROUP, 48, [-24, SHED - 24], [216, SHED + 156], 17),
    sheet(C, "S-637", "RAKED WALL AND LOADS ON A ROOF", 367.9999986),
    port(C, "view-s637-side", 120, 120), port(C, "view-s637-plan", 120, 300), port(C, "view-s637-3d", 120, 460),
    block("calc-s637-path", C, 340, 24, ids.transfer, "ROOF, DORMER AND CHIMNEY TO THE FOOTINGS, BY CASE (NOT A DESIGN)", GRAVITY_TRANSFER_SHEET_ID),
    note("note-s637-basis", C, 580, 24, 210, "WHAT STANDS ON A ROOF", [
      "1. THE SIDE WALL'S PLATES FOLLOW THE RAFTERS' UNDERSIDE AND ITS STUDS ARE BEVELLED TO THEM. HEADERS AND SILLS STAY LEVEL.",
      "2. THE DORMER'S FACE AND CHEEK BEAR ON THE RAFTERS UNDER THEM, EACH AT THE ROOF'S HEIGHT THERE. THE CHIMNEY'S 600 LB IS SHARED BY THE TWO RAFTERS EITHER SIDE.",
      "3. RAFTERS THAT CARRY A WALL ARE NAMED: CHECK THEM FOR IT.",
      "SYNTHETIC. NOTHING IS SIZED. NOT FOR CONSTRUCTION.",
    ]),
  ];
}
