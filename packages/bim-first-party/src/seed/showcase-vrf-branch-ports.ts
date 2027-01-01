// SPDX-License-Identifier: Apache-2.0
import { type PartConnector, type PartTypeDefinition, type Command, type ModelState } from "@permitzip/bim-kernel";

const FT = 304.8;
const X0 = 960_000;
const Y0 = 820_000;
const pt = (xFt: number, yFt = 0) => ({ x: X0 + xFt * FT, y: Y0 + yFt * FT });
const SHEET = "sheet-m228";
const GROUP = "group-m228-branch-box";
const TYPE = "m228:branch-box@1";
const LINES = { liquid: "sys-m228-liquid", suction: "sys-m228-suction" } as const;
const LIQUID = "mechanical.refrigerant_liquid";
const SUCTION = "mechanical.refrigerant_suction";

/** A plain box stored with power only. Not any maker's product. */
const box: PartTypeDefinition = {
  familyName: "Synthetic branch box", typeName: "Made-up ports", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [],
  connectors: [{ id: "p", label: "Power", domain: "electrical", systemKind: "power", position: [0, 200, 150], direction: [0, 1, 0], shape: "round", diameter: 21, voltage: 208, poles: 2, flow: 200 }],
  geometry: [{ kind: "box", center: [0, 0, 150], size: [600, 400, 300] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 400] }], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "demo" },
};
const port = (id: string, label: string, liquid: boolean, diameter: number, y: number, side: 1 | -1): PartConnector => ({
  id, label, domain: "pipe", systemKind: liquid ? LIQUID : SUCTION, position: [side * 300, y, 150], direction: [side, 0, 0], shape: "round", diameter, flowDirection: (side < 0) === liquid ? "in" : "out",
});
const PORTS = [
  port("main_liquid", "Main liquid", true, 12.7, -100, -1), port("main_suction", "Main suction", false, 22.225, 100, -1),
  port("branch_liquid", "Branch liquid", true, 9.525, -100, 1), port("branch_suction", "Branch suction", false, 15.875, 100, 1),
];

/** M-228 (#575): two boxes placed from a type with no refrigerant ports; the ports are added to the type, then piped. */
export function showcaseBranchBoxRuns(): readonly Command[] {
  const place = (id: string, x: number, rotationDeg: number): Command => ({ type: "place_part", partId: `m228-${id}`, typeId: TYPE, partType: box, levelId: "L1", position: pt(x, 5), offsetMm: 0, rotationDeg, mark: `M-228${id.toUpperCase()}` });
  const run = (id: string, c: PartConnector, deg: number, x: number): Command => {
    const t = (deg * Math.PI) / 180;
    // The ports above are written as numbers; a connector's position can also be a type parameter.
    const [px = 0, py = 0] = c.position.map((v) => (typeof v === "number" ? v : 0));
    const out = px + Math.sign(px) * 4 * FT;
    const liquid = c.systemKind === LIQUID;
    return {
      type: "route_run", idPrefix: `m228-${id}-${c.id.replace("_", "-")}`, levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: typeof c.diameter === "number" ? c.diameter : 12.7, material: "copper" },
      system: { id: liquid ? LINES.liquid : LINES.suction, kind: c.systemKind, name: liquid ? "Refrigerant liquid (M-228 demo)" : "Refrigerant suction (M-228 demo)" },
      from: { kind: "part", partId: `m228-${id}`, connectorId: c.id },
      points: [{ x: pt(x).x + out * Math.cos(t) - py * Math.sin(t), y: pt(0, 5).y + out * Math.sin(t) + py * Math.cos(t) }],
    };
  };
  return [
    place("a", 6, 0), place("b", 20, 30),
    { type: "save_part_types", label: "Add 4 ports to the branch box", preserveInstanceParams: true, types: [{ typeId: TYPE, definition: { ...box, connectors: [...box.connectors, ...PORTS] } }] },
    ...PORTS.map((c) => run("a", c, 0, 6)), ...PORTS.map((c) => run("b", c, 30, 20)),
  ];
}

export function showcaseBranchBoxSheet(model: ModelState): readonly Command[] {
  const systems: readonly string[] = Object.values(LINES);
  const ids = Object.values(model.elements).filter((e) => ((e.kind === "run_segment" || e.kind === "run_fitting") && systems.includes(e.systemId)) || (e.kind === "part" && e.typeId === TYPE)).map((e) => e.id);
  return [
    { type: "create_group", groupId: GROUP, name: "M-228 Branch Box Ports", description: "Synthetic equipment; shown only on M-228.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: GROUP },
    { type: "create_view", viewId: "view-m228-plan", name: "Two boxes, one type · plan", viewType: "floor_plan", crop: { min: pt(-1, 0), max: pt(27, 10) }, props: { discipline: "mechanical", groupDisplay: { [GROUP]: "show" }, level: "Level 1", scale: 12 } },
    { type: "create_sheet", sheetId: SHEET, number: "M-228", name: "PORTS ADDED TO A STORED TYPE", discipline: "mechanical", group: "Mechanical", sortOrder: 728 },
    { type: "place_viewport", viewportId: "vp-m228-plan", sheetId: SHEET, viewId: "view-m228-plan", center: { x: 390, y: 320 }, scale: 12 },
    {
      type: "create_text_note", itemId: "note-m228-branch-box", ownerId: SHEET, at: { x: 45, y: 55 }, width: 560,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: A BRANCH SELECTOR BOX WHOSE TYPE CAME WITH NO REFRIGERANT PORTS", bold: true }] },
        { runs: [{ text: "Both boxes were placed while their type had only a power connector. Four pipe ports were then added to the type, and both boxes have them where they stand, turned with them. Each line joins its own port." }] },
        { runs: [{ text: "Port places, sizes and count are made up. Take the real ones from the maker's drawing. Line sizes and refrigerant rules are not checked. Not a design." }] },
      ],
    },
  ];
}
