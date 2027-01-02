// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A heating or chilled water return carries what its supply carries, the other way: each coil's own flow on its
 * branch, and their sum at the plant. The coils here draw 5, 15 and 30 gpm, so both mains carry 50.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, type ModelState } from "@permitzip/bim-kernel";
import { partTypeSnapshots } from "../../bim-kernel/__tests__/fixtures/part-type-snapshots";
import { PIPE_VELOCITY_MEASURE, pipeSystemReportOf, PlumbingNetworkEngine } from "../src";
import { COILS, loop, PLANT, PORTS, type Port, type Service, type Unit } from "./fixtures/hydronic-loop";

beforeAll(() => installFirstPartyAddOns());

function waterReport(model: ModelState, systemId: string) {
  const report = pipeSystemReportOf(model.elements, systemId);
  if (report?.kind !== "water") throw new Error(`No water report for ${systemId}`);
  return report;
}

/** Each pipe's flow, keyed without its port: as the report solves it, as the pipe stores it, and as its "Carries" value. */
function flows(model: ModelState, port: Port) {
  const engine = new PlumbingNetworkEngine();
  const by = (read: (id: string, gpm: number) => number | undefined) =>
    Object.fromEntries(waterReport(model, port).segments.map((s) => [s.elementId.slice(port.length + 1), read(s.elementId, s.gpm)]));
  return {
    report: by((_, gpm) => gpm),
    stored: by((id) => {
      const pipe = model.elements[asElementId(id)];
      return pipe?.kind === "run_segment" ? pipe.flow : undefined;
    }),
    carries: by((id) => engine.carries(model, id)?.value),
  };
}
const everywhere = (flow: Record<string, number>) => ({ report: flow, stored: flow, carries: flow });
const overSpeed = (model: ModelState, port: Port) => waterReport(model, port).segments.filter((s) => s.overVelocity).map((s) => s.elementId);

describe("flows on a hydronic return", () => {
  it.each<Service>(["heating_water", "chilled_water", "hydronic"])("gives each %s return branch its own coil's flow and the main their sum", (service) => {
    const model = loop(PLANT, COILS, { service });
    for (const port of PORTS) expect(flows(model, port)).toEqual(everywhere({ "main-s1": 50, "C-1-s1": 5, "C-2-s1": 15 }));
    expect(waterReport(model, "return")).toMatchObject({ rootLabel: "P-1", peakGpm: 50 });
  });

  it("counts only known coil loads and never roots either main at a deleted plant type", () => {
    const model = loop(PLANT, COILS);
    const coil = partTypeSnapshots(model, "C-2");
    const plant = partTypeSnapshots(model, PLANT.id);
    for (const port of PORTS) {
      for (const snapshot of [model, coil.restored, plant.restored]) {
        expect(waterReport(snapshot, port)).toMatchObject({ rootLabel: "P-1", peakGpm: 50 });
      }
      for (const snapshot of [coil.deleted, coil.missing]) {
        expect(waterReport(snapshot, port)).toMatchObject({ rootLabel: "P-1", peakGpm: 35 });
      }
      for (const snapshot of [plant.deleted, plant.missing]) {
        expect(waterReport(snapshot, port).warnings.map(w => w.message)).toContainEqual(expect.stringMatching(/^No water source is connected/));
      }
    }
  });

  it("checks the return at the supply's speeds, and still flags a return pipe that is too small", () => {
    // 50 gpm is 4.8 ft/s in 2 in. steel and over the 8 ft/s limit in 1 1/4 in.
    const right = loop(PLANT, COILS);
    expect(overSpeed(right, "return")).toEqual([]);
    const speeds = new Map(PIPE_VELOCITY_MEASURE.measure(right).map((m) => [m.elementId as string, m.value]));
    for (const pipe of ["main-s1", "C-1-s1", "C-2-s1"]) {
      expect(speeds.get(`return-${pipe}`)).toBeGreaterThan(0);
      expect(speeds.get(`return-${pipe}`)).toBe(speeds.get(`supply-${pipe}`));
    }
    expect(overSpeed(loop(PLANT, COILS, { nominalMm: 31.75 }), "return")).toEqual(["return-main-s1"]);
  });

  it("counts toward the plant where it joins the middle of the main", () => {
    const model = loop({ id: "C-1", x: 0, y: 0, gpm: 5 }, [{ ...PLANT, x: 4000, y: 3000 }, { id: "C-2", x: 12000, y: 0, gpm: 45 }]);
    expect(waterReport(model, "return")).toMatchObject({ rootLabel: "P-1", peakGpm: 50 });
    // The main is one pipe with 5 gpm on one side of the plant and 45 on the other.
    expect(flows(model, "return").report).toEqual({ "P-1-s1": 50, "main-s1": 45 });
    expect(flows(model, "return").report).toEqual(flows(model, "supply").report);
  });

  it("says no source is connected before the plant is placed, and never counts from a coil", () => {
    const model = loop(null, COILS);
    expect(flows(model, "return")).toEqual(everywhere({ "main-s1": 50, "C-1-s1": 5, "C-2-s1": 15 }));
    expect(waterReport(model, "return").warnings.map((w) => w.message)).toContainEqual(expect.stringMatching(/^No water source is connected to return/));
  });

  it.each([[20, 30], [undefined, undefined]])("counts the coils once where two plants share the mains (%s and %s gpm)", (one, two) => {
    const plant = (id: string, x: number, y: number, gpm?: number): Unit => ({ id, x, y, plant: true, ...(gpm === undefined ? {} : { gpm }) });
    const model = loop(plant("P-1", 0, 0, one), [plant("P-2", 4000, 3000, two), { id: "C-1", x: 8000, y: 3000, gpm: 10 }, { id: "C-2", x: 12000, y: 0, gpm: 40 }]);
    const { report, stored, carries } = flows(model, "return");
    for (const flow of [report, stored, carries]) expect(flow).toMatchObject({ "main-s1": 50, "C-1-s1": 10 });
    // Which plant takes how much isn't known: the count runs to one of them, as it does on the supply.
    expect(report).toEqual(flows(model, "supply").report);
    expect(overSpeed(model, "return")).toEqual([]);
  });
});
