// SPDX-License-Identifier: Apache-2.0
import { builtinPartType, type Command, type ModelState, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * E-172 (#4839): feeder wire measured along its drawn conduit.
 *
 * A switchboard feeds two panels in 1-1/2 in. EMT drawn the whole way, 20 m
 * out, across and back down into each panel's feeder connection. H2's feeder
 * has all its conduit assigned, so the takeoff measures its wire along the
 * conduit's centerline, bends included. H3's has only its first run assigned,
 * so the takeoff keeps the right-angle estimate and its MEASURED FROM says
 * why. The schedule reads both from the model. Synthetic, in its own group,
 * shown only on E-172 and kept out of the campus quantities.
 */
export const FEEDER_CONDUIT_LENGTH = {
  sheetId: "sheet-e172", viewId: "view-e172-plan", scheduleViewId: "view-e172-feeders", groupId: "group-e172",
  swbd: "e172-msb", h2: "e172-h2", h3: "e172-h3", toH2: "e172-fdr-h2", toH3: "e172-fdr-h3",
} as const;
const { sheetId, viewId, scheduleViewId, groupId, swbd, h2, h3, toH2, toH3 } = FEEDER_CONDUIT_LENGTH;
const M = 1000;
const at = (x: number, y: number) => ({ x: 580_000 + x * M, y: 640_000 + y * M });
const SYSTEM = { id: "sys-e172-feeders", kind: "power" as const, name: "Sample feeders (E-172)" };
const CONDUCTORS = { sets: 1, phaseSize: "4/0", neutralSize: "4/0", groundSize: "4", material: "cu" as const };

const place = (partId: string, typeId: string, mark: string, x: number): Command => {
  const partType = builtinPartType(typeId);
  if (!partType) throw new Error(`Showcase E-172: ${typeId} isn't in the library`);
  return { type: "place_part", partId, typeId, partType: partType.definition, levelId: "L1", position: at(x, 0), offsetMm: 0, rotationDeg: 0, mark, values: { panel_name: mark } };
};

/** The switchboard, the two panels and their feeders. */
export function showcaseFeederConduitParts(): readonly Command[] {
  return [
    place(swbd, "builtin:switchboard-800-480@3", "MSB-E172", 0),
    place(h2, "builtin:panelboard-225-480@3", "H2-E172", 10),
    place(h3, "builtin:panelboard-225-480@3", "H3-E172", 20),
    ...[[toH2, h2, "H2-E172", [1, 3, 5]], [toH3, h3, "H3-E172", [2, 4, 6]]].map(([linkId, member, mark, positions]): Command => ({
      type: "create_service_link", linkId: linkId as string, sourceId: swbd, positions: positions as number[], members: [{ elementId: member as string, connector: "feeder" }],
      description: `Feeder to ${mark as string} (E-172)`, electrical: { ratingA: 225, conductors: CONDUCTORS },
    })),
  ];
}

/** Both conduits, drawn the whole way; H2's feeder is given all of its conduit, H3's only the first run. */
export function showcaseFeederConduitRuns(): readonly Command[] {
  const run = (idPrefix: string, fromX: number, outM: number, toX: number, to: string): Command => ({
    type: "route_run", idPrefix, levelId: "L1", domain: "conduit", system: SYSTEM, size: { shape: "conduit", tradeSizeMm: 38.1, conduitType: "emt" }, elevationMm: 2 * M,
    points: [at(fromX, 0), at(fromX, outM), at(toX, outM)], to: { kind: "part", partId: to, connectorId: "feeder" },
  });
  return [run("e172-emt-h2", 0, 20, 10, h2), run("e172-emt-h3", 0.3, 22, 20, h3)];
}

export function showcaseFeederConduitAssign(model: ModelState): readonly Command[] {
  const segments = (prefix: string) => Object.keys(model.elements).filter((id) => id.startsWith(`${prefix}-s`)).sort();
  return [
    { type: "edit_service_link", linkId: toH2, realizedBy: segments("e172-emt-h2") },
    { type: "edit_service_link", linkId: toH3, realizedBy: segments("e172-emt-h3").slice(0, 1) },
  ];
}

const SCHEDULE: ScheduleDefinitionV2 = {
  name: "FEEDER RUN LENGTHS",
  source: { kind: "classes", classes: ["mep.service_link"], includeSubclasses: true },
  columns: [
    { id: "description", kind: "field", path: "description", heading: "FEEDER", widthMm: 40 },
    { id: "qto.length", kind: "field", path: "qto.length", heading: "RUN LENGTH", widthMm: 22 },
    { id: "qto.measured_from", kind: "field", path: "qto.measured_from", heading: "MEASURED FROM", widthMm: 240, align: "left" },
  ],
  filters: [{ path: "description", op: "contains", value: "(E-172)" }],
  sort: [{ path: "description", direction: "asc" }],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 1.8, emptyText: "NONE" },
};

export function showcaseFeederConduitSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(model.elements).filter((el) => el.id.startsWith("e172-")).map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "E-172 Feeder wire along drawn conduit", description: "Synthetic gear shown only on E-172.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view", viewId, name: "Feeders in drawn conduit", viewType: "floor_plan", crop: { min: at(-3, -3), max: at(23, 25) },
      props: { level: "Level 1", scale: 240, discipline: "electrical", groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_view", viewId: scheduleViewId, name: "E-172 Feeder Run Lengths", viewType: "schedule", props: { discipline: "electrical", scheduleV2: SCHEDULE } },
    { type: "create_sheet", sheetId, number: "E-172", name: "FEEDER WIRE BY CONDUIT", discipline: "electrical", group: "Electrical", sortOrder: 172, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-e172-plan", sheetId, viewId, center: { x: 85, y: 165 }, scale: 240 },
    { type: "place_viewport", viewportId: "vp-e172-feeders", sheetId, viewId: scheduleViewId, center: { x: 174, y: 50 } },
    {
      type: "create_text_note", itemId: "note-e172-basis", ownerId: sheetId, at: { x: 150, y: 140 }, width: 180, textSize: 2.0,
      paragraphs: [
        { runs: [{ text: "FEEDER RUN LENGTH BASIS", bold: true }] },
        { runs: [{ text: "1. A TYPED LENGTH WINS." }] },
        { runs: [{ text: "2. A ONE-SET FEEDER WHOSE ASSIGNED CONDUIT RUNS THE WHOLE WAY FROM ITS SOURCE TO THE PANEL IT FEEDS (H2-E172) IS MEASURED ALONG THE CONDUIT'S CENTERLINE, BENDS INCLUDED." }] },
        { runs: [{ text: "3. ANYTHING ELSE KEEPS THE RIGHT-ANGLE ESTIMATE, AND MEASURED FROM SAYS SO AND WHY: ONLY THE FIRST RUN OF H3-E172'S CONDUIT IS ASSIGNED." }] },
        { runs: [{ text: "4. NO ALLOWANCE FOR TAILS OR SLACK AT THE EQUIPMENT. VOLTAGE DROP AND FAULT CURRENT USE THEIR OWN LENGTHS. SYNTHETIC DEMONSTRATION GEAR, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
