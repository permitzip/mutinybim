// SPDX-License-Identifier: Apache-2.0
import { CalcRegistry } from "@permitzip/bim-calc";
import { FABRIC_DUCT_PARAM, FABRIC_DUCT_SCHEDULE, fabricDuctAirflow, PA_PER_IN_WC, systemPressure, type FabricDuctDetail } from "@permitzip/bim-pack-mechanical";
import type { Command, ModelState, PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const IN = 25.4;
const FT = 304.8;
// Far outside the campus, east of every other demo.
const X0 = 860_000;
const Y0 = 250_000;
const x = (ft: number) => X0 + Math.round(ft * FT);

export const FABRIC_DUCT_GROUP = "group-m406-fabric-duct";
export const FABRIC_DUCT_SYSTEM = "sys-m406-sa";
export const FABRIC_DUCT_SHEET = "sheet-m406";
export const FABRIC_DUCT_PLAN = "view-m406-fabric-duct";
export const FABRIC_DUCT_SCHEDULE_VIEW = "view-m406-fabric-duct-schedule";
export const FABRIC_DUCT_NOTE = "note-m406-fabric-duct";
export const FABRIC_DUCT_PART = "m406-fd-1";
export const FABRIC_DUCT_FAN = "m406-sf-6";
export const FABRIC_DUCT_CFM = 1600;
const FAN_TYPE = "showcase:supply-fan-20-round@1";
const DUCT_TYPE = "showcase:fabric-duct-20x40@1";

const DIAMETER_IN = 20;
const LENGTH_FT = 40;
const BOTTOM_FT = 11;
const HEAD_FT = 6;
const TERMINAL_FPM = 50;
/** The fabric duct's inlet end, from the fan. */
const START_FT = 10;
const CENTERLINE_MM = Math.round(BOTTOM_FT * FT + (DIAMETER_IN / 2) * IN);

const assumed = (value: number) => ({ value, assumed: true });
const jet = { constant: assumed(6), area: "free", temperature_constant: assumed(4) };
/** Made up, and marked as assumed. Real work uses the manufacturer's tested coefficients. */
export const FABRIC_DUCT_INPUTS = {
  diameter_in: DIAMETER_IN,
  length_ft: LENGTH_FT,
  cfm: FABRIC_DUCT_CFM,
  static_in_wc: 0.55,
  roughness_ft: { value: 0.0004, source: "ASHRAE Handbook—HVAC Applications (2023), ch. 58, no internal frame" },
  rows: [
    ...[4, 8].map((clock) => ({ name: `${clock} o'clock`, clock, outlet: "orifice", diameter_in: 2, discharge_coefficient: assumed(0.65), count: 16, jet })),
    { name: "6 o'clock", clock: 6, outlet: "orifice", diameter_in: 2, discharge_coefficient: assumed(0.65), count: 8, jet },
  ],
  terminal_velocity_fpm: TERMINAL_FPM,
  bottom_height_ft: BOTTOM_FT,
  speed_at_height_ft: HEAD_FT,
  conditions: [{ name: "Cool", supply_f: 55, room_f: 75 }, { name: "Warm", supply_f: 95, room_f: 70 }],
};

/** What the sheet draws and prints: the calculation itself, run on the inputs above. */
export function fabricDuctResult(model: ModelState): FabricDuctDetail {
  const r = new CalcRegistry().register(fabricDuctAirflow).run({ calc: "mech.fabric_duct_airflow", inputs: FABRIC_DUCT_INPUTS, model });
  if (!r.ok || !r.run.detail) throw new Error(`M-406: ${r.ok ? r.run.issues.map((i) => i.message).join(" ") : r.reason}`);
  return r.run.detail as FabricDuctDetail;
}

const source: PartTypeDefinition["source"] = { kind: "builtin", libraryVersion: "showcase" };

const fanType = (): PartTypeDefinition => ({
  familyName: "Supply fan, cabinet",
  typeName: "20 in. round outlet, 1,600 CFM",
  category: "mechanical_equipment",
  description: "Showcase cabinet supply fan with one 20 in. round side outlet.",
  typeParams: [
    { name: "airflow", label: "Airflow", kind: "number", unit: "cfm", min: 0 },
    { name: "static_pressure", label: "External static pressure", kind: "number", unit: "in_wc", min: 0 },
  ],
  typeValues: { airflow: FABRIC_DUCT_CFM, static_pressure: 0.75 },
  instanceParams: [],
  tagFields: ["mark"],
  connectors: [{ id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", position: [450, 0, 400], direction: [1, 0, 0], shape: "round", diameter: DIAMETER_IN * IN, flowDirection: "out", role: "source" }],
  geometry: [{ kind: "box", center: [0, 0, 400], size: [900, 900, 800] }],
  symbol: [
    { kind: "rect", center: [0, 0], size: [900, 900], fill: "mask", pen: "medium" },
    { kind: "circle", center: [0, 0], radius: 280 },
  ],
  source,
});

/** A 40 ft round duct with its outlets drawn where the calculation puts them. */
function ductType(result: FabricDuctDetail): PartTypeDefinition {
  const length = LENGTH_FT * FT;
  const radius = (DIAMETER_IN / 2) * IN;
  const holes = result.rows.flatMap((r) => {
    const turn = ((r.clock - 6) / 12) * 2 * Math.PI;
    return r.outlets.map((o) => ({ along: o.atFt * FT - length / 2, across: Math.sin(turn) * radius, up: radius - Math.cos(turn) * radius, r: (r.diameterIn / 2) * IN }));
  });
  return {
    familyName: "Fabric duct",
    typeName: "20 in. x 40 ft",
    category: "air_terminal",
    description: "Showcase fabric duct with made-up orifices. It is an air terminal, so its airflow reaches the duct run and the schedule.",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [{ id: "inlet", label: "Inlet", domain: "duct", systemKind: "supply_air", position: [-length / 2, 0, radius], direction: [-1, 0, 0], shape: "round", diameter: 2 * radius, flowDirection: "in" }],
    geometry: [
      { kind: "cylinder", center: [0, 0, radius], radius, height: length, axis: "x" },
      ...holes.map((h) => ({ kind: "cylinder" as const, center: [h.along, h.across, h.up] as [number, number, number], radius: h.r, height: 20, axis: "z" as const })),
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [length, 2 * radius], fill: "mask", pen: "medium" },
      ...holes.map((h) => ({ kind: "circle" as const, center: [h.along, h.across] as [number, number], radius: h.r })),
    ],
    source,
  };
}

/** M-406: SF-6 feeds FD-1 through 10 ft of round duct, and FD-1 takes what `mechanical.fabricDuct` writes. Hidden in every other view. */
export function showcaseFabricDuctRuns(model: ModelState): readonly Command[] {
  const result = fabricDuctResult(model);
  const most = (pick: (r: FabricDuctDetail["rows"][number]) => number | null) => Math.max(...result.rows.map((r) => pick(r) ?? 0));
  const level = "L1";
  return [
    { type: "save_part_types", label: "Supply fan and fabric duct (M-406 demo)", types: [{ typeId: FAN_TYPE, definition: fanType() }, { typeId: DUCT_TYPE, definition: ductType(result) }] },
    { type: "place_part", partId: FABRIC_DUCT_FAN, typeId: FAN_TYPE, levelId: level, position: pt(X0, Y0), offsetMm: CENTERLINE_MM - 400, mark: "SF-6" },
    { type: "place_part", partId: FABRIC_DUCT_PART, typeId: DUCT_TYPE, levelId: level, position: pt(x(START_FT + LENGTH_FT / 2), Y0), offsetMm: CENTERLINE_MM - (DIAMETER_IN / 2) * IN, mark: "FD-1" },
    { type: "route_run", idPrefix: "m406-sa", levelId: level, domain: "duct", size: { shape: "round", diameter: DIAMETER_IN * IN }, elevationMm: CENTERLINE_MM, system: { id: FABRIC_DUCT_SYSTEM, kind: "supply_air", name: "Supply Air (M-406 demo)" }, insulation: null, points: [], from: { kind: "part", partId: FABRIC_DUCT_FAN, connectorId: "supply" }, to: { kind: "part", partId: FABRIC_DUCT_PART, connectorId: "inlet" } },
    {
      type: "set_element_values",
      elementIds: [FABRIC_DUCT_PART],
      values: {
        "mechanical.airflow": FABRIC_DUCT_CFM,
        "mechanical.pressure_drop": result.inletStaticInWc,
        "mechanical.pressure_drop_airflow": FABRIC_DUCT_CFM,
        [FABRIC_DUCT_PARAM.outlets]: "40 x 2 in. orifices at 4, 6 and 8 o'clock",
        [FABRIC_DUCT_PARAM.outletVelocity]: most((r) => Math.max(...r.outlets.map((o) => o.velocityFpm))),
        [FABRIC_DUCT_PARAM.unevenness]: result.unevennessPct,
        [FABRIC_DUCT_PARAM.throw]: most((r) => r.rowThrowFt),
        [FABRIC_DUCT_PARAM.throwTo]: TERMINAL_FPM,
        [FABRIC_DUCT_PARAM.speedAtHeight]: most((r) => r.rowSpeedAtHeightFpm),
        [FABRIC_DUCT_PARAM.basis]: `${result.assumed.length} assumed, not confirmed`,
      },
    },
  ];
}

const id = (key: string) => `m406-${key}`;
const words = (key: string, at: { x: number; y: number }, text: string, textSize = 3.2): Command => ({ type: "add_drawing_item", itemId: id(key), ownerId: FABRIC_DUCT_SHEET, shape: "text", points: [at], text, textSize });
const line = (key: string, points: readonly { x: number; y: number }[], weight: "thin" | "medium"): Command => ({ type: "add_drawing_item", itemId: id(key), ownerId: FABRIC_DUCT_SHEET, shape: points.length > 2 ? "polyline" : "line", points: [...points], lineStyle: { weight } });

function table(key: string, at: { x: number; y: number }, title: string, columns: readonly { readonly head: string; readonly width: number }[], rows: readonly (readonly string[])[]): Command[] {
  const ROW = 9;
  const left = columns.map((_, i) => columns.slice(0, i).reduce((n, c) => n + c.width, 0));
  const width = columns.reduce((n, c) => n + c.width, 0);
  const height = ROW * (rows.length + 1);
  return [
    words(`${key}-title`, pt(at.x, at.y - 3), title, 3.6),
    { type: "add_drawing_item", itemId: id(`${key}-frame`), ownerId: FABRIC_DUCT_SHEET, shape: "rect", points: [at, pt(at.x + width, at.y + height)], lineStyle: { weight: "medium" } },
    ...columns.slice(1).map((_, i) => line(`${key}-col-${i}`, [pt(at.x + (left[i + 1] ?? 0), at.y), pt(at.x + (left[i + 1] ?? 0), at.y + height)], "thin")),
    ...[columns.map((c) => c.head), ...rows].flatMap((cells, r) => [
      ...(r > 0 ? [line(`${key}-row-${r}`, [pt(at.x, at.y + ROW * r), pt(at.x + width, at.y + ROW * r)], r === 1 ? "medium" : "thin")] : []),
      ...cells.map((text, c) => words(`${key}-${r}-${c}`, pt(at.x + (left[c] ?? 0) + 2, at.y + ROW * r + 6), text)),
    ]),
  ];
}

/** Static pressure along the duct, drawn under the plan at the plan's own scale so each point sits below its place on the duct. */
function pressureChart(at: { x: number; y: number }, mmPerFt: number, result: FabricDuctDetail): Command[] {
  const HEIGHT = 48;
  const TOP = 0.6;
  const px = (ft: number) => at.x + ft * mmPerFt;
  const py = (inWc: number) => at.y + HEIGHT * (1 - inWc / TOP);
  const points = result.profile.map((p) => pt(px(p.atFt), py(p.staticInWc)));
  return [
    words("chart-title", pt(at.x, at.y - 4), "STATIC PRESSURE ALONG THE DUCT, IN. W.G.", 3.6),
    ...[0, 0.2, 0.4, 0.6].flatMap((v) => [line(`chart-y-${v * 10}`, [pt(px(0), py(v)), pt(px(LENGTH_FT), py(v))], v === 0 ? "medium" : "thin"), words(`chart-yl-${v * 10}`, pt(at.x - 9, py(v) + 1.2), v.toFixed(1))]),
    ...[0, 10, 20, 30, 40].map((ft) => words(`chart-xl-${ft}`, pt(px(ft) - 3, py(0) + 6), `${ft} FT`)),
    line("chart-line", points, "medium"),
    words("chart-first", pt(px(0) + 2, py(result.inletStaticInWc) - 3), `INLET ${result.inletStaticInWc.toFixed(3)}`),
    words("chart-last", pt(px(LENGTH_FT) + 3, py(result.endStaticInWc) + 1.2), `CLOSED END ${result.endStaticInWc.toFixed(3)}`),
  ];
}

/** M-406: the plan, the pressure along the duct, the outlets, the room results and the schedule. Run after `showcaseFabricDuctRuns`. */
export function showcaseFabricDuctSheet(model: ModelState): readonly Command[] {
  const groupId = FABRIC_DUCT_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting") && el.id.startsWith("m406-"))
    .map((el) => el.id);
  const result = fabricDuctResult(model);
  const report = systemPressure(model, FABRIC_DUCT_SYSTEM);
  if (!report?.calculable || report.requiredEspInWc === null) throw new Error(`M-406: ${report?.reason ?? "the supply system has no pressure report"}`);
  const ductInWc = report.criticalPath.filter((s) => report.elements[s.elementId]?.kind !== "part").reduce((n, s) => n + s.lossPa, 0) / PA_PER_IN_WC;
  const side = result.rows[0];
  const down = result.rows[2];
  if (!side || !down) throw new Error("M-406: the fabric duct has no rows");
  const CROP = { from: -3, to: 53 };
  const MM_PER_FT = FT / 48;
  const plan = { x: 60 + ((CROP.to - CROP.from) / 2) * MM_PER_FT, y: 80 };
  const inletOnSheet = plan.x + (START_FT - (CROP.from + CROP.to) / 2) * MM_PER_FT;
  const fpm = (v: number | null | undefined) => (v === null || v === undefined ? "–" : String(v));
  const speeds = (r: FabricDuctDetail["rows"][number]) => [`${r.count} x ${r.diameterIn} in.`, `${r.minCfm.toFixed(1)} to ${r.maxCfm.toFixed(1)}`, `${fpm(r.rowThrowFt)} ft`, `${fpm(r.oneOutletThrowFt)} ft`, fpm(r.rowSpeedAtHeightFpm), fpm(r.oneOutletSpeedAtHeightFpm), fpm(r.conditions[0]?.speedAtHeightFpm), fpm(r.conditions[1]?.speedAtHeightFpm)];
  return [
    { type: "create_group", groupId, name: "M-406 Fabric duct", description: "A supply fan and a fabric duct with orifices, shown only on M-406.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    { type: "create_sheet", sheetId: FABRIC_DUCT_SHEET, number: "M-406", name: "FABRIC DUCT: OUTLETS AND PRESSURE", discipline: "mechanical", group: "Mechanical", sortOrder: 417 },
    {
      type: "create_view", viewId: FABRIC_DUCT_PLAN, name: "FD-1 fabric duct", viewType: "floor_plan",
      crop: { min: pt(x(CROP.from), Y0 - 4 * FT), max: pt(x(CROP.to), Y0 + 4 * FT) },
      props: { level: "Level 1", discipline: "mechanical", scale: 48, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    {
      type: "create_view", viewId: FABRIC_DUCT_SCHEDULE_VIEW, name: "Fabric Duct Schedule (M-406)", viewType: "schedule",
      props: { discipline: "mechanical", scheduleV2: { ...FABRIC_DUCT_SCHEDULE, name: "FABRIC DUCT SCHEDULE", filters: [...FABRIC_DUCT_SCHEDULE.filters, { path: "group_id", op: "equals", value: groupId }] } },
    },
    { type: "place_viewport", viewportId: "vp-m406-plan", sheetId: FABRIC_DUCT_SHEET, viewId: FABRIC_DUCT_PLAN, center: plan, scale: 48 },
    { type: "place_viewport", viewportId: "vp-m406-schedule", sheetId: FABRIC_DUCT_SHEET, viewId: FABRIC_DUCT_SCHEDULE_VIEW, center: { x: 400, y: 275 } },
    ...pressureChart(pt(inletOnSheet, 150), MM_PER_FT, result),
    ...table("outlets", pt(60, 345), "EACH OUTLET, 4 O'CLOCK ROW (8 O'CLOCK IS THE SAME)", [{ head: "FROM INLET, FT", width: 44 }, { head: "STATIC, IN. W.G.", width: 44 }, { head: "CFM", width: 24 }, { head: "VELOCITY, FPM", width: 44 }],
      side.outlets.filter((_, i) => i % 3 === 0).map((o) => [o.atFt.toFixed(2), o.staticInWc.toFixed(3), o.cfm.toFixed(1), o.velocityFpm.toFixed(0)])),
    ...table("rooms", pt(290, 345), `IN THE ROOM: THROW TO ${TERMINAL_FPM} FPM, AND AIR SPEED ${HEAD_FT} FT ABOVE THE FLOOR`, [{ head: "ROW", width: 28 }, { head: "OUTLETS", width: 32 }, { head: "CFM EACH", width: 38 }, { head: "THROW, ROW", width: 38 }, { head: "THROW, ONE", width: 38 }, { head: "FPM, ROW", width: 32 }, { head: "FPM, ONE", width: 32 }, { head: "ONE, 55 °F AIR", width: 44 }, { head: "ONE, 95 °F AIR", width: 44 }],
      result.rows.map((r) => [r.name, ...speeds(r)])),
    {
      type: "create_text_note", itemId: FABRIC_DUCT_NOTE, ownerId: FABRIC_DUCT_SHEET, at: { x: 470, y: 58 }, width: 300, textSize: 3.4,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: WHAT EVERY OUTLET OF A FABRIC DUCT DELIVERS", bold: true }] },
        { runs: [{ text: `FD-1 delivers ${FABRIC_DUCT_CFM.toLocaleString("en-US")} CFM through 40 outlets and needs ${result.inletStaticInWc.toFixed(2)} in. w.g. at its inlet. As air leaves, the duct slows down and velocity pressure returns as static pressure, so the last outlet delivers ${side.outlets[side.outlets.length - 1]?.cfm.toFixed(1)} CFM and the first ${side.outlets[0]?.cfm.toFixed(1)}: a spread of ${side.unevennessPct}%.` }] },
        { runs: [{ text: `Its airflow is on the duct run. SF-6 needs ${report.requiredEspInWc.toFixed(2)} in. w.g. of external static pressure: ${ductInWc.toFixed(3)} for the round duct, and the rest for FD-1.` }] },
        { runs: [{ text: `Neighbouring jets merge as they spread. One outlet at 4 o'clock slows to ${TERMINAL_FPM} fpm in ${side.oneOutletThrowFt} ft, and the merged row in ${side.rowThrowFt} ft. Straight below the 6 o'clock row the air is still at ${down.rowSpeedAtHeightFpm} fpm ${HEAD_FT} ft above the floor, which people would feel as a draft.` }] },
        { runs: [{ text: "Warm and cool air are worked out for one outlet on its own, pointing straight down. A dash means no published equation was found: not for angled warm or cool jets, nor for merged ones." }] },
        { runs: [{ text: `The discharge, jet, temperature and static regain coefficients are assumed (${result.assumed.length} entries), and the schedule says so. Use the manufacturer's tested values.` }] },
        { runs: [{ text: "Methods: ASHRAE Handbook—Fundamentals (2025) ch. 20 and 21; HVAC Applications (2023) ch. 58; Li et al. (1993) for warm and cool jets; Jiang et al. (2023) for merged jets. An engineering estimate for a licensed engineer to review. The fabric-duct-airflow example builds a duct like this with mechanical.fabricDuct." }] },
      ],
    },
  ];
}
