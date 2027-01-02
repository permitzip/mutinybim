/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { Building, TYPES } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { defineScript, routes, runScript, sliceModel, type ScriptContext } from "../src";

installFirstPartyAddOns();

const M = 1000;

/** The fixture's panel, fed from the side: its feeder connector faces the conduit coming back along +y. */
const PANEL_FED_SIDEWAYS = { ...TYPES.panel480, connectors: TYPES.panel480.connectors.map((c) => ({ ...c, direction: [0, 1, 0] as [number, number, number] })) };

/** A switchboard and a panel 10 m apart, with a feeder and 1-1/2 in. EMT drawn 20 m out, 10 m across and 20 m back into the panel. */
function building(assigned: "all" | "first" | "none"): Building {
  const b = new Building();
  b.place("msb", "switchboard", { panel_name: "MSB" }, "MSB", { x: 0, y: 0 });
  b.ok({ type: "place_part", partId: "h2", typeId: "type-h2", partType: PANEL_FED_SIDEWAYS, levelId: "lvl-1", position: { x: 10 * M, y: 0 }, mark: "H2", values: { panel_name: "H2" } });
  b.ok({
    type: "create_service_link", linkId: "f-h2", sourceId: "msb", positions: [1, 3, 5], members: [{ elementId: "h2", connector: "feeder" }],
    electrical: { ratingA: 225, conductors: { sets: 1, phaseSize: "4/0", neutralSize: "4/0", groundSize: "4", material: "cu" } },
  });
  b.ok({
    type: "route_run", idPrefix: "emt", levelId: "lvl-1", domain: "conduit", system: { id: "power", kind: "power", name: "Power" },
    size: { shape: "conduit", tradeSizeMm: 38.1, conduitType: "emt" }, elevationMm: 300,
    points: [{ x: 0, y: 0 }, { x: 0, y: 20 * M }, { x: 10 * M, y: 20 * M }], to: { kind: "part", partId: "h2", connectorId: "feeder" },
  });
  const segments = Object.keys(b.head.elements).filter((id) => id.startsWith("emt-s")).sort();
  if (assigned !== "none") b.ok({ type: "edit_service_link", linkId: "f-h2", realizedBy: assigned === "all" ? segments : segments.slice(0, 1) });
  return b;
}

async function check(b: Building, assert: (ctx: ScriptContext) => void) {
  const def = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run(ctx) { assert(ctx); ctx.report("checked", true); } });
  await runScript(def, { slice: sliceModel(b.head, def.manifest.reads), values: {}, scriptHash: "sha256:service-route" });
}

it("routes.serviceRoute measures a feeder's whole assigned conduit, bends included", async () => {
  await check(building("all"), (ctx) => {
    const route = routes.serviceRoute(ctx, "f-h2");
    if (route.status !== "complete") throw new Error(`Expected a complete route: ${JSON.stringify(route)}`);
    // 50 m of straight legs, less the bends' cut-backs plus their arcs: within a metre of 50.
    expect(Math.abs(route.lengthMm - 50 * M)).toBeLessThan(M);
    expect(route.segmentIds.length).toBeGreaterThanOrEqual(3);
    // The switchboard end is open in its case: the switchboard has no connection for the conduit to join.
    expect(route.trace.status).toBe("open");
  });
});

it("routes.serviceRoute says why a partial or missing assignment isn't the route", async () => {
  await check(building("first"), (ctx) => {
    expect(routes.serviceRoute(ctx, "f-h2")).toEqual({ status: "incomplete", reason: "The assigned conduit doesn't reach H2." });
  });
  await check(building("none"), (ctx) => {
    expect(routes.serviceRoute(ctx, "f-h2")).toEqual({ status: "none" });
    expect(() => routes.serviceRoute(ctx, "msb")).toThrow(/Expected a service link ID/);
  });
});
