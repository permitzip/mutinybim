// SPDX-License-Identifier: Apache-2.0
import type { Command, Vec2 } from "@permitzip/bim-kernel";
import { CFS_PURLIN_CATEGORY, CFS_PURLIN_CLASS, CFS_PURLIN_SHEET_ID, cfsPurlinValues, type CfsPurlinSettingsInput } from "@permitzip/bim-pack-structural";

/**
 * S-662: Z purlins and girts in cold-formed steel, checked to AISI S100-16 under the record S-631 makes.
 *
 * A 76 ft x 30 ft shed on four frames 25 ft apart has purlins lapped over its inner frames and girts lapped along its
 * low wall. A canopy beside it, on two frames 20 ft apart, has simple spans. Every size, load, strength and source is
 * invented. The frames and columns are there to be borne on: nothing here checks them. North-east of S-661.
 */

const IN = 25.4;
const FT = 304.8;
const SYN = "Synthetic: stated by the engineer for this sheet";
const mm = (v: number): number => Math.round(v * 1000) / 1000;
const at = (xFt: number, yFt: number): Vec2 => ({ x: mm(1_060_000 + xFt * FT), y: mm(900_000 + yFt * FT) });
const SLOPE = 1 / 12;
const PLUMB = 8 * Math.sqrt(1 + SLOPE ** 2);
const BEAM_DEEP = 12.2;
/** Each frame's columns are flush with its ends. The wall stands an 8 in girt outside them, under a 1 ft eave. */
const COLUMN = { section: "W10X33", deepIn: 9.73, wideIn: 7.96 };
const COLUMN_Y = COLUMN.deepIn / 24;
const WALL_Y = -(8 + 1) / 12;
const EAVE = 1;

export const STEEL_PURLIN_GROUP = "group-s662-steel-purlins";
export const STEEL_PURLIN_SHEET = "sheet-s662-steel-purlins";
export const STEEL_PURLIN_VIEWS = ["view-s662-plan", "view-s662-section", "view-s662-3d", "view-s662-lap"] as const;
export const STEEL_PURLINS = {
  shed: { roof: "s662-roof", purlins: "s662-purlins", wall: "s662-wall", girts: "s662-girts", frames: [0, 25, 50, 75], deepFt: 30, eaveIn: 180 },
  canopy: { roof: "s662-canopy", purlins: "s662-canopy-purlins", frames: [90, 110], deepFt: 20, eaveIn: 150 },
} as const;
type Plan = { readonly frames: readonly number[]; readonly deepFt: number; readonly eaveIn: number };
const beams = (roof: string, p: Plan) => p.frames.map((x, k) => ({ id: `${roof}-frame-${k + 1}`, x }));
const columns = (roof: string, p: Plan) => p.frames.flatMap((x, k) => [{ id: `${roof}-column-${k + 1}a`, x, y: COLUMN_Y }, { id: `${roof}-column-${k + 1}b`, x, y: p.deepFt - COLUMN_Y }]);
/** The frames, columns and footings, which other sheets leave out of the building's own. */
export const STEEL_PURLIN_SUPPORTS: readonly string[] = [STEEL_PURLINS.shed, STEEL_PURLINS.canopy].flatMap((p) => [...beams(p.roof, p).map((b) => b.id), ...columns(p.roof, p).flatMap((c) => [c.id, `${c.id}-footing`])]);
const [SHED, CANOPY] = [STEEL_PURLINS.shed, STEEL_PURLINS.canopy];

const zee = (name: string, thicknessIn: number) => ({ name, depthIn: 8, topFlangeIn: 2.75, bottomFlangeIn: 2.75, lipIn: 0.95, lipAngleDeg: 50, thicknessIn, radiusIn: 0.1875, source: "Synthetic size" });
const LAP = { leftFt: 2, rightFt: 2, bolt: { type: "A307", diameterIn: 0.5, holes: "slotted_in_lap", washers: "both_sides" }, boltsEachEnd: 2, flangeBolts: 2, nested: true, source: "Synthetic lap detail" } as const;
type Design = NonNullable<CfsPurlinSettingsInput["design"]>;
const DESIGN: Design = {
  method: "ASD", fyKsi: 55, fuKsi: 70, materialSource: "Synthetic: Grade 55 steel as stated", loadOffWebIn: 0.9,
  support: { on: "flange", bearingIn: 5, fastened: true, upLb: 4000, source: "Synthetic clip and bolts", heldBy: "Synthetic antiroll clip at every frame" },
  loads: { edition: "2022", deadPsf: 2, selfWeight: "added", roofLivePsf: 16, windSuctionPsf: 18, notActing: { S: "Synthetic: no snow here", W: "Synthetic: this roof is only lifted" }, source: SYN },
  restraint: {
    panel: { basis: "tested", source: "Synthetic panel test", sidewaysPlf: 150, anchorage: "Synthetic eave strut", holdsTwist: true },
    throughFastened: { panelDepthIn: 1.25, panelThicknessIn: 0.0236, panelFyKsi: 80, ribSpacingIn: 12, insulationIn: 0, fastener: "no_12_screw_or_larger", washerIn: 0.5, standoff: false, spacingIn: 12, centered: true, source: "Synthetic roof detail" },
    inflection: { source: "Synthetic design basis" },
    bridging: { perSpan: 2, kind: "bridging", eachFlangeLb: 500, basis: "calculated", source: "Synthetic bridging", anchorage: "Synthetic eave strut", holes: "none", plf: 1.2 },
  },
  panelScrews: { elsewhere: "Synthetic panel maker" }, service: [{ name: "roof live", factors: { Lr: 1 }, spanOver: 150, source: "Synthetic limit" }],
};
export const STEEL_PURLIN_SETS: Readonly<Record<string, CfsPurlinSettingsInput>> = {
  [SHED.purlins]: { hostId: SHED.roof, layout: { supports: beams(SHED.roof, SHED).map((b) => b.id), sections: [zee("8Z2.75x085", 0.085)], spacingMm: 5 * FT, lowEdgeMm: 1.5 * FT, highEdgeMm: 0.5 * FT, joints: LAP, coating: "G60" }, design: DESIGN },
  [CANOPY.purlins]: { hostId: CANOPY.roof, layout: { supports: beams(CANOPY.roof, CANOPY).map((b) => b.id), sections: [zee("8Z2.75x070", 0.07)], spacingMm: 5 * FT, lowEdgeMm: 1.5 * FT, highEdgeMm: 0.5 * FT, joints: "meet", coating: "G60" }, design: DESIGN },
  [SHED.girts]: {
    hostId: SHED.wall, layout: { supports: columns(SHED.roof, SHED).filter((c) => c.id.endsWith("a")).map((c) => c.id), sections: [zee("8Z2.75x085", 0.085)], spacingMm: 5 * FT, lowEdgeMm: 3 * FT, highEdgeMm: 1 * FT, joints: LAP, coating: "G60" },
    design: { ...DESIGN, edges: { low: "Synthetic base angle on the slab" }, loads: { edition: "2022", deadPsf: 2, selfWeight: "added", windPressurePsf: 16, windSuctionPsf: 18, source: SYN }, service: [{ name: "wind", factors: { W: 0.42 }, spanOver: 90, source: "Synthetic limit" }] },
  },
};

/** Two roofs, the frames and columns under them, one wall, and what is laid on each. */
export function showcaseSteelPurlins(): readonly Command[] {
  const shed = (roof: string, p: Plan, mark: string): Command[] => {
    const top = (y: number) => mm((p.eaveIn + SLOPE * (y + EAVE) * 12 - PLUMB) * IN);
    const [x0, x1] = [(p.frames[0] ?? 0) - 0.5, (p.frames[p.frames.length - 1] ?? 0) + 0.5];
    return [
      ...columns(roof, p).map((c): Command => ({ type: "create_element", elementId: c.id, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(c.x, c.y), rotationDeg: 0 }, size: { widthMm: mm(COLUMN.wideIn * IN), depthMm: mm(COLUMN.deepIn * IN), heightMm: mm(top(c.y) - (BEAM_DEEP + 0.5) * IN) }, values: { "struct.section": COLUMN.section } } as Command)),
      ...columns(roof, p).map((c, k): Command => ({ type: "create_element", elementId: `${c.id}-footing`, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing", placement: { kind: "point", position: at(c.x, c.y), rotationDeg: 0 }, size: { widthMm: 3 * FT, depthMm: 3 * FT }, values: { "struct.footing_thickness_mm": 254, mark: `${mark.slice(5, 6)}F${k + 1}` } } as Command)),
      ...beams(roof, p).map((b): Command => ({ type: "create_element", elementId: b.id, levelId: "L1", kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: at(b.x, 0), end: at(b.x, p.deepFt) }, baseOffsetMm: top(0), endOffsetMm: top(p.deepFt), values: { "struct.section": "W12X26" } } as Command)),
      { type: "create_element", elementId: roof, kind: "architecture.roof", levelId: "L1", placement: { kind: "area", outline: [at(x0, -EAVE), at(x1, -EAVE), at(x1, p.deepFt), at(x0, p.deepFt)] }, size: { thicknessMm: 1.5 * IN },
        values: { "architecture.roof_form": "shed", "architecture.slope_rise": SLOPE, "architecture.slope_direction_deg": 90, "architecture.base_offset_mm": p.eaveIn * IN, mark } } as Command,
    ];
  };
  const set = (elementId: string, position: Vec2): Command => {
    const input = STEEL_PURLIN_SETS[elementId];
    const out = input ? cfsPurlinValues(input) : { refused: "it has no settings" };
    if ("refused" in out) throw new Error(`${elementId}: ${out.refused}`);
    return { type: "create_element", elementId, levelId: "L1", kind: "component", category: CFS_PURLIN_CATEGORY, classId: CFS_PURLIN_CLASS, placement: { kind: "point", position, rotationDeg: 0 }, size: { widthMm: 300, depthMm: 300 }, values: Object.fromEntries(Object.entries(out.values).filter((e): e is [string, string] => e[1] !== null)) } as Command;
  };
  return [
    ...shed(SHED.roof, SHED, "S662 SHED"), ...shed(CANOPY.roof, CANOPY, "S662 CANOPY"),
    { type: "create_element", elementId: SHED.wall, levelId: "L1", kind: "wall", placement: { kind: "line", start: at(0, WALL_Y), end: at(75, WALL_Y) }, size: { thicknessMm: 2 * IN, heightMm: 14 * FT } } as Command,
    set(SHED.purlins, at(37.5, 15)), set(CANOPY.purlins, at(100, 10)), set(SHED.girts, at(37.5, 1)),
  ];
}

/** A plan, a section across the purlins, a lap, a 3D view, and a schedule for each set. */
export function showcaseSteelPurlinsSheet(): readonly Command[] {
  const [plan, section, threeD, lap] = STEEL_PURLIN_VIEWS;
  const show = { groupDisplay: { [STEEL_PURLIN_GROUP]: "show" as const }, discipline: "structure" as const };
  const covers = [SHED.roof, CANOPY.roof, SHED.wall];
  const crop = { min: at(-4, -4), max: at(114, 34) };
  const [start, end] = [at(12, 33), at(12, -3)];
  const put = (viewId: string, x: number, y: number): Command => ({ type: "place_viewport", viewportId: viewId.replace("view-", "vp-"), sheetId: STEEL_PURLIN_SHEET, viewId, center: { x, y } });
  const schedule = (itemId: string, subjectId: string, title: string, x: number, y: number): Command => ({ type: "add_field_block", itemId, sheetId: STEEL_PURLIN_SHEET, at: { x, y }, textSize: 1.4, block: { template: title, subjectId, title, calc: { template: CFS_PURLIN_SHEET_ID } } } as Command);
  const ids = [SHED, CANOPY].flatMap((p) => [p.roof, p.purlins, ...beams(p.roof, p).map((b) => b.id), ...columns(p.roof, p).flatMap((c) => [c.id, `${c.id}-footing`])]);
  return [
    { type: "create_group", groupId: STEEL_PURLIN_GROUP, name: "S-662 Purlins and Girts", description: "Two synthetic steel roofs with Z purlins, and a wall with Z girts; shown only on S-662.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId: STEEL_PURLIN_GROUP, ids: [...ids, SHED.wall, SHED.girts] },
    { type: "create_view", viewId: plan, name: "Purlin and Girt Framing", viewType: "floor_plan", crop, props: { ...show, level: "Level 1", scale: 128, detailLevel: "fine", hiddenElementIds: covers } } as Command,
    { type: "create_view", viewId: section, name: "Section Across the Purlins", viewType: "section", crop: { min: { x: 0, y: -1 * FT }, max: { x: 36 * FT, y: 20 * FT } }, props: { ...show, scale: 48, detailLevel: "fine", hiddenElementIds: ["L1_CLG", "L2"], section: { start, end, depthMm: 12 * FT, direction: -1, referencingViewId: plan } } } as Command,
    // Along the third purlin, looking up the slope, at the second frame.
    { type: "create_view", viewId: lap, name: "Purlins Lapped Over a Frame", viewType: "section", crop: { min: { x: 0, y: 14.25 * FT }, max: { x: 7 * FT, y: 16.5 * FT } }, props: { ...show, scale: 16, detailLevel: "fine", section: { start: at(21.5, 9.2), end: at(28.5, 9.2), depthMm: 1.5 * FT, direction: 1, referencingViewId: plan } } } as Command,
    { type: "create_view", viewId: threeD, name: "Purlins and Girts, 3D", viewType: "three_d", crop, props: { ...show, scale: 128, hiddenElementIds: covers } } as Command,
    { type: "set_3d_crop_box", viewId: threeD, box: { center: { ...at(55, 15), z: 9 * FT }, halfSize: { x: 60 * FT, y: 19 * FT, z: 11 * FT }, rotationDeg: 0 } } as Command,
    { type: "create_sheet", sheetId: STEEL_PURLIN_SHEET, number: "S-662", name: "Z PURLINS AND GIRTS", discipline: "structure", group: "Structural", sortOrder: 367.99999915 } as Command,
    put(plan, 165, 95), put(section, 133, 245), put(threeD, 165, 430), put(lap, 385, 470),
    schedule("calc-s662-lapped", SHED.purlins, "PURLINS LAPPED OVER THE FRAMES (SYNTHETIC)", 302, 24),
    schedule("calc-s662-simple", CANOPY.purlins, "PURLINS ON SIMPLE SPANS (SYNTHETIC)", 466, 24),
    schedule("calc-s662-girts", SHED.girts, "GIRTS LAPPED OVER THE COLUMNS (SYNTHETIC)", 630, 24),
    {
      type: "create_text_note", itemId: "note-s662-basis", ownerId: STEEL_PURLIN_SHEET, at: { x: 540, y: 420 }, width: 230, textSize: 2.4, paragraphs: [{ runs: [{ text: "Z PURLINS AND GIRTS", bold: true }] }, ...[
        "1. WHERE TWO ZS LAP THEY ARE NOT ONE SECTION TWICE AS STIFF. EACH TAKES A SHARE OF THE MOMENT AND IS CHECKED ALONE, AND THE BOLTS TAKE WHAT STATICS PUTS ON THEM. HOW STIFF A LAP IS HAS NOT BEEN PROVEN AND ITS BOLT HOLES ARE NOT WORKED OUT, SO THE LAPPED PURLINS AND GIRTS ARE PROVISIONAL AND STAY OPEN. NO REASON GIVEN FOR THEM MAKES THEM ACCEPTED.",
        "2. ROOF LOAD PRESSES THE TOP FLANGE BETWEEN FRAMES. WIND THAT LIFTS THE ROOF PRESSES THE FREE FLANGE BELOW. BOTH ARE CHECKED IN EVERY SPAN, WITH THE WIND ON EVERY MIX OF JOINED SPANS. OFF ONE SPAN AND ON THE NEXT GOVERNS THE GIRTS.",
        "3. THE PANEL, BRIDGING AND CLIPS COUNT ONLY BECAUSE THEIR STRENGTH IS STATED, WITH WHERE IT COMES FROM.",
        "4. A LAP UNDER 1.5 DEPTHS EACH SIDE, OR ANY OTHER THE PUBLISHED TESTS DON'T STAND FOR, GETS NO MOMENT AND NO STRENGTH.",
        "5. FRAMES, COLUMNS, FOOTINGS, THE ROOF AS A DIAPHRAGM AND ITS ANCHORAGE AGAINST ROLLING ARE NOT CHECKED HERE.",
        "SYNTHETIC LOADS AND STRENGTHS. NOT FOR CONSTRUCTION.",
      ].map((text) => ({ runs: [{ text }] }))],
    } as Command,
  ];
}
