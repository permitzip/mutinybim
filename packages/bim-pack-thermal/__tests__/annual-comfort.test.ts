// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { ANNUAL_COMFORT_SOURCE, comfortCommands, compileModelToEpJson, parseEnergyPlusSummaryOutput, readComfort } from "../src";

const id = asElementId("r1");
const core = { version: 1, authoredRev: {} };
const params = { rooms: [{ id, label: "Studio" }], limitF: 76 };
const typed = { id: "annualComfort", source: "table", params: {
  columns: [{ id: "room", label: "Room" }, { id: "time", label: "Year", unit: "%" }, { id: "spaceId", label: "Space" }, { id: "limitF", label: "Threshold", unit: "degF" }],
  rows: [["Studio", 25, id, 76]],
} };
function fixture(source: object): ModelState {
  const outline = [{ x: 0, y: 0 }, { x: 7600, y: 0 }, { x: 7600, y: 6000 }, { x: 0, y: 6000 }];
  return { modelId: "test", revision: 1, connections: [], settings: {}, elements: {
    level: { ...core, id: "level", kind: "level", name: "Level 1", elevationMm: 0, buildingStory: true },
    r1: { ...core, id, kind: "space", number: "1", name: "Studio", levelId: "level", bounds: { kind: "outline", outline }, origin: { kind: "drawn" }, ceilingHeightMm: 2700 },
    v: { ...core, id: "v", kind: "view", viewType: "chart", name: "Annual comfort", props: { scale: 1, chart: {
      v: 1, space: "xy", sources: [source], layers: [{ id: "warm", source: "annualComfort", mark: "bar", fields: { x: "room", y: "time" } }],
    } } },
  } } as unknown as ModelState;
}

// EnergyPlus 26.1 Output:Table:TimeBins, hours at zone timestep resolution.
function csv(zone: string, hours: number, year = 8760) {
  return ["REPORT:,ZONE MEAN AIR TEMPERATURE [C]", "FOR:," + zone.toUpperCase(), "Values in table are in hours.", "Time Bin Results",
    ",Interval Start,less than,24.4444<=,equal to or more than,Row", ",Interval End,24.4444,24.9444>,24.9444,Total",
    ",January,600,100,44,744", [",Total", year - hours, hours / 4, hours * 0.75, year].join(",")].join("\n");
}

it("refreshes one explicitly linked chart on successive annual writes, including a real zero", () => {
  let model = fixture(typed);
  for (const hours of [2190, 0]) {
    const compiled = compileModelToEpJson(model, { annual: {} });
    const zone = compiled.comfortRequests?.[0]?.zone;
    if (!zone) throw new Error("Missing annual report");
    expect(compiled.epJson["Output:Table:TimeBins"]).toMatchObject({ "Comfort 0": { key_value: zone, interval_count: 1 } });
    expect(compiled.epJson["Output:Variable"]).toMatchObject({
      "Comfort room 0": { key_value: zone, variable_name: "Zone Mean Air Temperature", reporting_frequency: "RunPeriod" },
    });
    const { annualComfort } = parseEnergyPlusSummaryOutput(compiled, {}, csv(zone, hours));
    const result = { status: "succeeded", engineVersion: "26.1", annualComfort, watchedElementIds: compiled.watchedElementIds } as const;
    const run = { ranAt: "2026-01-01T00:00:00.000Z" };
    expect(comfortCommands(model, { ...result, status: "failed" }, run)).toEqual([]);
    const commands = comfortCommands(model, result, run);
    expect(commands.map(c => c.type)).toEqual(hours ? ["save_analysis_result", "set_view_properties"] : ["save_analysis_result"]);
    for (const command of commands) {
      const applied = withUpgradePolicy(() => true, () => executeCommand(model, command));
      if (!applied.ok) throw new Error(applied.error.message);
      model = applied.model;
    }
    const view = model.elements["v"];
    expect(view?.kind === "view" && view.props?.chart?.sources[0]?.source).toBe("thermal.annual_comfort");
    const chart = ANNUAL_COMFORT_SOURCE.read(model, params);
    expect(chart).toMatchObject({ status: { kind: "saved" }, elementIds: [id] });
    if ("refused" in chart) throw new Error(chart.refused);
    expect(chart.columns[1]?.values.values[0]).toBe(hours / 8760);
  }
  const edited = { ...model, elements: { ...model.elements, [id]: { ...model.elements[id], name: "Office" } } } as ModelState;
  expect(ANNUAL_COMFORT_SOURCE.read(edited, params)).toMatchObject({ status: { kind: "out_of_date" } });
});

it("leaves design days, partial periods and ordinary tables alone", () => {
  const model = fixture(typed);
  expect(compileModelToEpJson(model).comfortRequests).toBeUndefined();
  expect(compileModelToEpJson(model, { annual: { endMonth: 6 } }).comfortRequests).toBeUndefined();
  expect(compileModelToEpJson(fixture({ ...typed, id: "data" }), { annual: {} }).comfortRequests).toBeUndefined();
});

it("uses the reported year length and refuses missing, truncated, duplicate and inconsistent tables", () => {
  const request = [{ spaceId: id, zone: "Studio", limitF: 76 }];
  const annual = csv("Studio", 900);
  for (const bad of [undefined, csv("Other", 900), csv("Studio", 90, 744), annual + "\n" + annual,
    annual.replace("24.4444<=", "26.67<="), annual.replace(",225,", ",,"), annual.replace(",225,", ",12,")]) {
    const warnings: string[] = [];
    expect(readComfort(request, bad, warnings)).toEqual([]);
    expect(warnings).toHaveLength(1);
  }
  expect(readComfort(request, csv("Studio", 8784, 8784), [])).toMatchObject([{ totalHours: 8784, aboveHours: 8784 }]);
});

it("distinguishes starting percentages from simulation results and skips missing rooms", () => {
  const rooms = [{ id, label: "Studio", initialPercent: 12 }];
  const linked = { ...typed, source: "thermal.annual_comfort", params: { rooms, limitF: 76 } };
  const model = fixture(linked);
  expect(ANNUAL_COMFORT_SOURCE.read(model, linked.params)).toMatchObject({ status: { kind: "typed" } });
  expect(ANNUAL_COMFORT_SOURCE.read(model, params)).toHaveProperty("refused");
  const compiled = compileModelToEpJson(model, { annual: {} });
  expect(compiled.epJson["Output:Table:TimeBins"]).toMatchObject({
    "Comfort 0": { interval_size: 0.5, interval_start: expect.closeTo(24.444444445, 8) },
  });
  const missing = fixture({ ...linked, params: { ...params, rooms: [...rooms, { id: "missing", label: "Other" }] } });
  const skipped = compileModelToEpJson(missing, { annual: {} });
  expect(skipped.comfortRequests).toBeUndefined();
  expect(skipped.warnings).toContain("Select rooms with one thermal zone each to refresh Annual comfort.");
});
