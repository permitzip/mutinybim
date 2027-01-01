// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { RECORDED_WHEEL_LOADS } from "./showcase-wheel-loads.recorded";

const sheetId = "sheet-g480-wheel-loads";
/** Samples, so the building's own schedules leave them out. */
export const WHEEL_LOADS_GROUP = "group-g480-wheel-loads";
const origin = { x: 60_000, y: 860_000 };
const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
const ANSWERS: Readonly<Record<string, string>> = { met: "MET", short: "SHORT", not_proven: "NOT PROVEN" };
const LOADS = [
  ["front_wheel_left", "FRONT LEFT"], ["front_wheel_right", "FRONT RIGHT"], ["rear_wheel_left", "REAR LEFT"], ["rear_wheel_right", "REAR RIGHT"], ["front", "FRONT AXLE"], ["rear", "REAR AXLE"],
].map(([key = "", label = ""]) => ({ key, label, widthMm: 32 }));
const COLUMNS = [{ key: "label", label: "CASE", widthMm: 86 }, ...LOADS, { key: "verdict", label: "ANSWER", widthMm: 32 }];
const range = (load: readonly number[] | null | undefined) => (load ? load.map((n) => n.toFixed(1)).join(" to ") : "tips");

/**
 * G-480: how hard each wheel of a site dumper presses on the ground, as `checks.wheelLoads` answers it from the modeled
 * wheels. This package runs no checks, so bim-script's wheel-loads test asks for real in this Showcase and fails when
 * one of the recorded answers is off.
 */
export function showcaseWheelLoadsSheet(): readonly Command[] {
  const show = { discipline: "architecture", groupDisplay: { [WHEEL_LOADS_GROUP]: "show" } } as const;
  const floor = "showcase-wheel-loads-floor", viewId = "view-g480-dumpers", planId = "view-g480-plan", scheduleId = "view-g480-loads";
  const dumper = (n: 1 | 2, x: number, tip: number): Command =>
    ({ type: "place_part", partId: `showcase-wheel-loads-dumper-${n}`, typeId: "showcase-yard-dumper-type", levelId: "L1", position: at(x, 0), rotationDeg: 0, mark: `WHEELS-${n}`, values: { tip } });
  return [
    { type: "create_group", groupId: WHEEL_LOADS_GROUP, name: "G-480 Wheel loads", description: "Two sample dumpers; show on their own views only.", defaultVisibility: "hide" },
    { type: "create_element", elementId: floor, levelId: "L1", kind: "slab", placement: { kind: "area", outline: [at(-1900, -2400), at(5700, -2400), at(5700, 2800), at(-1900, 2800)] }, size: { thicknessMm: 150 } },
    // The dumper from G-452: its skip down, and raised.
    dumper(1, 0, 0), dumper(2, 3800, 50),
    { type: "assign_elements_to_group", groupId: WHEEL_LOADS_GROUP, ids: [floor, "showcase-wheel-loads-dumper-1", "showcase-wheel-loads-dumper-2"] },
    {
      type: "create_3d_view", viewId, name: "Two dumpers, skip down and raised", projection: "perspective", showCropBox: false,
      camera: { eye: { ...at(-4300, 7600), z: 3300 }, target: { ...at(1900, 0), z: 900 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 38, orthoHeightMm: 6000 },
      cropBox: { center: { ...at(1900, 200), z: 1400 }, halfSize: { x: 3800, y: 2600, z: 1700 }, rotationDeg: 0 },
    },
    { type: "set_view_properties", viewId, props: { ...show, visualStyle: "shaded_edges", detailLevel: "fine" } },
    { type: "create_view", viewId: planId, name: "From above, front at the top", viewType: "floor_plan", crop: { min: at(-1900, -2400), max: at(5700, 2800) }, props: { ...show, level: "Level 1", scale: 50 } },
    { type: "create_sheet", sheetId, number: "G-480", name: "LOAD ON EACH WHEEL", discipline: "general", group: "Coordination", sortOrder: 8480, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-g480-dumpers", sheetId, viewId, center: { x: 102, y: 71 }, scale: 58 },
    { type: "place_viewport", viewportId: "vp-g480-plan", sheetId, viewId: planId, center: { x: 264, y: 71 }, scale: 50 },
    { type: "set_viewport_north_arrow", viewportId: "vp-g480-plan", show: false },
    {
      type: "create_view", viewId: scheduleId, name: "Recorded wheel loads", viewType: "schedule",
      props: { discipline: "general", scheduleV2: {
        name: "LOAD SQUARE TO THE GROUND IN kN, LOWEST TO HIGHEST",
        source: { kind: "static", columns: COLUMNS.map(({ key, label }) => ({ key, label })),
          rows: RECORDED_WHEEL_LOADS.map(([label, { verdict, kN }]) => ({ label, ...Object.fromEntries(LOADS.map(({ key }) => [key, range(kN[key])])), verdict: ANSWERS[verdict] ?? verdict })) },
        columns: COLUMNS.map(({ key, label, widthMm }) => ({ id: key, kind: "field" as const, path: key, heading: label, widthMm })),
        filters: [], sort: [], groups: [], grandTotals: false, itemize: true, presentation: { kind: "list" }, display: { textSizeMm: 2.6, emptyText: "-" },
      } },
    },
    { type: "place_viewport", viewportId: "vp-g480-loads", sheetId, viewId: scheduleId, center: { x: 181, y: 172 }, title: "none" },
    {
      type: "create_text_note", itemId: "note-g480-wheel-loads", ownerId: sheetId, at: { x: 22, y: 208 }, width: 318, textSize: 2.6,
      paragraphs: [
        { runs: [{ text: "READING IT. ", bold: true }, { text: "Balance settles each axle, but not how four wheels share. A low spot under one sends its load to the others, so each wheel has a range, never an even split. From 0.0 means that wheel may carry nothing. An axle that pivots at its middle leaves three supports, so on level ground the ranges close in." }] },
        { runs: [{ text: "THE ANSWER ", bold: true }, { text: "is against sample limits: at most 34 kN on the front axle and at least 9 kN on the rear. Going down 15% some of the cases keep to them and some don't, so it isn't proven. In the last row the center of mass is ahead of the front wheels: WHEELS-2 tips over them and its rear wheels lift, so it has no loads to give." }] },
        { runs: [{ text: "INPUTS. ", bold: true }, { text: "Wheel places come from the modeled dumper. Made up, no maker's: 4,200 to 4,600 kg with its load, and a center of mass 50 mm either side of the middle, 200 to 350 mm ahead of it and 850 to 1,000 mm up. Raised, that is 950 to 1,100 mm ahead and 1,200 to 1,500 mm up. The tow pulls back 450 to 550 mm up." }] },
        { runs: [{ text: "NOT CHECKED: ", bold: true }, { text: "sliding, braking, turning, bumps, a load that shifts, tire squash, or what the floor can take. Compare it with the machine on wheel scales. Run check-wheel-loads to work these out again, or give checks.wheelLoads your own." }] },
      ],
    },
  ];
}
