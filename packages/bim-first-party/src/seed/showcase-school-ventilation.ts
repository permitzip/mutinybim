// SPDX-License-Identifier: Apache-2.0
import { pinSpaceUse, pinnedUseForCommand } from "@permitzip/bim-calc";
import { SPACE_EDGE_BOUNDARIES_KEY, encodeEdgeBoundaryOverrides, partDefinition, type Command, type ModelState, type PartParam, type Vec2 } from "@permitzip/bim-kernel";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { evaluateMultiZoneSystemFromModel } from "@permitzip/bim-pack-mechanical";

const FT = 304.8;
// Far outside the campus, north-east of every other study.
const X0 = 600_000;
const Y0 = 300_000;
const pt = (xFt: number, yFt: number): Vec2 => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });
const rect = (xFt: number, yFt: number, wFt: number, dFt: number): Vec2[] => [pt(xFt, yFt), pt(xFt + wFt, yFt), pt(xFt + wFt, yFt + dFt), pt(xFt, yFt + dFt)];

/**
 * M-306: three rooms of a school wing on one rooftop unit, each with a use from
 * the Education and Sports and amusement groups of IMC Table 403.3.1.1.
 *
 *   S101 classroom, ages 5 to 8   30 ft × 30 ft =   900 ft²   23 people   338 cfm
 *   S102 art room                 40 ft × 25 ft = 1,000 ft²   20 people   380 cfm, 700 cfm exhaust
 *   S103 gym floor               100 ft × 50 ft = 5,000 ft²   35 people 1,600 cfm
 *
 * The art room must be exhausted and little of its air may come back in a
 * shared supply airstream. EF-S1 draws the required 700 cfm, so 1,500 − 700 =
 * 800 cfm of the art zone's supply can return: 10.8% of RTU-S1's 7,400 cfm,
 * over the 10% limit. The `school-ventilation` example raises the fan to
 * 900 cfm, which leaves 600 cfm (8.1%).
 */
export const SCHOOL_VENTILATION = {
  sheetId: "sheet-m306-school-ventilation",
  levelId: "L1",
  unitId: "m306-rtu-s1",
  fanId: "m306-ef-s1",
  spaces: { classroom: "sp-m306-classroom", art: "sp-m306-art", gym: "sp-m306-gym" },
  zones: { classroom: "zone-m306-classroom", art: "zone-m306-art", gym: "zone-m306-gym" },
} as const;

const { sheetId, levelId, unitId, fanId, spaces, zones } = SCHOOL_VENTILATION;

const airflow = (name: string, label: string): PartParam => ({ name, label, type: "number", unit: "cfm" });

/** A plain box that states its airflows: enough for a zone to be served by it and for the air balance to read it. */
const statedAirflowType = (typeName: string, size: [number, number, number], params: readonly PartParam[]) =>
  partDefinition("School ventilation study", {
    typeName,
    category: "generic",
    typeParams: [],
    typeValues: {},
    instanceParams: [...params],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, size[2] / 2], size }],
    symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  });
const unitType = statedAirflowType("Rooftop unit · stated airflows", [2400, 1500, 1200], [airflow("supply_cfm", "Supply airflow"), airflow("outdoor_cfm", "Outdoor airflow")]);
const fanType = statedAirflowType("Exhaust fan · stated airflow", [600, 600, 450], [airflow("exhaust_cfm", "Exhaust airflow")]);

/** The rooms, their zones and the unit that serves them. */
export function showcaseSchoolVentilationRooms(model: ModelState): readonly Command[] {
  if (model.elements[levelId]?.kind !== "level") throw new Error(`The school ventilation study needs the Showcase level ${levelId}`);
  const { catalog } = spaceUseCatalog();
  const targets = spaceUseRateTargets();
  const useOf = (useId: string) => {
    const row = catalog.get(useId);
    if (!row) throw new Error(`Missing built-in space use ${useId}`);
    const pinned = pinSpaceUse(catalog.libraryId, row, targets);
    if (typeof pinned === "string") throw new Error(pinned);
    return pinnedUseForCommand(pinned);
  };
  const groupId = "group-m306-school-ventilation";
  return [
    { type: "create_group", groupId, name: "M-306 School Ventilation", description: "A classroom, an art room and a gym on one rooftop unit, shown only on M-306.", defaultVisibility: "hide" },
    {
      type: "create_space",
      spaces: [
        { spaceId: spaces.classroom, levelId, number: "S101", name: "CLASSROOM (AGES 5-8)", use: useOf("classroom_5_8"), ceilingHeightMm: 2743, outline: rect(0, 0, 30, 30) },
        { spaceId: spaces.art, levelId, number: "S102", name: "ART ROOM", use: useOf("art_classroom"), ceilingHeightMm: 2743, outline: rect(40, 0, 40, 25) },
        { spaceId: spaces.gym, levelId, number: "S103", name: "GYM", use: useOf("gym_play_area"), ceilingHeightMm: 7315, outline: rect(90, 0, 100, 50) },
      ],
    },
    // No walls are drawn round these rooms. Their edges are adiabatic, so the study adds no wall to the campus envelope.
    { type: "set_element_values", elementIds: [spaces.classroom, spaces.art, spaces.gym], values: { [SPACE_EDGE_BOUNDARIES_KEY]: encodeEdgeBoundaryOverrides({ 0: "adiabatic", 1: "adiabatic", 2: "adiabatic", 3: "adiabatic" }) } },
    { type: "place_part", partId: unitId, typeId: "showcase:school-ventilation-unit@1", partType: unitType, levelId, position: pt(-12, 15), mark: "RTU-S1", values: { supply_cfm: 7400, outdoor_cfm: 3000 } },
    { type: "place_part", partId: fanId, typeId: "showcase:school-ventilation-fan@1", partType: fanType, levelId, position: pt(60, 12), offsetMm: 2743, mark: "EF-S1", values: { exhaust_cfm: 700 } },
    { type: "assign_elements_to_group", groupId, ids: [spaces.classroom, spaces.art, spaces.gym, unitId, fanId] },
    { type: "create_zone", zoneId: zones.classroom, name: "School · Classroom", purpose: "ventilation", spaceIds: [spaces.classroom], servedBy: unitId },
    { type: "create_zone", zoneId: zones.art, name: "School · Art room", purpose: "ventilation", spaceIds: [spaces.art], servedBy: unitId },
    { type: "create_zone", zoneId: zones.gym, name: "School · Gym", purpose: "ventilation", spaceIds: [spaces.gym], servedBy: unitId },
    { type: "set_element_values", elementIds: [zones.classroom], values: { supply_cfm: 900 } },
    { type: "set_element_values", elementIds: [zones.art], values: { supply_cfm: 1500 } },
    { type: "set_element_values", elementIds: [zones.gym], values: { supply_cfm: 5000 } },
  ];
}

const cfm = (value: number | null | undefined): string => (value === null || value === undefined ? "—" : `${Math.round(value).toLocaleString("en-US")} cfm`);

/** The sheet: what RTU-S1 must bring in, the art room's exhaust, and the recirculation check as it stands. Run after `showcaseSchoolVentilationRooms`. */
export function showcaseSchoolVentilationSheet(model: ModelState): readonly Command[] {
  const system = evaluateMultiZoneSystemFromModel(model.elements, unitId as Parameters<typeof evaluateMultiZoneSystemFromModel>[1], { standard: "imc" });
  const check = system.recirculation;
  const warning = system.issues.find((i) => i.severity === "warning" && /recirculated/.test(i.message));
  const found = warning?.message ?? check?.steps[0]?.detail ?? "The recirculation check found no room on RTU-S1 that must be exhausted.";
  const cite = (warning?.cite ?? check?.steps[0]?.cite ?? []).map((c) => c.text).join("; ");
  const table = (itemId: string, y: number, zoneId: string, title: string): Command => ({
    type: "add_field_block",
    itemId,
    sheetId,
    at: { x: 45, y },
    block: { template: `Ventilation for ${title.toLowerCase()}`, title, table: { kind: "ventilation", scope: { kind: "zone", zoneId } } },
  });
  return [
    { type: "create_sheet", sheetId, number: "M-306", name: "SCHOOL VENTILATION BY SPACE USE", discipline: "mechanical", group: "Mechanical", sortOrder: 405 },
    {
      type: "create_text_note",
      itemId: "note-m306-basis",
      ownerId: sheetId,
      at: { x: 45, y: 34 },
      width: 720,
      textSize: 3.2,
      paragraphs: [
        { runs: [{ text: "SCHOOL VENTILATION BY SPACE USE (IMC 2021 TABLE 403.3.1.1)", bold: true }] },
        { runs: [{ text: "Three rooms of a school wing on rooftop unit RTU-S1 (7,400 cfm supply, 3,000 cfm outdoor air). Each room takes its people, outdoor air and exhaust from its space use: classrooms for ages 5 to 8, art classrooms, and gym play areas. Every number in the tables below is read live from the rooms." }] },
        { runs: [{ text: "The art room's use requires 0.7 cfm of exhaust per square foot, and no more than a tenth of a supply airstream shared with other rooms may be its air. Both follow from the use: nothing was typed on the room." }] },
      ],
    },
    table("blk-m306-classroom", 70, zones.classroom, "OUTDOOR AIR • CLASSROOM (AGES 5-8)"),
    table("blk-m306-art", 122, zones.art, "OUTDOOR AIR & EXHAUST • ART ROOM"),
    table("blk-m306-gym", 174, zones.gym, "OUTDOOR AIR • GYM"),
    {
      type: "add_field_block",
      itemId: "blk-m306-art-balance",
      sheetId,
      at: { x: 45, y: 226 },
      block: { template: "Pressurization for the art room zone", title: "ZONE AIR BALANCE • ART ROOM", table: { kind: "pressurization", scope: { kind: "zone", zoneId: zones.art } } },
    },
    {
      type: "create_text_note",
      itemId: "note-m306-recirculation",
      ownerId: sheetId,
      at: { x: 440, y: 70 },
      width: 330,
      textSize: 3.2,
      paragraphs: [
        { runs: [{ text: "RECIRCULATION FROM THE ART ROOM, AS SEEDED", bold: true }] },
        { runs: [{ text: found }] },
        ...(cite ? [{ runs: [{ text: cite }] }] : []),
        { runs: [{ text: `RTU-S1 outdoor air: ${cfm(system.unitOutdoorAirCfm)} against a required intake of ${cfm(system.votCfm)} (${system.unitComparison}).` }] },
        { runs: [{ text: "Run the school-ventilation example to list the school uses, read this check from a script, and raise EF-S1 to the 900 cfm that brings the art room within the limit." }] },
      ],
    },
  ];
}
