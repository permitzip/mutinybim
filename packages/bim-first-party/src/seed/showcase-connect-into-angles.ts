// SPDX-License-Identifier: Apache-2.0
import { type PartTypeDefinition, type Command, type ModelState } from "@permitzip/bim-kernel";

const FT = 304.8;
const X0 = 960_000;
const Y0 = 760_000;
const pt = (xFt: number, yFt = 0) => ({ x: X0 + xFt * FT, y: Y0 + yFt * FT });
const SHEET = "sheet-p175";
const GROUP = "group-p175-connect-into-angles";
const TYPE = "p175:outlet-side@1";
export const CONNECT_ANGLES_SYSTEM = "sys-p175-fire";
const UNITS = [
  { id: "a", x: 3, y: 2, facing: 90 },
  { id: "b", x: 12, y: 2, facing: 60 },
  { id: "c", x: 23, y: 5, facing: -45 },
  { id: "d", x: -4, y: 10, facing: 180 },
] as const;

/** A plain box with one outlet on its side. Not any maker's equipment. */
const box: PartTypeDefinition = {
  familyName: "Synthetic unit", typeName: "2 in. side outlet", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [],
  connectors: [{ id: "out", label: "Outlet", domain: "pipe", systemKind: "fire_protection_wet", position: [200, 0, 300], direction: [1, 0, 0], shape: "round", diameter: 50.8, flowDirection: "out" }],
  geometry: [{ kind: "box", center: [0, 0, 300], size: [400, 400, 600] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [400, 400] }], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "demo" },
};

/** P-175 (#577): four outlets joined to one main at their own height. A faces it square, B is turned 30° from that, C faces away at 45°, and D faces straight away from the main's start. */
export function showcaseConnectAngleRuns(): readonly Command[] {
  const size = { shape: "pipe" as const, nominalMm: 50.8, material: "steel" as const };
  return [
    ...UNITS.map((u): Command => ({ type: "place_part", partId: `p175-${u.id}`, typeId: TYPE, partType: box, levelId: "L1", position: pt(u.x, u.y), offsetMm: 0, rotationDeg: u.facing, mark: `P-175${u.id.toUpperCase()}` })),
    { type: "route_run", idPrefix: "p175-main", levelId: "L1", domain: "pipe", size, system: { id: CONNECT_ANGLES_SYSTEM, kind: "fire_protection_wet", name: "Fire protection (P-175 demo)" }, elevationMm: 300, points: [pt(0, 10), pt(30, 10)] },
    { type: "connect_into", idPrefix: "p175-join", into: "p175-main-s1", from: UNITS.map((u) => ({ elementId: `p175-${u.id}`, port: "out" })) },
  ];
}

export function showcaseConnectAngleSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(model.elements).filter((e) => ((e.kind === "run_segment" || e.kind === "run_fitting") && e.systemId === CONNECT_ANGLES_SYSTEM) || (e.kind === "part" && e.typeId === TYPE)).map((e) => e.id);
  const props = { discipline: "fire_protection" as const, groupDisplay: { [GROUP]: "show" as const } };
  return [
    { type: "create_group", groupId: GROUP, name: "P-175 Connections at Odd Angles", description: "Synthetic equipment; shown only on P-175.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: GROUP },
    { type: "create_view", viewId: "view-p175-plan", name: "Four outlets and one main · plan", viewType: "floor_plan", crop: { min: pt(-8, -1), max: pt(31, 15) }, props: { ...props, level: "Level 1", scale: 16 } },
    {
      type: "create_view", viewId: "view-p175-section", name: "B steps over and down into the main", viewType: "section",
      crop: { min: { x: 0, y: -1 * FT }, max: { x: 12 * FT, y: 4 * FT } },
      props: { ...props, scale: 12, section: { start: pt(18, 0), end: pt(18, 12), depthMm: 9 * FT, direction: 1 } },
    },
    { type: "create_sheet", sheetId: SHEET, number: "P-175", name: "CONNECTIONS AT ODD ANGLES", discipline: "plumbing", group: "Plumbing", sortOrder: 675 },
    { type: "place_viewport", viewportId: "vp-p175-plan", sheetId: SHEET, viewId: "view-p175-plan", center: { x: 400, y: 240 }, scale: 16 },
    { type: "place_viewport", viewportId: "vp-p175-section", sheetId: SHEET, viewId: "view-p175-section", center: { x: 360, y: 490 }, scale: 12 },
    {
      type: "create_text_note", itemId: "note-p175-connect-angles", ownerId: SHEET, at: { x: 45, y: 40 }, width: 560,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: CONNECTING TO A MAIN WHEN NO ELBOW MAKES THE DIRECT TURN", bold: true }] },
        { runs: [{ text: "Four synthetic outlets joined to one steel main in one edit. Outlets and main are at the same height. This pipe's elbows turn 45° or 90°." }] },
        { runs: [{ text: "A faces the main and goes straight in. B is turned 30° from square, a turn no elbow here makes, so it steps up, heads square over the main and drops into its top with three 90° elbows. C faces away: 45° and 90° elbows make the turn in plan. D faces straight away and the main lies behind it: 90° elbows turn it back." }] },
        { runs: [{ text: "Stepping over leaves a high point in the pipe. Venting, draining and clearance to other work are not checked. Not a design." }] },
      ],
    },
  ];
}
