/** @jest-environment node */
import { connectorRoleOf, isFullyDerived, partNode, runNeighbours } from "../src";
import { COPPER, CW, FT, IN, K15Model, lib } from "./k15-fixtures";

const gas = { id: "gas", kind: "natural_gas" as const, name: "Natural gas" };
const connector = (partId: string, connectorId: string) => ({ kind: "part" as const, partId, connectorId });
const pt = (x: number, y: number) => ({ x: x * FT, y: y * FT });

/** Two loads tap the last leg of a capped main. Only the inlet pipe's id varies. */
function meteredRun(service: "water" | "gas", stub?: string) {
  const m = new K15Model();
  const water = service === "water";
  const pipe = {
    type: "route_run" as const, levelId: "lvl-1", domain: "pipe" as const,
    system: water ? CW : gas,
    size: water ? COPPER(2) : { shape: "pipe" as const, nominalMm: 1.25 * IN, material: "black_steel" as const },
  };
  m.place("meter", lib(`builtin:plumbing-${service}-meter@1`), 10 * FT, 0, 7 * FT, "M");
  if (stub) m.ok({ ...pipe, idPrefix: stub, from: connector("meter", "in"), points: [pt(2, 0)] });
  if (water) {
    m.place("rpz", lib("builtin:plumbing-rpz@1"), 18 * FT, 0, 7 * FT, "RPZ");
    m.ok({ ...pipe, idPrefix: "link", from: connector("meter", "out"), points: [], to: connector("rpz", "in") });
  }
  m.ok({ ...pipe, idPrefix: "main", from: connector(water ? "rpz" : "meter", "out"), points: [pt(30, 0), pt(30, 16), pt(54, 16)], capEnd: true });
  const port = water ? "cw" : "g";
  m.place("first", lib(water ? "builtin:plumbing-lavatory@1" : "builtin:plumbing-gas-range@1"), 36 * FT, 10 * FT, 0, "A");
  m.place("second", lib(water ? "builtin:plumbing-lavatory@1" : "builtin:plumbing-gas-fryer@1"), 46 * FT, 10 * FT, 0, "B");
  m.ok({ type: "connect_into", idPrefix: "tap", into: "main-s3", from: [{ elementId: "first", port }, { elementId: "second", port }] });
  return m;
}

describe.each(["z-in", "a-in"])("inline supply with service pipe %s (#1316 B)", (stub) => {
  it.each([
    { service: "water" as const, units: "cold WSFU", first: 1.5, second: 1.5 },
    { service: "gas" as const, units: "MBH", first: 220, second: 120 },
  ])("carries both $service loads ($units) through the meter", ({ service, first, second }) => {
    const m = meteredRun(service, stub);
    const { elements } = m.head;
    for (const port of ["in", "out"]) expect(connectorRoleOf(elements, m.part("meter"), port)).toBe("passthrough");
    expect(runNeighbours(elements, partNode("meter", "in"))).toContain(partNode("meter", "out"));
    expect([m.seg("tap-1-s1").flow, m.seg("tap-2-s1").flow]).toEqual([first, second]);
    const ids = [`${stub}-s1`, ...(service === "water" ? ["link-s1"] : []), "main-s1", "main-s2", "main-s3"];
    expect(ids.map((id) => m.seg(id).flow)).toEqual(ids.map(() => first + second));
    expect(isFullyDerived(m.head)).toBe(true);
  });
});

it("counts from the meter while the service inlet is still open", () => {
  const m = meteredRun("water");
  expect(m.part("meter").links?.in).toBeUndefined();
  expect(["link-s1", "main-s1", "main-s2", "main-s3"].map((id) => m.seg(id).flow)).toEqual([3, 3, 3, 3]);
});
