/**
 * @jest-environment node
 *
 * Chart views (#2505): a stored definition drawn from the model. What a chart
 * shows, when its sheet redraws, what it refuses in words, and that a source
 * and an axis system come from an add-on with no kernel edit.
 */
import { z } from "zod";
import {
  CHART_SOURCE_POINT,
  CHART_SPACE_POINT,
  DEFAULT_SETTINGS,
  VIEW_CHART_FEATURE,
  asRevision,
  buildSheetSceneFor,
  chartDefinitionSchema,
  chartSources,
  commandSchema,
  defineChartSource,
  defineChartSpace,
  evaluateChart,
  executeCommand,
  sceneToSvg,
  sheetDependsOn,
  withUpgradePolicy,
  type ChartDefinition,
  type ChartDrawing,
  type ChartStatus,
  type ModelState,
  type Primitive,
} from "../src";
import { roundStep } from "../src/charts/axis";
import { toDocumentRecord } from "../src/commands/views";
import { contribute, definePack, PackSet, withPackSet } from "../src/packs";
import type { ScheduleDefinitionV2 } from "../src/schedules/definition";

const FT = 304.8;

function emptyModel(units: "imperial" | "metric" = "imperial"): ModelState {
  return { modelId: "charts", revision: asRevision(0), elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem: units } };
}

function run(model: ModelState, ...raw: unknown[]): ModelState {
  return raw.reduce<ModelState>((m, command) => {
    const res = withUpgradePolicy(() => true, () => executeCommand(m, commandSchema.parse(command)));
    if (!res.ok) throw new Error(res.error.message);
    return res.model;
  }, model);
}

function refused(model: ModelState, raw: unknown, reads: (feature: string) => boolean = () => true): string {
  const res = withUpgradePolicy(reads, () => executeCommand(model, commandSchema.parse(raw)));
  if (res.ok) throw new Error("Expected a refusal");
  return res.error.message;
}

type Cell = string | number | null;
function table(columns: readonly { id: string; label: string; unit?: string }[], rows: readonly (readonly Cell[])[]): ChartDefinition["sources"][number] {
  return { id: "t", source: "table", params: { columns: columns.map((c) => ({ ...c })), rows: rows.map((r) => [...r]) } };
}

function chart(def: Omit<Partial<ChartDefinition>, "layers"> & { layers: readonly (Partial<ChartDefinition["layers"][number]> & { mark: string; fields: Record<string, string> })[] }): ChartDefinition {
  return chartDefinitionSchema.parse({ v: 1, space: "xy", sources: [table([{ id: "a", label: "A" }], [])], ...def, layers: def.layers.map((l, i) => ({ id: `l${i}`, source: "t", ...l })) });
}

const OPTS = { projectName: "Charts" };

function drawn(def: ChartDefinition, model = emptyModel()): ChartDrawing {
  const result = evaluateChart(model, def);
  if ("refused" in result) throw new Error(result.refused);
  return result.drawing;
}

function why(def: ChartDefinition, model = emptyModel()): string {
  const result = evaluateChart(model, def);
  if (!("refused" in result)) throw new Error("Expected a refusal");
  return result.refused;
}

const LOADS = table(
  [{ id: "level", label: "LEVEL" }, { id: "part", label: "PART" }, { id: "load", label: "LOAD", unit: "MBH" }],
  [["Level 1", "Walls", 10], ["Level 1", "Glass", 30], ["Level 2", "Walls", 20], ["Level 2", "Glass", null], ["Level 3", "Walls", -5], ["Level 3", "Glass", 12]],
);
const MBH = 293.0710701722222;

const wallSchedule: ScheduleDefinitionV2 = {
  name: "Walls",
  source: { kind: "classes", classes: ["arch.wall"], includeSubclasses: true },
  columns: [
    { id: "wall", kind: "field", path: "mark", heading: "WALL" },
    { id: "len", kind: "field", path: "qto.length", heading: "LENGTH" },
  ],
  filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.5, emptyText: "NONE" },
};
const wall = (elementId: string, lengthFt: number) => ({ type: "create_element", elementId, kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: lengthFt * FT, y: 0 } } });
const wallChart = chart({ sources: [{ id: "t", source: "schedule", params: { viewId: "sched" } }], layers: [{ mark: "scatter", fields: { x: "len", y: "len" } }] });

function sheeted(def: ChartDefinition, ...before: unknown[]): ModelState {
  return run(
    emptyModel(),
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    ...before,
    { type: "create_sheet", sheetId: "s1", number: "M-601", name: "Charts" },
    { type: "create_view", viewId: "c1", name: "Loads by level", viewType: "chart", props: { chart: def } },
    { type: "place_viewport", viewportId: "vp1", sheetId: "s1", viewId: "c1", center: { x: 250, y: 200 } },
  );
}

const texts = (prims: readonly Primitive[]) => prims.flatMap((p) => (p.kind === "text" ? [p.text] : []));

describe("chart axes and marks", () => {
  it("rounds steps in the unit a person reads and keeps values in SI", () => {
    const d = drawn(chart({ sources: [LOADS], layers: [{ mark: "bar", fields: { x: "level", y: "load", series: "part" } }] }));
    expect(d.x.categories).toEqual(["Level 1", "Level 2", "Level 3"]);
    expect(d.y.label).toBe("LOAD (MBH)");
    expect(d.y.ticks.map((t) => t.label)).toEqual(["-5", "0", "5", "10", "15", "20", "25", "30"]);
    expect(d.y.max).toBeCloseTo(30 * MBH, 6);
    expect(d.series.map((s) => [s.label, s.slot])).toEqual([["Walls", 0], ["Glass", 1]]);
    expect(d.notes).toEqual(["1 row has no value"]);
    expect([0.7, 1, 1.3, 2.2, 30, 0.031].map(roundStep)).toEqual([1, 1, 2, 2.5, 50, 0.05]);
  });

  it("reads in metric when the model does", () => {
    const d = drawn(chart({ sources: [table([{ id: "x", label: "HOUR", unit: "h" }, { id: "y", label: "ROOM", unit: "degF" }], [[0, 68], [12, 77]])], axes: { x: { scale: "time" } }, layers: [{ mark: "line", fields: { x: "x", y: "y" } }] }), emptyModel("metric"));
    expect(d.y.label).toBe("ROOM (°C)");
    expect(d.y.ticks[0]).toMatchObject({ label: "20" });
    expect(d.x.ticks.map((t) => t.label)).toContain("06:00");
  });

  it("prints feet and inches on a length axis", () => {
    const d = drawn(chart({ sources: [table([{ id: "x", label: "X" }, { id: "y", label: "HEIGHT", unit: "ft" }], [[1, 8], [2, 12]])], layers: [{ mark: "line", fields: { x: "x", y: "y" } }] }));
    expect(d.y.label).toBe("HEIGHT");
    expect(d.y.ticks[0]?.label).toBe("8'-0\"");
  });

  it("piles stacked bars up from zero, negatives down, in one place", () => {
    const d = drawn(chart({ sources: [LOADS], layers: [{ mark: "bar", stacked: true, fields: { x: "level", y: "load", series: "part" } }] }));
    expect(d.barSlots).toBe(1);
    const [walls, glass] = d.series;
    expect(walls?.points.map((p) => p && Math.round(p.y / MBH))).toEqual([10, 20, -5]);
    expect(glass?.points.map((p) => p && [Math.round((p.from ?? 0) / MBH), Math.round(p.y / MBH)])).toEqual([[10, 40], null, [0, 12]]);
    expect(d.y.max).toBeCloseTo(40 * MBH, 6);
  });

  it("lays bars down when the category is up the side", () => {
    const d = drawn(chart({ sources: [LOADS], layers: [{ mark: "bar", aggregate: "sum", fields: { y: "level", x: "load" } }] }));
    expect(d.barsLieDown).toBe(true);
    expect(d.series[0]?.points.map((p) => p && Math.round(p.x / MBH))).toEqual([40, 20, 7]);
  });

  it("counts rows, text included", () => {
    const d = drawn(chart({ sources: [LOADS], layers: [{ mark: "bar", aggregate: "count", fields: { x: "level", y: "part" } }] }));
    expect(d.series[0]?.points.map((p) => p?.y)).toEqual([2, 2, 2]);
  });

  it("breaks a line at a row with no value and says so", () => {
    const d = drawn(chart({ sources: [table([{ id: "x", label: "X" }, { id: "y", label: "Y" }], [[1, 1], [3, 3], [2, null]])], layers: [{ mark: "line", fields: { x: "x", y: "y" } }] }));
    expect(d.series[0]?.points.map((p) => p && p.x)).toEqual([1, null, 3]);
    expect(d.notes).toEqual(["1 row has no value"]);
  });

  it("marks decades on a logarithmic axis and says what zero lost", () => {
    const source = table([{ id: "x", label: "X" }, { id: "y", label: "Y" }], [[1, 3], [2, 700], [3, 0]]);
    const d = drawn(chart({ sources: [source], axes: { y: { scale: "log" } }, layers: [{ mark: "scatter", fields: { x: "x", y: "y" } }] }));
    expect(d.y.ticks.map((t) => t.label)).toEqual(["1", "2", "5", "10", "20", "50", "100", "200", "500", "1,000"]);
    expect(d.notes).toEqual(["1 value at or below zero isn't on the logarithmic axis"]);
    expect(why(chart({ sources: [source], axes: { y: { scale: "log" } }, layers: [{ mark: "bar", fields: { x: "x", y: "y" } }] }))).toMatch(/logarithmic axis has no zero/);
  });

  it("keeps a reference line on the axis it reads", () => {
    const d = drawn(chart({ sources: [LOADS], layers: [{ mark: "bar", fields: { x: "level", y: "load", series: "part" } }], references: [{ id: "cap", axis: "y", at: { value: 50, unit: "MBH" }, label: "Capacity" }, { id: "top", axis: "y", at: { source: "t", field: "load", aggregate: "max" } }] }));
    expect(d.y.max).toBeCloseTo(50 * MBH, 6);
    expect(d.references.map((r) => Math.round(r.at / MBH))).toEqual([50, 30]);
  });
});

describe("what a chart refuses, in words", () => {
  const bar = (fields: Record<string, string>, more = {}) => chart({ sources: [LOADS], layers: [{ mark: "bar", fields, ...more }] });
  it.each([
    ["rows that share a place", bar({ x: "level", y: "load" }), /2 rows at Level 1.*how to combine/],
    ["a column that is gone", bar({ x: "level", y: "cost" }), /column "cost".*no longer has/],
    ["two text axes", bar({ x: "level", y: "part" }), /must be a number/],
    ["a mark from a newer version", chart({ sources: [LOADS], layers: [{ mark: "violin", fields: { x: "level", y: "load" } }] }), /"violin".*Update/],
    ["an unknown field", bar({ x: "level", y: "load", size: "load" }), /"size"/],
    ["a source from a missing add-on", chart({ sources: [{ id: "t", source: "acme.runs" }], layers: [{ mark: "line", fields: { x: "a", y: "b" } }] }), /acme, which isn't loaded here/],
  ])("%s", (_name, def, words) => expect(why(def)).toMatch(words));

  it("adds loads but never temperatures", () => {
    const temps = table([{ id: "x", label: "X" }, { id: "t", label: "SUPPLY", unit: "degF" }], [["A", 55], ["A", 57]]);
    expect(why(chart({ sources: [temps], layers: [{ mark: "bar", aggregate: "sum", fields: { x: "x", y: "t" } }] }))).toMatch(/SUPPLY can't be added up/);
  });

  it("a number whose unit it would have to guess", () => {
    const base = { sources: [LOADS], layers: [{ mark: "bar", fields: { x: "level", y: "load", series: "part" } }] } as const;
    expect(why(chart({ ...base, axes: { y: { min: 0, max: 40 } } }))).toMatch(/0 needs a unit/);
    expect(why(chart({ ...base, axes: { y: { min: 0, max: 40, unit: "degF" } } }))).toMatch(/can't be shown in/);
    expect(drawn(chart({ ...base, axes: { y: { min: 0, max: 40, unit: "MBH" } } })).y.max).toBeCloseTo(40 * MBH, 6);
  });

  it("two quantities on one axis", () => {
    const mixed = table([{ id: "x", label: "X" }, { id: "t", label: "SUPPLY", unit: "degF" }, { id: "q", label: "LOAD", unit: "MBH" }], [[1, 55, 3]]);
    expect(why(chart({ sources: [mixed], layers: [{ mark: "scatter", fields: { x: "x", y: "t" } }, { mark: "scatter", fields: { x: "x", y: "q" } }] }))).toMatch(/can't carry both SUPPLY .* and LOAD/);
  });

  it("prints the reason on the sheet instead of a blank box", () => {
    const scene = buildSheetSceneFor(sheeted(bar({ x: "level", y: "load" })), "s1", OPTS);
    expect(texts(scene.primitives)).toContain("THIS CHART CAN'T BE DRAWN");
  });
});

describe("chart views on a sheet", () => {
  const bars = chart({ sources: [LOADS], title: "LOADS", layers: [{ mark: "bar", fields: { x: "level", y: "load", series: "part" } }] });

  it("creates, places, resizes and restores, and prints its title once with no scale", () => {
    const m = sheeted(bars);
    const vp = m.elements.vp1;
    expect(vp?.kind === "viewport" && vp.size).toEqual({ x: 200, y: 130 });
    const printed = texts(buildSheetSceneFor(m, "s1", OPTS).primitives);
    expect(printed).toEqual(expect.arrayContaining(["LOADS", "Walls", "Glass", "TYPED VALUES"]));
    expect(printed.some((t) => t.startsWith("SCALE"))).toBe(false);
    const wider = run(m, { type: "resize_viewport", viewportId: "vp1", size: { x: 260, y: 140 } });
    const view = wider.elements.c1;
    expect(view?.kind === "view" && view.props?.chart?.size).toEqual({ x: 260, y: 140 });
    expect(view && toDocumentRecord(view)).toMatchObject({ viewType: "chart", props: { chart: { space: "xy" } } });
    expect(refused(m, { type: "resize_viewport", viewportId: "vp1", size: { x: 10, y: 10 } })).toMatch(/A chart can be from/);
    expect(refused(m, { type: "set_viewport_scale", viewportId: "vp1", scale: 48 })).toMatch(/own size/);
    expect(refused(m, { type: "set_view_crop", viewId: "c1", fit: true })).toMatch(/no crop box/);
  });

  it("is only a chart with a definition, and only a chart has one", () => {
    expect(refused(emptyModel(), { type: "create_view", viewId: "c", name: "C", viewType: "chart" })).toMatch(/source and at least one layer/);
    expect(refused(emptyModel(), { type: "create_view", viewId: "c", name: "C", viewType: "detail", props: { chart: bars } })).toMatch(/Only chart views/);
  });

  it("isn't written while a peer can't read it", () => {
    const old = (f: string) => f !== VIEW_CHART_FEATURE;
    expect(refused(emptyModel(), { type: "create_view", viewId: "c", name: "C", viewType: "chart", props: { chart: bars } }, old)).toMatch(/older version/);
  });

  it("tells its series apart without color", () => {
    const m = sheeted(chart({ sources: [LOADS], layers: [{ mark: "bar", style: { color: "#cc0000" }, fields: { x: "level", y: "load", series: "part" } }] }));
    const svg = sceneToSvg(buildSheetSceneFor(m, "s1", OPTS), { monochrome: true });
    expect(svg).not.toContain("#cc0000");
    const fills = buildSheetSceneFor(m, "s1", OPTS).primitives.flatMap((p) => (p.kind === "fill" ? [p.grey] : []));
    expect(new Set(fills).size).toBeGreaterThan(1);
  });

  it("redraws when the schedule it reads changes, and only then", () => {
    const m = sheeted(wallChart, wall("w1", 10), { type: "create_view", viewId: "sched", name: "Walls", viewType: "schedule", props: { scheduleV2: wallSchedule } });
    const before = evaluateChart(m, wallChart);
    if ("refused" in before) throw new Error(before.refused);
    expect(before.drawing.series[0]?.points).toEqual([expect.objectContaining({ elementId: "w1" })]);
    expect(before.drawing.statuses).toEqual([]);
    const reaches = sheetDependsOn(m, "s1");
    expect(reaches("w1", m.elements.w1)).toBe(true);
    expect(reaches("sched", m.elements.sched)).toBe(true);
    expect(reaches("p9", { ...m.elements.L1, kind: "part" } as never)).toBe(false);
    const longer = run(m, wall("w2", 20));
    expect(reaches("w2", longer.elements.w2)).toBe(true);
    const scene = (model: ModelState) => JSON.stringify(buildSheetSceneFor(model, "s1", OPTS).primitives);
    expect(scene(longer)).not.toBe(scene(m));
    const gone = run(longer, { type: "delete_view", viewId: "sched" });
    expect(texts(buildSheetSceneFor(gone, "s1", OPTS).primitives).join(" ")).toMatch(/was deleted/);
  });

  it("draws the same pages twice", () => {
    expect(buildSheetSceneFor(sheeted(bars), "s1", OPTS).primitives).toEqual(buildSheetSceneFor(sheeted(bars), "s1", OPTS).primitives);
  });

  it("keeps a year of hours to what a pen can show, peaks included", () => {
    const hours = Array.from({ length: 2000 }, (_, i) => [i, i === 1001 ? 500 : Math.sin(i / 4) * 50]);
    const m = sheeted(chart({ sources: [table([{ id: "h", label: "HOUR", unit: "h" }, { id: "q", label: "LOAD", unit: "MBH" }], hours)], axes: { x: { scale: "time" } }, layers: [{ mark: "line", fields: { x: "h", y: "q" } }] }));
    const lines = buildSheetSceneFor(m, "s1", OPTS).primitives.filter((p) => p.kind === "line" && p.pen === "medium");
    expect(lines.length).toBeLessThan(2100);
    const top = drawn(chart({ sources: [table([{ id: "h", label: "HOUR", unit: "h" }, { id: "q", label: "LOAD", unit: "MBH" }], hours)], layers: [{ mark: "line", fields: { x: "h", y: "q" } }] })).y.max;
    expect(top).toBeCloseTo(500 * MBH, 6);
  });
});

describe("sources and axes from an add-on, with no kernel edit", () => {
  /** A fan's own axes: flow across, static pressure up, with a system curve in the grid. */
  const fan = defineChartSpace({
    id: "acme.fan",
    label: "Fan curve",
    options: z.object({ flow: z.number().positive() }),
    positions: [
      [{ id: "flow", label: "Flow", kind: "flow_air" }, { id: "pressure", label: "Pressure", kind: "pressure" }],
      [{ id: "flow", label: "Flow", kind: "flow_air" }, { id: "head", label: "Head", kind: "length" }],
    ],
    lineOrder: "rows",
    frame: (_ctx, { flow }) => ({
      axes: { x: { label: "Flow", kind: "flow_air", min: 0, max: flow }, y: { label: "Static pressure", kind: "pressure", min: 0, max: 500, side: "right" } },
      grid: [{ points: [0, 0.5, 1].map((t) => ({ x: flow * t, y: 500 * t * t })), dash: "dashed", label: "System" }],
      notes: ["Air at sea level"],
      place: ({ flow: x = 0, pressure, head = 0 }) => (x < 0 ? null : { x, y: pressure ?? head * 11.8 }),
    }),
  });
  let status: ChartStatus = { kind: "saved", from: "Run A" };
  const runs = defineChartSource({
    id: "acme.runs",
    label: "Fan runs",
    params: z.object({ run: z.string() }),
    choices: () => [{ label: "Run A", params: { run: "A" } }],
    read: (_model, { run: id }) => ({
      rowCount: 3,
      columns: [
        { id: "q", label: "FLOW", values: { type: "quantity", kind: "flow_air", values: Float64Array.from([0.5, 1, 9]) } },
        { id: "p", label: "PRESSURE", values: { type: "quantity", kind: "pressure", values: Float64Array.from([400, 300, 100]) } },
      ],
      status,
      reads: { ids: [`run-${id}`] },
    }),
  });
  const set = PackSet.create([definePack({ id: "acme", version: "1.0.0", kernel: "^1.0.0", name: "Acme" }, [contribute(CHART_SPACE_POINT, [fan]), contribute(CHART_SOURCE_POINT, [runs])])]);
  const def = chart({ space: "acme.fan", spaceOptions: { flow: 2 }, sources: [{ id: "t", source: "acme.runs", params: { run: "A" } }], layers: [{ mark: "line", fields: { flow: "q", pressure: "p" } }] });

  it("draws on the add-on's axes and says what fell off them", () => {
    withPackSet(set, () => {
      expect(chartSources().map((s) => s.id)).toEqual(expect.arrayContaining(["schedule", "table", "acme.runs"]));
      const d = drawn(def);
      expect(d.y.side).toBe("right");
      expect(d.series[0]?.points).toEqual([{ x: 0.5, y: 400 }, { x: 1, y: 300 }, null]);
      expect(d.notes).toEqual(["Air at sea level", "1 point is off the chart"]);
      expect(evaluateChart(emptyModel(), def).reads).toEqual({ ids: ["run-A"] });
    });
  });

  it("checks what the add-on asked for before it runs", () => {
    withPackSet(set, () => {
      expect(why({ ...def, spaceOptions: { flow: -1 } })).toMatch(/^Fan curve: /);
      expect(why(chart({ ...def, layers: [{ mark: "line", fields: { flow: "p", pressure: "p" } }] }))).toMatch(/flow takes a/);
      expect(why(chart({ ...def, layers: [{ mark: "bar", fields: { flow: "q", pressure: "p" } }] }))).toMatch(/line and scatter/);
      expect(why(chart({ ...def, layers: [{ mark: "line", fields: { flow: "q" } }] }))).toMatch(/flow and pressure, or flow and head/);
    });
  });

  it("prints how a saved result stands, about the data only", () => {
    const words = (s: ChartStatus) => {
      status = s;
      return withPackSet(set, () => texts(buildSheetSceneFor(sheeted(def), "s1", OPTS).primitives)).join("\n");
    };
    expect(words({ kind: "saved", from: "Run A" })).toContain("SAVED RESULT: Run A");
    expect(words({ kind: "out_of_date", from: "Run A", why: "AHU-1 changed" })).toContain("OUT OF DATE: Run A. AHU-1 changed");
    const unlisted = words({ kind: "inputs_not_listed", from: "Run A" });
    expect(unlisted).toContain("INPUTS NOT LISTED: Run A");
    expect(unlisted).not.toMatch(/SAVED|approved|certified|sealed|reviewed/i);
  });
});
