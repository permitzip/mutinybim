/**
 * @jest-environment node
 *
 * A feeder's wire follows its drawn conduit when the assigned conduit is the
 * whole route (#4839): one unbroken path of rigid runs and smooth bends from
 * the feeder's source to the one piece of equipment it feeds. A typed length
 * still wins. Anything else keeps the right-angle estimate, and the takeoff
 * says it is estimated and why the conduit wasn't used.
 *
 * The issue's example: a switchboard and a panel 10 m apart, a 225 A feeder of
 * three phases, a neutral and a ground, and 1-1/2 in. EMT that goes 20 m out,
 * 10 m across and 20 m back with two quarter bends of radius R. Each bend
 * takes R off the two straights beside it and adds a quarter circle, so the
 * centerline is 50 m - 4R + 2(pi R / 2) = 50 m - (4 - pi)R. The route is drawn
 * with the model's own 1-1/2 in. EMT bend, R = 254 mm (10 in.): 49.782 m. The
 * phases and the neutral are four times that, 199.128 m, and the ground once.
 * The issue's 199.2 m is four times the rounded 49.8 m.
 *
 * Fails on the old code: the takeoff measured 10 m whatever conduit was assigned.
 */
import { assignedRoute, measureElement, type BimElement, type PartTypeDefinition, type ServiceLink } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ELECTRICAL_PACK } from "../src";
import { Building, TYPES } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const M = 1000;
const PANEL_FED_SIDEWAYS: PartTypeDefinition = {
  ...TYPES.panel480,
  // The feeder connector faces the conduit coming back along +y, at the centre of the case.
  connectors: TYPES.panel480.connectors.map((c) => ({ ...c, direction: [0, 1, 0] as const })),
};
const EMT = { shape: "conduit", tradeSizeMm: 38.1, conduitType: "emt" } as const;
const POWER = { id: "power", kind: "power", name: "Power" } as const;

function distribution(): Building {
  const b = new Building();
  b.place("msb", "switchboard", { panel_name: "MSB" }, "MSB", { x: 0, y: 0 });
  b.ok({ type: "place_part", partId: "h2", typeId: "type-h2", partType: PANEL_FED_SIDEWAYS, levelId: "lvl-1", position: { x: 10 * M, y: 0 }, mark: "H2", values: { panel_name: "H2" } });
  b.ok({
    type: "create_service_link", linkId: "f-h2", sourceId: "msb", positions: [1, 3, 5], members: [{ elementId: "h2", connector: "feeder" }],
    electrical: { ratingA: 225, conductors: { sets: 1, phaseSize: "4/0", neutralSize: "4/0", groundSize: "4", material: "cu" } },
  });
  return b;
}

/** The EMT: out of the switchboard's case, 20 m out, 10 m across and 20 m back, joined to H2's feeder connector. */
function drawConduit(b: Building, options: { readonly joined?: boolean; readonly backM?: number } = {}): string[] {
  const back = (options.backM ?? 20) * M;
  b.ok({
    type: "route_run", idPrefix: "emt", levelId: "lvl-1", domain: "conduit", system: POWER, size: EMT, elevationMm: 300,
    points: [{ x: 0, y: 0 }, { x: 0, y: 20 * M }, { x: 10 * M, y: 20 * M }, ...(options.joined === false ? [{ x: 10 * M, y: 20 * M - back }] : [])],
    ...(options.joined === false ? {} : { to: { kind: "part" as const, partId: "h2", connectorId: "feeder" } }),
  });
  return ["emt-s1", "emt-s2", "emt-s3"];
}

function assign(b: Building, ids: readonly string[]): void {
  b.ok({ type: "edit_service_link", linkId: "f-h2", realizedBy: [...ids] });
}

function feeder(b: Building): ServiceLink {
  const el = b.el("f-h2");
  if (el.kind !== "service_link") throw new Error("f-h2 is not a link");
  return el;
}

function takeoff(b: Building): { readonly values: Readonly<Record<string, number>>; readonly assumed?: Readonly<Record<string, string>> } {
  return withPackSet(PackSet.create([ELECTRICAL_PACK]), () => {
    const m = measureElement(b.head.elements, b.el("f-h2"));
    if (!m) throw new Error("f-h2 is not measured");
    return m;
  });
}

function bendRadiusMm(b: Building): number {
  const trace = (assignedRoute(b.head.elements, feeder(b)) as { trace?: { pieces: readonly { radiusMm?: number }[] } }).trace;
  const radius = trace?.pieces.find((p) => p.radiusMm !== undefined)?.radiusMm;
  if (radius === undefined) throw new Error("no bend was traced");
  return radius;
}

describe("feeder wire along its drawn conduit (#4839)", () => {
  it("measures the issue's example along the conduit's centerline, bends included", () => {
    const b = distribution();
    assign(b, drawConduit(b));
    const r = bendRadiusMm(b);
    // The model's 1-1/2 in. EMT bend: 10 in.
    expect(r).toBeCloseTo(254, 0);
    const centerlineM = (50 * M - (4 - Math.PI) * r) / M;
    const t = takeoff(b);
    expect(t.values["qto.length"]).toBeCloseTo(centerlineM, 6);
    expect(t.values["qto.conductor_length"]).toBeCloseTo(4 * centerlineM, 6);
    expect(t.values["qto.ground_length"]).toBeCloseTo(centerlineM, 6);
    // Nothing was assumed: the length is the drawn route's.
    expect(t.assumed).toBeUndefined();
    // 49.8 m of feeder as the issue found; 199.1 m of phase and neutral wire (the issue multiplied the rounded 49.8).
    expect(t.values["qto.length"]).toBeCloseTo(49.782, 3);
    expect(t.values["qto.conductor_length"]).toBeCloseTo(199.128, 3);
  });

  it("orders the assigned runs itself, in whatever order they were assigned", () => {
    const b = distribution();
    const ids = drawConduit(b);
    assign(b, [...ids].reverse());
    const route = assignedRoute(b.head.elements, feeder(b));
    expect(route).toMatchObject({ status: "complete", segmentIds: ["emt-s1", "emt-s2", "emt-s3"] });
  });

  it("keeps a typed length over the drawn route", () => {
    const b = distribution();
    assign(b, drawConduit(b));
    b.ok({ type: "edit_service_link", linkId: "f-h2", electrical: { ...feeder(b).electrical, lengthFt: 100 } });
    const t = takeoff(b);
    expect(t.values["qto.length"]).toBeCloseTo(30.48, 6);
    expect(t.assumed).toBeUndefined();
  });

  it("estimates, and says so, when no conduit is assigned", () => {
    const b = distribution();
    drawConduit(b);
    const t = takeoff(b);
    expect(t.values["qto.length"]).toBeCloseTo(10, 6);
    expect(t.values["qto.conductor_length"]).toBeCloseTo(40, 6);
    expect(t.assumed?.["qto.length"]).toBe("Estimated as the right-angle distance from MSB to H2. No conduit is assigned.");
    expect(t.assumed?.["qto.conductor_length"]).toBe(t.assumed?.["qto.length"]);
  });

  it("estimates when only part of the route is assigned, and says the conduit doesn't reach the panel", () => {
    const b = distribution();
    drawConduit(b);
    assign(b, ["emt-s1", "emt-s2"]);
    const t = takeoff(b);
    expect(t.values["qto.length"]).toBeCloseTo(10, 6);
    expect(t.assumed?.["qto.length"]).toBe("Estimated as the right-angle distance from MSB to H2. The assigned conduit doesn't reach H2.");
  });

  it("estimates when the conduit stops at the panel's case without joining its feeder connection", () => {
    const b = distribution();
    assign(b, drawConduit(b, { joined: false }));
    expect(assignedRoute(b.head.elements, feeder(b), { runs: "assigned conduit" })).toEqual({ status: "incomplete", reason: "The assigned conduit ends at H2 but isn't joined to its Power connection." });
    expect(takeoff(b).values["qto.length"]).toBeCloseTo(10, 6);
  });

  it("estimates when the conduit stops short of the panel", () => {
    const b = distribution();
    assign(b, drawConduit(b, { joined: false, backM: 15 }));
    expect(takeoff(b).assumed?.["qto.length"]).toBe("Estimated as the right-angle distance from MSB to H2. The assigned conduit doesn't reach H2.");
  });

  it("keeps parallel sets on the estimate for now", () => {
    const b = distribution();
    assign(b, drawConduit(b));
    const electrical = feeder(b).electrical;
    b.ok({ type: "edit_service_link", linkId: "f-h2", electrical: { ...electrical, conductors: { sets: 2, phaseSize: "4/0", neutralSize: "4/0", groundSize: "4", material: "cu" } } });
    const t = takeoff(b);
    expect(t.values["qto.length"]).toBeCloseTo(10, 6);
    expect(t.values["qto.conductor_length"]).toBeCloseTo(80, 6);
    expect(t.assumed?.["qto.length"]).toBe("Estimated as the right-angle distance from MSB to H2. The assigned conduit isn't used for parallel sets yet.");
  });

  it("re-measures when an assigned run moves", () => {
    const b = distribution();
    assign(b, drawConduit(b));
    const before = takeoff(b).values["qto.length"];
    const across = b.el("emt-s2") as Extract<BimElement, { kind: "run_segment" }>;
    // Break the route: cut the across run's link to the second bend.
    const { end: _end, ...links } = across.links;
    const elements: Readonly<Record<string, BimElement>> = { ...b.head.elements, "emt-s2": { ...across, links } };
    const after = withPackSet(PackSet.create([ELECTRICAL_PACK]), () => measureElement(elements, elements["f-h2"]!));
    expect(before).toBeGreaterThan(49);
    expect(after?.values["qto.length"]).toBeCloseTo(10, 6);
    expect(after?.assumed?.["qto.length"]).toBe("Estimated as the right-angle distance from MSB to H2. The assigned conduit isn't one unbroken path.");
  });
});
