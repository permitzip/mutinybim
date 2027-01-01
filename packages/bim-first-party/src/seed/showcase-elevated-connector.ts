// SPDX-License-Identifier: Apache-2.0
import { type PartTypeDefinition, type Command, type ModelState } from "@permitzip/bim-kernel";

const FT = 304.8;
const X0 = 960_000;
const Y0 = 940_000;
const pt = (xFt: number, yFt = 0) => ({ x: X0 + xFt * FT, y: Y0 + yFt * FT });
const SHEET = "sheet-m229";
const GROUP = "group-m229-nozzle";
const TYPE = "m229:tank@1";
export const NOZZLE_STUDY_SYSTEM = "sys-m229-nozzle";

/** A box with a drawn top nozzle and a side port on it. Not any maker's product. */
const tank: PartTypeDefinition = {
  familyName: "Synthetic nozzle tank", typeName: "Top nozzle", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [],
  connectors: [{ id: "out", label: "Out", domain: "pipe", systemKind: "chilled_water_supply", position: [-350, 0, 1000], direction: [1, 0, 0], shape: "round", diameter: 101.6 }],
  geometry: [{ kind: "box", center: [0, 0, 300], size: [1200, 800, 600] }, { kind: "cylinder", center: [-400, 0, 850], axis: "z", radius: 50, height: 500 }],
  symbol: [{ kind: "rect", center: [0, 0], size: [1200, 800] }], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "demo" },
};

/** M-229 (#581): a pipe leaves a drawn nozzle sideways, above the box it stands on. */
export function showcaseElevatedConnectorRuns(): readonly Command[] {
  return [
    { type: "place_part", partId: "m229-tank", typeId: TYPE, partType: tank, levelId: "L1", position: pt(5, 4), offsetMm: 0, rotationDeg: 0, mark: "M-229A" },
    {
      type: "route_run", idPrefix: "m229-out", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material: "steel" },
      system: { id: NOZZLE_STUDY_SYSTEM, kind: "chilled_water_supply", name: "Chilled water (M-229 demo)" },
      from: { kind: "part", partId: "m229-tank", connectorId: "out" }, points: [pt(16, 4)],
    },
  ];
}

export function showcaseElevatedConnectorSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(model.elements).filter((e) => ((e.kind === "run_segment" || e.kind === "run_fitting") && e.systemId === NOZZLE_STUDY_SYSTEM) || (e.kind === "part" && e.typeId === TYPE)).map((e) => e.id);
  const groupDisplay = { [GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: GROUP, name: "M-229 Elevated Port", description: "Synthetic equipment; shown only on M-229.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: GROUP },
    { type: "create_view", viewId: "view-m229-plan", name: "Tank with a top nozzle · plan", viewType: "floor_plan", crop: { min: pt(0, 1), max: pt(18, 7) }, props: { discipline: "mechanical", groupDisplay, level: "Level 1", scale: 12 } },
    { type: "create_view", viewId: "view-m229-section", name: "The pipe leaves above the box · section", viewType: "section", crop: { min: { x: 0, y: -1 * FT }, max: { x: 18 * FT, y: 5 * FT } }, props: { discipline: "mechanical", groupDisplay, scale: 12, section: { start: pt(0, 2), end: pt(18, 2), depthMm: 6 * FT, direction: 1 } } },
    { type: "create_sheet", sheetId: SHEET, number: "M-229", name: "A SIDE PORT ABOVE THE BODY", discipline: "mechanical", group: "Mechanical", sortOrder: 729 },
    { type: "place_viewport", viewportId: "vp-m229-plan", sheetId: SHEET, viewId: "view-m229-plan", center: { x: 400, y: 220 }, scale: 12 },
    { type: "place_viewport", viewportId: "vp-m229-section", sheetId: SHEET, viewId: "view-m229-section", center: { x: 400, y: 430 }, scale: 12 },
    {
      type: "create_text_note", itemId: "note-m229-nozzle", ownerId: SHEET, at: { x: 45, y: 55 }, width: 560,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: CONNECTING FROM THE SIDE, ABOVE THE EQUIPMENT'S TOP", bold: true }] },
        { runs: [{ text: "The port is on the side of a nozzle drawn on the box, so the pipe leaves at its own height. A port up there with nothing drawn to hold it is reported, and a route from it is refused." }] },
        { runs: [{ text: "The box and nozzle are made up. Take a real product's from its maker's drawing. Nozzle strength and pipe support are not checked. Not a design." }] },
      ],
    },
  ];
}
