/**
 * @jest-environment node
 *
 * Plumbing follow-ups (Nov 7): a water closet placed from the starter library
 * carries its fixture units at once, for the fixture schedule and for pipe
 * sizing, with no Connection types step: DFU 4 on its waste connector and
 * 5 WSFU on its cold water connector (the pack's WC-FT row). SC15 added the
 * adoption on placement; this pins the sizing side of it (the load the
 * drainage and Hunter water sizing read per connector).
 */
import { partConnectionTypeLoad, partConnectionTypeName, type ModelState, type PartInstance } from "@permitzip/bim-kernel";
import { resolvePlumbingField } from "../src/fields/plumbing";
import { partTypeSnapshots } from "../../bim-kernel/__tests__/fixtures/part-type-snapshots";
import { fixtureLoad } from "../src/load-points/fixture-load";
import { isHeaterInlet, isHeaterOutlet, waterHeaterKind } from "../src/load-points/water-heater";
import { pipeSystemReportOf } from "../src";
import { CLOSETS, starter, toiletRoom } from "./p15-fixtures";

describe("a placed water closet carries its fixture units straight away", () => {
  it("schedule fields and sizing loads read DFU 4 / WSFU 5 with no extra step", () => {
    const m = toiletRoom();
    const wc = m.head.elements["wc-1"] as PartInstance;
    expect(wc.kind).toBe("part");
    expect(resolvePlumbingField(m.head.elements, "wc-1", "load.dfu")?.value).toBe(4);
    expect(resolvePlumbingField(m.head.elements, "wc-1", "load.wsfu_total")?.value).toBe(5);
    expect(partConnectionTypeLoad(m.head.elements, wc, "sanitary")).toBe(4);
    expect(partConnectionTypeLoad(m.head.elements, wc, "domestic_cold_water")).toBe(5);
  });
});

it("removes and restores a shared fixture definition on a routed sanitary branch", () => {
  const m = toiletRoom();
  m.ok({ type: "connect_into", from: CLOSETS.map(elementId => ({ elementId, port: "w" })), into: "nearest", idPrefix: "drain" });
  const { missing, deleted, restored } = partTypeSnapshots(m.head, "wc-1");
  const total = ({ elements }: ModelState) => pipeSystemReportOf(elements, "sys-san");
  for (const wc of CLOSETS.map(id => m.part(id))) {
    for (const { elements } of [m.head, restored]) {
      expect(fixtureLoad(elements, wc, "w", "drainage", "sanitary")).toEqual({ value: 4, found: true });
      expect(fixtureLoad(elements, wc, "cw", "water", "domestic_cold_water")).toEqual({ value: 5, found: true });
    }
    for (const { elements } of [deleted, missing]) {
      expect(fixtureLoad(elements, wc, "w", "drainage", "sanitary")).toEqual({ value: 0, found: false });
      expect(fixtureLoad(elements, wc, "cw", "water", "domestic_cold_water")).toEqual({ value: 0, found: false });
      expect(partConnectionTypeName(elements, { typeId: wc.typeId, values: {} })).toBeNull();
      expect(partConnectionTypeName(elements, { typeId: wc.typeId, values: { connection_type: "WC-FT" } })).toBe("WC-FT");
    }
  }
  for (const model of [m.head, restored]) expect(total(model)).toMatchObject({ kind: "drainage", totalFixtureUnits: 16 });
  for (const model of [deleted, missing]) expect(total(model)).toMatchObject({ kind: "drainage", totalFixtureUnits: 0 });
});

it("does not carry hot water across a heater with no available type", () => {
  const m = toiletRoom();
  m.place("heater", starter("water-heater-tank"), 0, 0, 0, "WH-1");
  const { part, missing, deleted, restored } = partTypeSnapshots(m.head, "heater");
  const coupling = ({ elements }: ModelState) => [
    waterHeaterKind(elements, part), isHeaterInlet(elements, part, "cw"), isHeaterOutlet(elements, part, "hw"),
  ];
  for (const model of [m.head, restored]) expect(coupling(model)).toEqual(["tank", true, true]);
  for (const model of [deleted, missing]) expect(coupling(model)).toEqual([null, false, false]);
});
