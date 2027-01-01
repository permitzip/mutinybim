// SPDX-License-Identifier: Apache-2.0
import { asElementId, builtinPartType, portInfo, type Command, unitSystemOf, type LengthLabel, type ModelState } from "@permitzip/bim-kernel";
import { RUN_PARTS_GROUP, RUN_PARTS_STORM_SYSTEM } from "./showcase-run-parts";

/**
 * P-168 (#448): two overflow leaders that end above their nozzles. Each joins
 * its nozzle with no height given, so the route drops on its last leg. The
 * table reads the heights and the bends back from the model.
 */
const SHEET = "sheet-p168-nozzle-elevation";
const PLAN = "view-p168-leaders";
const TABLE = "view-p168-table";
/** Kept out of the building's own takeoff, as the P-147 study is. */
export const NOZZLE_ELEVATION_GROUP = "group-p168-leaders";
const GROUP = NOZZLE_ELEVATION_GROUP;
export const NOZZLE_ELEVATION_SHOWCASE_SHEET = SHEET;

const IN = 25.4;
const LEVEL = "L1";
const NOZZLE = "builtin:overflow-downspout-nozzle@1";
const WALL = 250;
const NOZZLE_Z = 300;
/** Beside the parapet on P-147, whose overflow system both leaders belong to. */
const at = (x: number, y: number) => ({ x: 740_000 + x, y: 137_000 + y });
export const NOZZLE_ELEVATION_SHOWCASE = [
  { id: "p168-plumb", mark: "DN-4", x: 1_200, above: 900 },
  { id: "p168-slope", mark: "DN-5", x: 3_600, above: 600, riseStyle: "45" },
] as const;

export function showcaseNozzleElevationParts(): Command[] {
  const entry = builtinPartType(NOZZLE);
  if (!entry) throw new Error(`Showcase P-168 needs ${NOZZLE}`);
  const wall = "p168-parapet-1";
  const pipe = { type: "route_run", levelId: LEVEL, domain: "pipe", insulation: null, size: { shape: "pipe", nominalMm: 4 * IN, material: "cast_iron" }, system: { id: RUN_PARTS_STORM_SYSTEM, kind: "storm", name: "Overflow storm (P-147)" } } as const;
  return [
    { type: "create_elements", idPrefix: "p168-parapet", levelId: LEVEL, points: [at(0, 0), at(4_800, 0)], kind: "wall", size: { thicknessMm: WALL, heightMm: 1_400 } },
    ...NOZZLE_ELEVATION_SHOWCASE.flatMap((n): Command[] => {
      const hole = 4 * IN + 12;
      return [
        { type: "place_part", partId: n.id, typeId: NOZZLE, partType: entry.definition, levelId: LEVEL, position: at(n.x, WALL / 2), offsetMm: NOZZLE_Z, rotationDeg: 0, mark: n.mark, values: { wall_depth: WALL }, host: { kind: "wall_face", elementId: wall, stationMm: n.x, side: 1 } },
        { type: "create_hosted", elementId: `${n.id}-opening`, kind: "opening", hostId: wall, s: n.x, side: 1, openingType: "opening", values: { "opening.shape": "round", "opening.sill_mm": NOZZLE_Z - hole / 2 }, size: { heightMm: hole, widthMm: hole } },
        { ...pipe, idPrefix: `${n.id}-leader`, elevationMm: NOZZLE_Z + n.above, slopeInPerFt: 0.125, points: [at(n.x, -4_200), at(n.x, -2_900)] },
        // No height anywhere: the route makes the change itself, just before the nozzle.
        { ...pipe, idPrefix: `${n.id}-join`, from: { kind: "run_end", elementId: `${n.id}-leader-s1`, port: "end" }, to: { kind: "part", partId: asElementId(n.id), connectorId: "in" }, ...("riseStyle" in n ? { riseStyle: n.riseStyle } : {}), points: [at(n.x, -2_900), at(n.x, -WALL / 2)] },
      ];
    }),
  ];
}

const COLUMNS = [
  { key: "mark", label: "NOZZLE" }, { key: "leader", label: "LEADER ENDS AT" }, { key: "nozzle", label: "NOZZLE PORT AT" },
  { key: "bends", label: "BENDS" }, { key: "joined", label: "JOINED" },
];

/** What each leader does, read back from the model. */
export function showcaseNozzleElevationRows(model: ModelState) {
  const height = (mm: number): LengthLabel => ({ kind: "length", format: "size", mm, units: unitSystemOf(model), prefix: "", suffix: "" });
  return NOZZLE_ELEVATION_SHOWCASE.map(({ id, mark }) => {
    const leader = model.elements[`${id}-leader-s1`];
    const port = portInfo(model.elements, { elementId: asElementId(id), port: "in" });
    if (leader?.kind !== "run_segment" || !port) throw new Error(`Showcase P-168: ${id} is missing`);
    const bends = Object.values(model.elements).flatMap((e) => (e.kind === "run_fitting" && e.id.startsWith(`${id}-join`) ? [e.family] : []));
    const part = model.elements[id];
    const linked = part?.kind === "part" ? model.elements[part.links?.in?.elementId ?? ""] : undefined;
    return {
      mark, leader: height(leader.end.z), nozzle: height(port.position.z),
      bends: bends.every((f) => f === "dwv.eighth_bend") ? `${bends.length} at 45°` : `${bends.length} at 90°`,
      joined: linked?.id.startsWith(`${id}-join`) ? "Yes" : "No",
    };
  });
}

/** The plan, the elevation, the table and sheet P-168. Run after `showcaseNozzleElevationParts`. */
export function showcaseNozzleElevationSheet(model: ModelState): Command[] {
  const ids = Object.values(model.elements).filter((e) => e.id.startsWith("p168-") && (e.kind === "run_segment" || e.kind === "run_fitting" || e.kind === "part" || e.kind === "wall" || e.kind === "opening")).map((e) => e.id);
  const table = "Leaders joined to lower nozzles";
  const show = { [GROUP]: "show", [RUN_PARTS_GROUP]: "hide" } as const;
  return [
    { type: "create_group", groupId: GROUP, name: "Leaders on P-168", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: GROUP },
    { type: "create_sheet", sheetId: SHEET, number: "P-168", name: "ROOF LEADER DROPS", discipline: "plumbing", group: "Plumbing", sortOrder: 768, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_view", viewId: PLAN, name: "Leaders to lower nozzles", viewType: "floor_plan", crop: { min: at(-300, -4_500), max: at(5_100, 700) },
      props: { level: "Level 1", discipline: "plumbing", scale: 48, viewDepthMm: 3_500, showLineCodes: true, detailLevel: "fine", groupDisplay: show },
    },
    // A cut along each leader, looking across it.
    ...NOZZLE_ELEVATION_SHOWCASE.map((n): Command => ({
      type: "create_view", viewId: `view-${n.id}-section`, name: `${n.mark}: ${"riseStyle" in n ? "a 45° drop" : "a plumb drop"}`, viewType: "section", crop: { min: { x: 0, y: 0 }, max: { x: 5_000, y: 1_700 } },
      props: {
        level: "Level 1", discipline: "plumbing", scale: 32, detailLevel: "fine", groupDisplay: show,
        section: { start: at(n.x - 200, -4_400), end: at(n.x - 200, 600), depthMm: 600, direction: -1, referencingViewId: PLAN, showInDisciplines: [] },
      },
    })),
    {
      type: "create_view", viewId: TABLE, name: table, viewType: "schedule",
      props: {
        discipline: "plumbing",
        scheduleV2: {
          name: table, source: { kind: "static", columns: COLUMNS.map((c) => ({ ...c })), rows: showcaseNozzleElevationRows(model) },
          columns: COLUMNS.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label, widthMm: 36 })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true, presentation: { kind: "list" }, display: { textSizeMm: 2.4, emptyText: "—" },
        },
      },
    },
    {
      type: "create_text_note", itemId: "note-p168-nozzle-elevation", ownerId: SHEET, at: { x: 19, y: 19 }, width: 318, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: A LEADER THAT ENDS ABOVE ITS NOZZLE", bold: true }] },
        { runs: [{ text: "Each leader joins its nozzle with no height given. The route stays up, then drops on its last leg just before the nozzle: straight down for DN-4, at 45° for DN-5. A drain is never taken uphill, and a leg with no room for the bends is refused with the reason." }] },
        { runs: [{ text: "Script: routes.along(ctx, { from: routes.atRunEnd(leader, \"end\"), to: nozzle.leader, points }). See the leader-to-lower-nozzle example. Not checked: flow, overflow height, flashing." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-p168-plan", sheetId: SHEET, viewId: PLAN, center: { x: 100, y: 122 }, scale: 48 },
    ...NOZZLE_ELEVATION_SHOWCASE.map((n, i): Command => ({ type: "place_viewport", viewportId: `vp-${n.id}-section`, sheetId: SHEET, viewId: `view-${n.id}-section`, center: { x: 262, y: 88 + i * 72 }, scale: 32 })),
    { type: "place_viewport", viewportId: "vp-p168-table", sheetId: SHEET, viewId: TABLE, center: { x: 180, y: 224 }, title: "none" },
  ];
}
