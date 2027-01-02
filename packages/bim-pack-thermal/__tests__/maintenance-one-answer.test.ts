/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * One asset and one set of rates give one yearly maintenance cost, in the
 * option comparison and in the design value report.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS, evaluateAnnualMaintenanceDelta, executeCommand, readMaintenanceCostSource, withAssetCare, withUpgradePolicy,
  type AssetCareInput, type Command, type ModelState, type PartTypeElement, type Revision,
} from "@permitzip/bim-kernel";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { compareDesignOptions } from "../src";

beforeAll(() => installFirstPartyAddOns());
const freshShowcase = withShowcaseFixture();

const run = (m: ModelState, c: Record<string, unknown>): ModelState => {
  const r = withUpgradePolicy(() => true, () => executeCommand(m, c as unknown as Command));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
};
let unit: PartTypeElement["definition"];
beforeAll(() => {
  const m = freshShowcase("maintenance-one-answer");
  const rtu = m.elements["rtu-1"];
  const type = rtu?.kind === "part" ? m.elements[rtu.typeId] : undefined;
  if (type?.kind !== "part_type") throw new Error("expected the rtu-1 type");
  unit = type.definition;
}, 300_000);

const empty: ModelState = { modelId: "maint", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const filters = { maintenance: [{ task: "Replace filters", intervalMonths: 3 }] };
/** One air handler, placed. */
function unitWith(care: AssetCareInput | null): ModelState {
  let m = run(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  const plain = { ...unit, familyName: "Test AHU", typeName: "A" };
  m = run(m, { type: "save_part_types", types: [{ typeId: "ahu", definition: care ? withAssetCare(plain, care) : plain }] });
  return run(m, { type: "place_part", partId: "P", typeId: "ahu", levelId: "L1", mark: "AHU-1", position: { x: 0, y: 0, z: 0 } });
}
/** One wall type with a maintenance line on the type, and one wall of it. */
function wallWith(tasks: string | null): ModelState {
  let m = run(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = run(m, { type: "create_element_type", typeId: "wt", name: "Wall type", forKinds: ["wall"], values: tasks ? { maintenance_tasks: tasks } : {} });
  return run(m, { type: "create_element", elementId: "P", kind: "wall", levelId: "L1", typeId: "wt", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } }, size: { heightMm: 3000, thicknessMm: 200 } });
}

interface Rates { readonly visit?: number; readonly year?: number; readonly coversTasks?: boolean }
/** Yearly cost in dollars, or the reason there is none. */
function both(model: ModelState, typeId: string, rates: Rates) {
  const covers = rates.coversTasks === undefined ? {} : { coversTasks: rates.coversTasks };
  const cmp = compareDesignOptions(model, {
    options: [{ scenario: { id: "same", label: "Same", kind: "alternative" }, overrides: [] }], metrics: ["maintenance"],
    maintenance: { currency: "USD", rates: [
      ...(rates.visit !== undefined ? [{ task: "Replace filters", costPerOccurrenceMinor: rates.visit * 100, source: "Made up" }] : []),
      ...(rates.year !== undefined ? [{ typeId, annualCostMinor: rates.year * 100, ...covers, source: "Made up" }] : []),
    ] },
  }).baseline;
  const ledger = evaluateAnnualMaintenanceDelta(model.elements, model.elements, ["P"], readMaintenanceCostSource({ currency: "USD", source: "Made up", rates: [
    ...(rates.visit !== undefined ? [{ task: "Replace filters", costPerVisit: rates.visit }] : []),
    ...(rates.year !== undefined ? [{ typeId, annualCost: rates.year, ...covers }] : []),
  ] })!);
  return {
    options: cmp.maintenance?.annualCost ? cmp.maintenance.annualCost.totalMinorPerYr / 100 : cmp.notCompared.map((n) => n.reason).join(" "),
    ledger: ledger.compared ? ledger.toAnnual : ledger.reason,
  };
}

describe("one yearly maintenance cost from both reads", () => {
  it("prices a unit by visit, or by year where nothing else is listed for it", () => {
    const serviced = unitWith(filters);
    expect(both(serviced, "ahu", { visit: 50 })).toEqual({ options: 200, ledger: 200 });
    expect(both(unitWith(null), "ahu", { year: 100 })).toEqual({ options: 100, ledger: 100 });
    expect(both(unitWith({ expectedLifeYears: 15 }), "ahu", { year: 100 })).toEqual({ options: 100, ledger: 100 });
  });

  it("asks whether a yearly rate covers the listed tasks instead of picking a reading", () => {
    const serviced = unitWith(filters);
    for (const rates of [{ visit: 50, year: 100 }, { year: 100 }]) {
      const r = both(serviced, "ahu", rates);
      expect(r.options).toMatch(/coversTasks/);
      expect(r.ledger).toMatch(/coversTasks/);
      expect(both(serviced, "ahu", { ...rates, coversTasks: true })).toEqual({ options: 100, ledger: 100 });
    }
    // On top of the tasks: both lines, and a task with no rate is still a gap.
    expect(both(serviced, "ahu", { visit: 50, year: 100, coversTasks: false })).toEqual({ options: 300, ledger: 300 });
    expect(both(serviced, "ahu", { year: 100, coversTasks: false }).ledger).toMatch(/no maintenance rate for task "Replace filters"/);
  });

  it("reads the tasks on a wall, door or window type the same way", () => {
    const wall = wallWith("Replace filters | 3");
    expect(both(wall, "wt", { visit: 50 })).toEqual({ options: 200, ledger: 200 });
    expect(both(wall, "wt", { visit: 50, year: 100, coversTasks: false })).toEqual({ options: 300, ledger: 300 });
    expect(both(wall, "wt", { year: 100 }).options).toMatch(/coversTasks/);
    expect(both(wallWith(null), "wt", { year: 100 })).toEqual({ options: 100, ledger: 100 });
  });

  /** Two wall types, W1 with a task line and W2 without; both have a yearly rate. */
  function twoWalls(tasks: string): ModelState {
    let m = wallWith(tasks);
    m = run(m, { type: "create_element_type", typeId: "wt2", name: "Wall type 2", forKinds: ["wall"], values: {} });
    return run(m, { type: "create_element", elementId: "Q", kind: "wall", levelId: "L1", typeId: "wt2", placement: { kind: "line", start: { x: 0, y: 4000 }, end: { x: 5000, y: 4000 } }, size: { heightMm: 3000, thicknessMm: 200 } });
  }
  const compare = (m: ModelState, rate: object, values: Record<string, unknown> | null, visit = true) => compareDesignOptions(m, {
    options: [{ scenario: { id: "o", label: "O", kind: "alternative" }, overrides: values ? [{ elementId: "P", values: values as never }] : [] }], metrics: ["maintenance"],
    maintenance: { currency: "USD", rates: [
      { typeId: "wt", annualCostMinor: 10_000, source: "Made up", ...rate }, { typeId: "wt2", annualCostMinor: 5_000, source: "Made up" },
      ...(visit ? [{ task: "Clean", costPerOccurrenceMinor: 2_000, source: "Made up" }] : []),
    ] },
  });

  it.each([true, false])("names an element whose tasks can't be read instead of dropping it from a complete total (visit rate given: %s)", (visit) => {
    const row = compare(twoWalls("no bars here"), { coversTasks: true }, null, visit).baseline.maintenance;
    expect(row?.annualCost?.totalMinorPerYr).toBe(5_000);
    expect(row?.coverage).toMatchObject({ status: "partial", unratedItems: 1 });
    expect(row?.unrated).toEqual([expect.stringMatching(/"P".*no bars here.*not priced/)]);
  });

  it("names a task on a type nobody gave a rate for, even with no rate per visit", () => {
    const source = (rates: readonly object[]) => compareDesignOptions(twoWalls("Clean | 12"), {
      options: [{ scenario: { id: "o", label: "O", kind: "alternative" }, overrides: [] }], metrics: ["maintenance"], maintenance: { currency: "USD", rates: rates as never },
    }).baseline.maintenance;
    const row = source([{ typeId: "wt2", annualCostMinor: 5_000, source: "Made up" }]);
    expect(row?.annualCost?.totalMinorPerYr).toBe(5_000);
    expect(row?.coverage.status).toBe("partial");
    expect(row?.unrated).toEqual([expect.stringMatching(/Clean.*no maintenance rate/)]);
    expect(source([{ typeId: "wt2", annualCostMinor: 5_000, source: "Made up" }, { typeId: "wt", annualCostMinor: 1_000, coversTasks: true, source: "Made up" }])?.coverage.status).toBe("complete");
  });

  it("does not call an option tied when it changes tasks nobody can price", () => {
    const cmp = compare(twoWalls("Clean | 12"), {}, { maintenance_tasks: "Clean | 1" });
    expect(cmp.baseline.maintenance?.annualCost?.totalMinorPerYr).toBe(5_000);
    expect(cmp.rows[0]?.maintenance).toBeUndefined();
    expect(cmp.rows[0]?.notCompared).toEqual([{ metric: "maintenance", reason: expect.stringMatching(/coversTasks.*Clean every 1 month\b.*Clean every 12 months/) }]);
    expect(cmp.ties).toEqual({});
    // Once the rate says so, both are priced: $100 covers them, or $20 a visit comes on top.
    expect(compare(twoWalls("Clean | 12"), { coversTasks: true }, { maintenance_tasks: "Clean | 1" }).ties).toEqual({ maintenance: [["baseline", "o"]] });
    expect(compare(twoWalls("Clean | 12"), { coversTasks: false }, { maintenance_tasks: "Clean | 1" }).rows[0]?.maintenance?.annualCost?.deltaMinorPerYr).toBe(22_000);
  });

  it("refuses coversTasks where it means nothing", () => {
    const source = (rate: object) => () => readMaintenanceCostSource({ currency: "USD", source: "x", rates: [rate] });
    expect(source({ task: "t", costPerVisit: 1, coversTasks: true })).toThrow(/coversTasks/);
    expect(source({ typeId: "t", annualCost: 1, coversTasks: "yes" })).toThrow(/coversTasks must be true or false/);
  });
});
