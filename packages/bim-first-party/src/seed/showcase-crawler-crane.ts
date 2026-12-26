// SPDX-License-Identifier: Apache-2.0
import { partDefinition, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { crawlerCrane } from "./showcase-crawler-crane-part";

/** Its number in the lists of sheets. */
export const CRANE_SHEET_NUMBER = "G-459";
const sheetId = "sheet-crawler-crane";
const planId = "view-crawler-crane-plan";
const yardId = "view-crawler-crane-walk";
const printedId = "view-crawler-crane-printed";
/** Samples, so the building's own schedules leave them out. */
export const EXCLUDE_CRAWLER_CRANE = { path: "group_id", op: "not_equals", value: "group-crawler-crane" } as const;
const groupId = EXCLUDE_CRAWLER_CRANE.value;
/** Open ground between G-453 and G-454, further from both than its boom reaches. The crane stands at 0, 0 of its own slab, facing up the page. */
const origin = { x: 80_000, y: 720_000 };
const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
export const CRANE_YARD = { origin, x: [-16_000, 18_000], y: [-9000, 24_000] } as const;

const PRIMER = "#9a4032", GALV = "#aab2ba", CONCRETE = "#b9b6ae", TIMBER = "#a8814f", WHITE = "#eef0ee", BLUE = "#2f5f8a", DARK = "#2f343a", ORANGE = "#e2622a";

type Box = readonly [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, material: string];
/** Plain boxes, which Moves reads exactly: a hit on one is a proven hit. */
function part(typeName: string, boxes: readonly Box[]): PartTypeDefinition {
  return partDefinition("Steel yard", {
    typeName, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "crawler-crane-1" },
    geometry: boxes.map(([x0, y0, z0, x1, y1, z1, material]) => ({ kind: "box", center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], size: [x1 - x0, y1 - y0, z1 - z0], material })),
    symbol: boxes.map(([x0, y0, , x1, y1]) => ({ kind: "rect", center: [(x0 + x1) / 2, (y0 + y1) / 2], size: [x1 - x0, y1 - y0] })),
  });
}

/** The frame's grid, and the height of its beams. The columns leave 50 mm at each end of the 6 m beam on the hook. */
export const CRANE_FRAME = { x: [6000, 12_350], y: [5600, 11_950], seatMm: 4200, topMm: 5400, half: 125 } as const;
const { seatMm, topMm, half } = CRANE_FRAME;
const BAY = 6350 - 2 * half;

/** A wide-flange column on its base plate, its flanges facing along x, with a seat on each side for a beam. */
const column = () => part("Steel column", [
  [-250, -250, 0, 250, 250, 40, GALV], [-half, -half, 40, -half + 20, half, topMm, PRIMER], [half - 20, -half, 40, half, half, topMm, PRIMER], [-half + 20, -7, 40, half - 20, 7, topMm, PRIMER],
  [half, -90, seatMm - 20, half + 130, 90, seatMm, GALV], [-half - 130, -90, seatMm - 20, -half, 90, seatMm, GALV],
]);
/** A 610 beam like the one on the hook, along x. */
const beam = (long: number) => part(`Steel beam ${long}`, [
  [-long / 2, -115, 0, long / 2, 115, 20, PRIMER], [-long / 2, -7, 20, long / 2, 7, 590, PRIMER], [-long / 2, -115, 590, long / 2, 115, 610, PRIMER],
]);
const barrier = () => part("Concrete barrier", [[-1500, -300, 0, 1500, 300, 250, CONCRETE], [-1500, -200, 250, 1500, 200, 500, CONCRETE], [-1500, -110, 500, 1500, 110, 860, CONCRETE], [-1500, -114, 640, 1500, 114, 740, ORANGE]]);
/** Beams waiting for the hook, on timbers. */
const laydown = () => part("Beams on timbers", [
  ...[-2000, 0, 2000].map((x): Box => [x - 75, -1000, 0, x + 75, 1000, 150, TIMBER]),
  ...[-700, 0, 700].flatMap((y): Box[] => [[-3000, y - 115, 150, 3000, y + 115, 170, PRIMER], [-3000, y - 7, 170, 3000, y + 7, 740, PRIMER], [-3000, y - 115, 740, 3000, y + 115, 760, PRIMER]]),
]);
const office = () => part("Site office", [
  [-3030, -1220, 150, 3030, 1220, 2740, WHITE], [-3050, -1240, 2740, 3050, 1240, 2820, BLUE], [-3040, -1230, 150, 3040, 1230, 420, BLUE], [-2900, -1100, 0, -2600, 1100, 150, DARK], [2600, -1100, 0, 2900, 1100, 150, DARK],
  [-700, -1250, 1250, 900, -1220, 2150, DARK], [1500, -1250, 420, 2400, -1220, 2450, BLUE], [1400, -2150, 0, 2500, -1250, 200, GALV], [1400, -1700, 200, 2500, -1250, 400, GALV],
]);

/** A crawler crane to drive and work, in a steel yard of its own with one beam still to set. Away from the building and hidden everywhere but here. */
export function showcaseCrawlerCraneSheet(): readonly Command[] {
  const show = { discipline: "architecture", groupDisplay: { [groupId]: "show" } } as const;
  const floorId = "showcase-crane-floor";
  const ids: string[] = [floorId];
  const placed = new Set<string>();
  const place = (id: string, type: string, make: () => PartTypeDefinition, x: number, y: number, mark: string, more: { readonly rotationDeg?: number; readonly offsetMm?: number } = {}): Command => {
    const partId = `showcase-crane-${id}`, first = !placed.has(type);
    placed.add(type);
    ids.push(partId);
    return { type: "place_part", partId, typeId: `showcase-crane-${type}-type`, levelId: "L1", position: at(x, y), mark, rotationDeg: more.rotationDeg ?? 0, ...(more.offsetMm === undefined ? {} : { offsetMm: more.offsetMm }), ...(first ? { partType: make() } : {}) };
  };
  const [x0, x1] = CRANE_YARD.x, [y0, y1] = CRANE_YARD.y, [west, east] = CRANE_FRAME.x, [near, far] = CRANE_FRAME.y;
  const parts = [
    place("crane", "crane", crawlerCrane, 0, 0, "CRANE-1"),
    ...[[west, near], [east, near], [east, far], [west, far]].map(([x = 0, y = 0], i) => place(`column-${i + 1}`, "column", column, x, y, `COLUMN-${i + 1}`)),
    // Three sides are up. The near one is on the hook.
    place("beam-1", "beam", () => beam(BAY), (west + east) / 2, far, "BEAM-1", { offsetMm: seatMm }),
    ...[east, west].map((x, i) => place(`beam-${i + 2}`, "tie", () => beam(6350 - 14), x, (near + far) / 2, `BEAM-${i + 2}`, { rotationDeg: 90, offsetMm: seatMm })),
    ...[-1, 0, 1].map((i) => place(`barrier-${i + 2}`, "barrier", barrier, i * 3050, 8900, `BARRIER-${i + 2}`)),
    place("laydown", "laydown", laydown, -10_500, 4500, "LAYDOWN-1", { rotationDeg: 90 }),
    place("office", "office", office, -10_500, 18_500, "OFFICE-1"),
  ];
  const middle = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  // A view's box cuts whatever leaves it. This one holds a boom all the way up, and one that hangs out past the slab.
  const walkBox = { center: { ...at(middle.x, middle.y), z: 11_000 }, halfSize: { x: (x1 - x0) / 2 + 24_000, y: (y1 - y0) / 2 + 24_000, z: 12_000 }, rotationDeg: 0 };
  // On paper, the crane and the frame it works on, without the ground they don't use.
  const printBox = { center: { ...at(4000, 3500), z: 11_000 }, halfSize: { x: 11_000, y: 11_500, z: 12_000 }, rotationDeg: 0 };
  return [
    { type: "create_group", groupId, name: "Crawler crane", description: "Synthetic steel yard; show on its own views only.", defaultVisibility: "hide" },
    { type: "create_element", elementId: floorId, levelId: "L1", kind: "slab", placement: { kind: "area", outline: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)] }, size: { thicknessMm: 200 } },
    ...parts,
    { type: "assign_elements_to_group", groupId, ids },
    ...([[yardId, "Hop in the crane", "shaded_edges"], [printedId, "Crawler crane", "shaded"]] as const).flatMap(([viewId, name, visualStyle]): Command[] => [{
      type: "create_3d_view", viewId, name, projection: "perspective", showCropBox: false,
      camera: viewId === yardId ? { eye: { ...at(6200, -3400), z: 1700 }, target: { ...at(0, 1500), z: 2300 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 65, orthoHeightMm: 9000 }
        : { eye: { ...at(27_000, -19_000), z: 11_500 }, target: { ...at(3300, 4000), z: 8200 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 38, orthoHeightMm: 24_000 },
      cropBox: viewId === yardId ? walkBox : printBox,
    }, { type: "set_view_properties", viewId, props: { ...show, visualStyle, detailLevel: "fine" } }]),
    { type: "create_view", viewId: planId, name: "Crawler crane, plan", viewType: "floor_plan", crop: { min: at(x0 - 400, y0 - 400), max: at(x1 + 400, y1 + 400) }, props: { ...show, level: "Level 1", scale: 256 } },
    { type: "create_sheet", sheetId, number: CRANE_SHEET_NUMBER, name: "CRAWLER CRANE", discipline: "general", group: "Coordination", sortOrder: 8459, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-crawler-crane", ownerId: sheetId, at: { x: 22, y: 20 }, width: 312, textSize: 2.8,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC STEEL YARD: ONE BEAM TO SET", bold: true }] },
        { runs: [{ text: "Open the 3D view Hop in the crane, start a walk, face CRANE-1 and press E. W and S drive it, A and D turn it where it stands, and Space brakes. R and F raise and lower the hook, T and G the boom, U and J slew it left and right, I and K turn the load, and O and L slide the tracks out and in. E gets off." }] },
        { runs: [{ text: "Drive ahead and Moves stops the tracks at BARRIER-2 and says so. Slew right, drive, and it names the column the beam would hit. The beam on the hook fits between COLUMN-1 and COLUMN-2 with 50 mm to spare at each end. Sizes are made up, no maker's, and nothing here is a lift plan: no capacity, ground or stability is checked. Driving never edits the model." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-crawler-crane-3d", sheetId, viewId: printedId, center: { x: 108, y: 158 }, scale: 190 },
    { type: "place_viewport", viewportId: "vp-crawler-crane-plan", sheetId, viewId: planId, center: { x: 268, y: 158 }, scale: 256 },
  ];
}
