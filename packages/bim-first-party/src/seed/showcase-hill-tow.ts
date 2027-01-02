// SPDX-License-Identifier: Apache-2.0
import { isPartModel3, partDefinition, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { joined, wheels, type Parts } from "./showcase-drivable-parts";
import { RECORDED_HILL_TOWS } from "./showcase-hill-tow.recorded";
import { pieces, STEEL, type Piece } from "./showcase-playable-parts";
import { siteDumper } from "./showcase-yard-dumper";

const sheetId = "sheet-g481-hill-tow";
/** Samples, so the building's own schedules leave them out. */
export const HILL_TOW_GROUP = "group-g481-hill-tow";
const origin = { x: 90_000, y: 860_000 };
const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
/** From the dumper's own middle, and from the hitch. Ahead is plus for the dumper, and everything about the trailer is behind. */
export const HILL_TOW_MM = { hitchBehind: 1550, hitchUp: 500, axleFromHitch: 2300, tire: 330, rise: 0.1 } as const;
const { hitchBehind, hitchUp, axleFromHitch, tire, rise } = HILL_TOW_MM;
const SIDES = [["left", -1], ["right", 1]] as const;

/**
 * The same part, able to stand on a slope: what stands on the ground stands on one more piece, which leans about the
 * part's own origin. A part itself only turns about the vertical.
 */
function leaning(def: PartTypeDefinition, more: Parts = pieces([])): PartTypeDefinition {
  const model = def.model;
  if (!model || !isPartModel3(model)) throw new Error(`${def.typeName} has no pieces to lean`);
  const all = joined(model, more), moving = new Set(model.bodies.flatMap((b) => b.features));
  return {
    ...def,
    instanceParams: [...def.instanceParams, { name: "lean", label: "Front raised by the slope", kind: "angle", min: -45, max: 45, default: 0 }],
    model: {
      ...model, ...all,
      bodies: [{ id: "frame", name: "Frame", features: all.features.map((f) => f.id).filter((id) => !moving.has(id)) }, ...model.bodies],
      joints: [
        { kind: "revolute", id: "slope", name: "Slope it stands on", parent: "ground", child: "frame", axis: { at: { x: 0, y: 0, z: 0 }, along: "x" }, value: { param: "lean" } },
        ...model.joints.map((j) => (j.parent === "ground" ? { ...j, parent: "frame" } : j)),
      ],
    },
  };
}

/** The dumper from G-452 with a hitch bolted to the back of its chassis. */
function towingDumper(): PartTypeDefinition {
  const back = -hitchBehind;
  return leaning({ ...siteDumper(), typeName: "Site dumper with hitch" }, pieces([
    { id: "hitch_plate", plan: [-110, -1515, 110, -1500], z: [hitchUp - 130, hitchUp + 130], material: STEEL },
    { id: "hitch_jaw_low", plan: [-60, back - 55, 60, -1515], z: [hitchUp - 75, hitchUp - 50], material: STEEL },
    { id: "hitch_jaw_high", plan: [-60, back - 55, 60, -1515], z: [hitchUp + 50, hitchUp + 75], material: STEEL },
    { id: "hitch_pin", plan: [-16, back - 16, 16, back + 16], z: [hitchUp - 95, hitchUp + 120], material: STEEL },
  ]));
}

/** A small one-axle trailer. Its origin is on the ground under the hitch, and its drawbar's eye is in the dumper's jaw. */
function trailer(): PartTypeDefinition {
  const BED = "part.green", bed = { front: -1050, back: -3250, half: 560, floor: 620, top: 1000 }, axle = -axleFromHitch;
  const solids: readonly Piece[] = [
    { id: "drawbar", plan: [-45, bed.front - 500, 45, 45], z: [hitchUp - 45, hitchUp + 45], material: STEEL },
    { id: "chassis", plan: [-380, bed.back, 380, bed.front], z: [hitchUp + 45, bed.floor - 20], material: STEEL },
    { id: "axle", plan: [-680, axle - 35, 680, axle + 35], z: [tire - 35, tire + 35], material: STEEL },
    { id: "floor", plan: [-bed.half, bed.back, bed.half, bed.front], z: [bed.floor - 20, bed.floor], material: BED },
    { id: "headboard", plan: [-bed.half, bed.front - 30, bed.half, bed.front], z: [bed.floor, bed.top + 120], material: BED },
    { id: "tailboard", plan: [-bed.half, bed.back, bed.half, bed.back + 30], z: [bed.floor, bed.top], material: BED },
    { id: "load", plan: [-bed.half + 60, bed.back + 90, bed.half - 60, bed.front - 90], z: [bed.floor, bed.top - 60], material: "part.sand" },
    ...SIDES.flatMap(([side, s]): Piece[] => [
      { id: `side_${side}`, plan: [s * (bed.half - 15) - 15, bed.back, s * (bed.half - 15) + 15, bed.front], z: [bed.floor, bed.top], material: BED },
      { id: `spring_${side}`, plan: [s * 340 - 30, axle - 330, s * 340 + 30, axle + 330], z: [tire + 35, hitchUp + 45], material: STEEL },
      { id: `hub_${side}`, plan: [s * 680 - 108, axle - 30, s * 680 + 108, axle + 30], z: [tire * 0.5, tire * 1.5], material: "part.rim" },
    ]),
  ];
  const { sketches, profiles, features } = joined(pieces(solids), wheels(SIDES.map(([side, s]) => ({ id: `wheel_${side}`, x: s * 680, y: axle, radius: tire, width: 200 }))));
  return leaning(partDefinition("Site yard", {
    typeName: "Site trailer", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], geometry: [], symbol: [],
    tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "showcase-hill-tow-1" },
    materials: [{ id: BED, name: "Green paint", color: "#2f7d54", roughness: 0.5 }, { id: "part.sand", name: "Sand", color: "#c9ad7c", roughness: 0.9 }, { id: "part.rim", name: "Wheel rim", color: "#d9d6cc", roughness: 0.5 }],
    model: { schema: 3, id: "site_trailer", referencePlanes: [], symbols: [], planDisplay: "model", types: [], closures: [], bodies: [], joints: [], sketches, profiles, features },
  }));
}

const ANSWERS: Readonly<Record<string, string>> = { met: "MET", short: "SHORT", not_proven: "NOT PROVEN" };
const COLUMNS = ([["label", "WHICH WHEELS DRIVE", 82], ["need", "GRIP TO GO UP", 38], ["up", "GOING UP", 34], ["sure", "SURE UP TO", 32], ["not", "SURE NOT AT", 34], ["hold", "HOLD, COME DOWN", 48], ["spinning", "GOING UP, SPINNING", 50]] as const).map(([key, label, widthMm]) => ({ key, label, widthMm }));
const answer = (verdict: string) => ANSWERS[verdict] ?? verdict;

/**
 * G-481: whether a site dumper can pull a small trailer up a 10% slope, as `checks.hillTow` answers it from the modeled
 * wheels. This package runs no checks, so bim-script's hill-tow test asks for real in this Showcase and fails when one of
 * the recorded answers is off.
 */
export function showcaseHillTowSheet(): readonly Command[] {
  const show = { discipline: "architecture", groupDisplay: { [HILL_TOW_GROUP]: "show" } } as const;
  const road = "showcase-hill-tow-road", floor = "showcase-hill-tow-floor", viewId = "view-g481-slope", planId = "view-g481-plan", scheduleId = "view-g481-answers";
  const leanDeg = Math.atan(rise) * 180 / Math.PI, length = Math.hypot(1, rise), low = -5600;
  /** On the slope, `mm` along it from the dumper's middle. */
  const along = (mm: number) => ({ position: at(0, mm / length), offsetMm: (mm / length - low) * rise });
  const place = (id: string, mark: string, type: "dumper" | "trailer", where: { readonly position: { readonly x: number; readonly y: number }; readonly offsetMm?: number }, more: object): Command =>
    ({ type: "place_part", partId: `showcase-hill-tow-${id}`, typeId: `showcase-hill-tow-${type}-type`, levelId: "L1", mark, rotationDeg: 0, ...where, ...more });
  const parts = ["dumper-1", "trailer-1", "dumper-2", "trailer-2"].map((id) => `showcase-hill-tow-${id}`);
  const level = { x: 9000, y: 0 };
  return [
    { type: "create_group", groupId: HILL_TOW_GROUP, name: "G-481 Towing up a slope", description: "A sample dumper and trailer, on a slope and on the level; show on their own views only.", defaultVisibility: "hide" },
    { type: "create_element", elementId: road, levelId: "L1", kind: "slab", baseOffsetMm: 0, placement: { kind: "area", outline: [at(-1700, low), at(1700, low), at(1700, 2600), at(-1700, 2600)], slope: { directionDeg: 90, rise } }, size: { thicknessMm: 150 } },
    { type: "create_element", elementId: floor, levelId: "L1", kind: "slab", placement: { kind: "area", outline: [at(level.x - 5400, -1400), at(level.x + 2300, -1400), at(level.x + 2300, 1400), at(level.x - 5400, 1400)] }, size: { thicknessMm: 150 } },
    place("dumper-1", "HILL-1", "dumper", along(0), { values: { lean: leanDeg }, partType: towingDumper() }),
    place("trailer-1", "TOW-1", "trailer", along(-hitchBehind), { values: { lean: leanDeg }, partType: trailer() }),
    place("dumper-2", "HILL-2", "dumper", { position: at(level.x, level.y) }, { rotationDeg: -90 }),
    place("trailer-2", "TOW-2", "trailer", { position: at(level.x - hitchBehind, level.y) }, { rotationDeg: -90 }),
    { type: "assign_elements_to_group", groupId: HILL_TOW_GROUP, ids: [road, floor, ...parts] },
    {
      type: "create_3d_view", viewId, name: "Up a 10% slope", projection: "perspective", showCropBox: false,
      camera: { eye: { ...at(11_500, -3800), z: 2500 }, target: { ...at(0, -1500), z: 1000 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 30, orthoHeightMm: 5000 },
      cropBox: { center: { ...at(0, -1500), z: 1500 }, halfSize: { x: 1750, y: 4150, z: 1900 }, rotationDeg: 0 },
    },
    { type: "set_view_properties", viewId, props: { ...show, visualStyle: "shaded_edges", detailLevel: "fine" } },
    { type: "create_view", viewId: planId, name: "Standing level, from above", viewType: "floor_plan", crop: { min: at(level.x - 5400, -1700), max: at(level.x + 2300, 1700) }, props: { ...show, level: "Level 1", scale: 50 } },
    { type: "create_sheet", sheetId, number: "G-481", name: "WILL IT PULL THE HILL", discipline: "general", group: "Coordination", sortOrder: 8481, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-g481-slope", sheetId, viewId, center: { x: 99, y: 74 }, scale: 57 },
    { type: "place_viewport", viewportId: "vp-g481-plan", sheetId, viewId: planId, center: { x: 264, y: 74 }, scale: 50 },
    { type: "set_viewport_north_arrow", viewportId: "vp-g481-plan", show: false },
    {
      type: "create_view", viewId: scheduleId, name: "Recorded towing answers", viewType: "schedule",
      props: { discipline: "general", scheduleV2: {
        name: "ON A 10% SLOPE, WITH GRIP STATED AS 0.45 TO 0.55",
        source: { kind: "static", columns: COLUMNS.map(({ key, label }) => ({ key, label })),
          rows: RECORDED_HILL_TOWS.map(([label, a]) => ({
            label, need: a.grip.map((n) => n.toFixed(2)).join(" to "), up: answer(a.up), sure: `${a.sureUpToPct.toFixed(1)}%`, not: `${a.sureNotAtPct.toFixed(1)}%`,
            hold: a.hold === a.down ? answer(a.hold) : `${answer(a.hold)}, ${answer(a.down)}`, spinning: a.spinning,
          })) },
        columns: COLUMNS.map(({ key, label, widthMm }) => ({ id: key, kind: "field" as const, path: key, heading: label, widthMm })),
        filters: [], sort: [], groups: [], grandTotals: false, itemize: true, presentation: { kind: "list" }, display: { textSizeMm: 2.6, emptyText: "-" },
      } },
    },
    { type: "place_viewport", viewportId: "vp-g481-answers", sheetId, viewId: scheduleId, center: { x: 181, y: 164 }, title: "none" },
    {
      type: "create_text_note", itemId: "note-g481-hill-tow", ownerId: sheetId, at: { x: 22, y: 202 }, width: 318, textSize: 2.6,
      paragraphs: [
        { runs: [{ text: "READING IT. ", bold: true }, { text: "Same machine, same trailer, same hill. Only the driving wheels change. The grip to go up is the push along the slope over the load on the wheels that give it, so the lightly loaded rear axle needs the most. Met means the lowest stated grip covers the highest need. Not proven means it isn't sure either way. Up to the first slope it is sure to climb, and at the second it is sure not to." }] },
        { runs: [{ text: "INPUTS. ", bold: true }, { text: "Wheel places come from HILL-2, the same dumper standing level. Made up, no maker's: the dumper from G-480 at 4,200 to 4,600 kg, a trailer of 1,800 to 2,000 kg on one axle 2,300 mm behind the hitch, drag 0.02 to 0.03 of the load on each wheel, grip 0.45 to 0.55 before it slips and 0.25 to 0.30 once it spins. Both dumper axles brake, and the trailer has no brakes." }] },
        { runs: [{ text: "NOT CHECKED: ", bold: true }, { text: "starting, speeding up, hard braking, turning, bumps, wind, engine, brake or hitch strength, or folding up at the hitch. There is no table of surfaces: the grip and drag are whatever you state. Compare it with a slow pull on the real slope. Run check-hill-tow to work these out again, or give checks.hillTow your own." }] },
      ],
    },
  ];
}
