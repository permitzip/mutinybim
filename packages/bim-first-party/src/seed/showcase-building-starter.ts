// SPDX-License-Identifier: Apache-2.0
import { pinSpaceUse, pinnedUseForCommand } from "@permitzip/bim-calc";
import { builtinFormTemplate, type Command } from "@permitzip/bim-kernel";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { encodeStarterStamp, STARTER_TRACE_KEY, type StarterRuleSource, type StarterStampField } from "@permitzip/bim-pack-architecture";

/**
 * A-1120: a building-type starter and its rule trace (#2264). A four-bay
 * warehouse far outside the campus, as the warehouse-bay-starter example
 * builds it with clearHeight 34 ft (the one value the person gave),
 * originX/originY -2300 ft and prefix "a1120": the same commands, the same
 * ids and the same stamps, which a test holds to the example's own run.
 *
 * The sheet's schedule (`architecture.starter_trace`) is read from the
 * stamps and the elements each time it is drawn, so editing a wall's height
 * moves it from AS WRITTEN to CHANGED and undo moves it back.
 */
const FT = 304.8;
const IN = 25.4;
export const BUILDING_STARTER_PREFIX = "a1120";
/** The corner, ft east and north: the example's originX and originY. */
export const BUILDING_STARTER_ORIGIN_FT = -2300;
export const BUILDING_STARTER_BAYS = 4;
/** The one value the person gave: clear height, ft (the firm's rule says 32). */
export const BUILDING_STARTER_CLEAR_HEIGHT_FT = 34;
export const BUILDING_STARTER_SHEET = "sheet-a1120-starter";
export const BUILDING_STARTER_PLAN = "view-a1120-starter-plan";
export const BUILDING_STARTER_SCHEDULE = "view-a1120-starter-trace";
const LEVEL = "L1";
const GROUP = "group-a1120-starter";

const X0 = BUILDING_STARTER_ORIGIN_FT * FT;
const Y0 = BUILDING_STARTER_ORIGIN_FT * FT;
const r3 = (mm: number) => Math.round(mm * 1000) / 1000;

interface Rule { readonly value: number | string; readonly source: StarterRuleSource; readonly cite?: string }

/** The code citation for office ventilation, as building.spaceUses words it. */
function officeCite(): string {
  const row = spaceUseCatalog().catalog.rows.find((r) => r.id === "office_space");
  const rate = row?.rates.find((x) => x.key === "outdoor_air_people" || x.key === "outdoor_air_area" || x.key === "exhaust_area");
  const c = rate?.cite;
  return c ? `${c.code}${c.edition ? ` ${c.edition}` : ""} ${c.clause}${c.verified ? "" : " (not verified)"}` : "building.spaceUses: office_space";
}

function officeUse() {
  const { catalog } = spaceUseCatalog();
  const row = catalog.get("office_space");
  if (!row) throw new Error("Missing built-in space use office_space");
  const pinned = pinSpaceUse(catalog.libraryId, row, spaceUseRateTargets());
  if (typeof pinned === "string") throw new Error(pinned);
  return pinnedUseForCommand(pinned);
}

/** The example's rule table, lengths in mm. */
function rules(): Readonly<Record<string, Rule>> {
  return {
    "bay.width": { value: r3(40 * FT), source: "firm" },
    "bay.depth": { value: r3(120 * FT), source: "firm" },
    "bay.clear_height": { value: r3(32 * FT), source: "firm" },
    "wall.thickness": { value: r3(8 * IN), source: "firm" },
    "dock.door_width": { value: r3(9 * FT), source: "rule_of_thumb" },
    "dock.door_height": { value: r3(10 * FT), source: "rule_of_thumb" },
    "column.size": { value: r3(12 * IN), source: "rule_of_thumb" },
    "office.width": { value: r3(20 * FT), source: "firm" },
    "office.depth": { value: r3(15 * FT), source: "firm" },
    "office.wall_height": { value: r3(10 * FT), source: "firm" },
    "partition.thickness": { value: r3(5 * IN), source: "rule_of_thumb" },
    "office.door_width": { value: r3(3 * FT), source: "rule_of_thumb" },
    "office.door_height": { value: r3(7 * FT), source: "rule_of_thumb" },
    "office.use": { value: "office_space", source: "code", cite: officeCite() },
  };
}

/** The warehouse, in the order the example writes it, with each element's trace stamp. */
export function showcaseBuildingStarter(): readonly Command[] {
  const R = rules();
  const given: Readonly<Record<string, number>> = { "bay.clear_height": r3(BUILDING_STARTER_CLEAR_HEIGHT_FT * FT) };
  const value = (key: string) => (given[key] ?? R[key]!.value) as number;
  const traced = (key: string, field: StarterStampField["field"]): StarterStampField => given[key] !== undefined
    ? { field, key, from: "given", value: given[key]! }
    : { field, key, from: "rule", source: R[key]!.source, ...(R[key]!.cite ? { cite: R[key]!.cite } : {}), value: R[key]!.value };
  const stamps = new Map<string, StarterStampField[]>();
  const set = (id: string, field: StarterStampField["field"], key: string) => stamps.set(id, [...(stamps.get(id) ?? []), traced(key, field)]);
  const id = (what: string) => `${BUILDING_STARTER_PREFIX}-${what}`;
  const at = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });
  const W = value("bay.width");
  const D = value("bay.depth");
  const bays = BUILDING_STARTER_BAYS;
  const out: Command[] = [];
  const wall = (what: string, from: [number, number], to: [number, number], lengthKey: string, heightKey: string, thicknessKey: string): string => {
    out.push({ type: "create_elements", idPrefix: id(what), levelId: LEVEL, points: [at(...from), at(...to)], kind: "wall", size: { thicknessMm: value(thicknessKey), heightMm: value(heightKey) } } as Command);
    const wallId = `${id(what)}-1`;
    set(wallId, "length", lengthKey);
    set(wallId, "height", heightKey);
    set(wallId, "thickness", thicknessKey);
    return wallId;
  };
  for (let i = 0; i <= bays; i++) {
    out.push({ type: "create_element", elementId: id(`grid-${i + 1}`), levelId: LEVEL, placement: { kind: "line", start: at(i * W, -3000), end: at(i * W, D + 3000) }, kind: "grid", label: `W${i + 1}` } as Command);
  }
  for (const [n, y] of [["A", 0], ["B", D / 2], ["C", D]] as const) {
    out.push({ type: "create_element", elementId: id(`grid-${n}`), levelId: LEVEL, placement: { kind: "line", start: at(-3000, y), end: at(bays * W + 3000, y) }, kind: "grid", label: `W${n}` } as Command);
  }
  for (let i = 0; i < bays; i++) {
    const dock = wall(`dock-wall-${i + 1}`, [i * W, 0], [(i + 1) * W, 0], "bay.width", "bay.clear_height", "wall.thickness");
    wall(`back-wall-${i + 1}`, [(i + 1) * W, D], [i * W, D], "bay.width", "bay.clear_height", "wall.thickness");
    const door = id(`dock-door-${i + 1}`);
    out.push({
      type: "create_hosted", elementId: door, kind: "opening", hostId: dock, s: W / 2 - value("dock.door_width") / 2, side: 1, openingType: "door", mark: `D${i + 1}`,
      values: { "architecture.door_operation": "ROLLINGUP" }, size: { heightMm: value("dock.door_height"), widthMm: value("dock.door_width") },
    } as Command);
    set(door, "width", "dock.door_width");
    set(door, "height", "dock.door_height");
  }
  wall("end-wall-west", [0, D], [0, 0], "bay.depth", "bay.clear_height", "wall.thickness");
  wall("end-wall-east", [bays * W, 0], [bays * W, D], "bay.depth", "bay.clear_height", "wall.thickness");
  for (let i = 1; i < bays; i++) {
    const col = id(`column-b${i + 1}`);
    out.push({ type: "create_element", elementId: col, levelId: LEVEL, placement: { kind: "point", position: at(i * W, D / 2) }, kind: "column", size: { heightMm: value("bay.clear_height"), widthMm: value("column.size"), depthMm: value("column.size") } } as Command);
    set(col, "height", "bay.clear_height");
    set(col, "width", "column.size");
    set(col, "depth", "column.size");
  }
  const OW = value("office.width");
  const OD = value("office.depth");
  wall("office-wall-east", [OW, D], [OW, D - OD], "office.depth", "office.wall_height", "partition.thickness");
  const front = wall("office-wall-south", [OW, D - OD], [0, D - OD], "office.width", "office.wall_height", "partition.thickness");
  const officeDoor = id("office-door");
  out.push({
    type: "create_hosted", elementId: officeDoor, kind: "opening", hostId: front, s: OW / 2 - value("office.door_width") / 2, side: 1, openingType: "door", mark: "O1",
    size: { heightMm: value("office.door_height"), widthMm: value("office.door_width") },
  } as Command);
  set(officeDoor, "width", "office.door_width");
  set(officeDoor, "height", "office.door_height");
  const room = id("office");
  out.push({ type: "place_space_in_walls", spaceId: room, levelId: LEVEL, seed: at(OW / 2, D - OD / 2), number: "WH-101", name: "Office", use: officeUse() } as Command);
  set(room, "use", "office.use");
  for (const elementId of [...stamps.keys()].sort()) {
    out.push({ type: "set_element_values", elementIds: [elementId], values: { [STARTER_TRACE_KEY]: encodeStarterStamp({ v: 1, starter: "warehouse_bay", fields: stamps.get(elementId)! }) } });
  }
  return out;
}

/** A-1120: the warehouse's plan, the live rule trace and a note. Run after `showcaseBuildingStarter`, with the ids it added. */
export function showcaseBuildingStarterSheet(ids: readonly string[]): readonly Command[] {
  const kind = "architecture.starter_trace";
  const SHEET = BUILDING_STARTER_SHEET;
  const span = BUILDING_STARTER_BAYS * 40 * FT;
  const depth = 120 * FT;
  return [
    { type: "create_group", groupId: GROUP, name: "A-1120 Warehouse starter", description: "A four-bay warehouse built by the warehouse starter; shown only on A-1120.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: [...ids], groupId: GROUP },
    {
      type: "create_view", viewId: BUILDING_STARTER_PLAN, name: "Warehouse starter: Level 1", viewType: "floor_plan",
      crop: { min: { x: X0 - 6000, y: Y0 - 6000 }, max: { x: X0 + span + 6000, y: Y0 + depth + 6000 } },
      props: { level: "Level 1", discipline: "architecture", scale: 384, groupDisplay: { [GROUP]: "show" } },
    },
    {
      type: "create_view", viewId: BUILDING_STARTER_SCHEDULE, name: "Warehouse starter: rule trace", viewType: "schedule",
      props: { discipline: "architecture", formSchedule: { kind, template: builtinFormTemplate(kind), textSizeMm: 1.6 } },
    },
    { type: "create_sheet", sheetId: SHEET, number: "A-1120", name: "WAREHOUSE STARTER RULE TRACE", discipline: "architecture", group: "Architectural", sortOrder: 1120, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-a1120-plan", sheetId: SHEET, viewId: BUILDING_STARTER_PLAN, center: { x: 95, y: 150 }, title: "none" },
    { type: "place_viewport", viewportId: "vp-a1120-trace", sheetId: SHEET, viewId: BUILDING_STARTER_SCHEDULE, center: { x: 270, y: 150 }, title: "none" },
    {
      type: "create_text_note", itemId: "note-a1120-starter", ownerId: SHEET, at: { x: 19, y: 21 }, width: 330, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: A WAREHOUSE FROM A STARTER, AND WHERE EACH VALUE CAME FROM", bold: true }] },
        { runs: [{ text: "Four bays built by the warehouse starter script from a rule table: each rule says its source (the firm's standard, a code with its citation, or a rule of thumb). The person gave one value, a 34 ft clear height, and it beats the firm's 32 ft rule: its row reads GIVEN BY THE PERSON." }] },
        { runs: [{ text: "The trace is read from each element's stamp and the element as it is now, every time the sheet is drawn: change a wall's height and it moves from AS WRITTEN to CHANGED. Basis is the value basis each value would carry; the model doesn't store it yet. The firm values here are demo values, and nothing here claims code compliance." }] },
        { runs: [{ text: "Run it: the warehouse-bay-starter example (starters.rules, starters.begin, s.finish); starters.read gives the same rows." }] },
      ],
    },
  ];
}
