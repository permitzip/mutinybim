/**
 * @jest-environment node
 *
 * #4886: one fixture whose drainage load can't be worked out, or only waits for a value, stopped every venting check of
 * the model. The rest is checked now, and a total that leaves the fixture out says whose load it doesn't have.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { BimElement, ModelState, PartTypeDefinition } from "@permitzip/bim-kernel";
import { checkStackVenting, checkVentLayout, reviewTrapArms } from "../src";
import { wetVentedFixtures } from "../src/checks/vent-layout";
import { aavType, fixtureType, FT, PVC, SAN, VENT, VentBuilding } from "./issue-1128-fixtures";

beforeAll(() => installFirstPartyAddOns());

const WC = fixtureType("Water Closet", { dfu: 4, wasteIn: 3 });
const SINK = fixtureType("Floor Sink", { dfu: 2, wasteIn: 1.5 });
/** The fixture with its load on its drain connector, as twice `load`, which isn't given. */
const waiting = (def: PartTypeDefinition, over: Partial<PartTypeDefinition["connectors"][number]> = { flow: { formula: "load * 2" } }): PartTypeDefinition => ({
  ...def,
  typeParams: def.typeParams.filter((p) => p.name !== "dfu"),
  typeValues: { rim_height: def.typeValues["rim_height"]! },
  instanceParams: [{ name: "load", label: "Load", kind: "number" }, { name: "n", label: "Count", kind: "number", default: 1 }],
  connectors: def.connectors.map((c) => (c.id === "waste" ? { ...c, ...over } : c)),
});
const given = (m: ModelState, id: string, values: Record<string, number>): ModelState => ({ ...m, elements: { ...m.elements, [id]: { ...m.elements[id], values } as BimElement } });

/** Two sinks on one 2 in. stack (4 DFU at most, IPC Table 913.4) that goes on up as its vent; the second is `second`. */
function oneStack(second: PartTypeDefinition): ModelState {
  const b = new VentBuilding();
  b.ok({ type: "route_run", idPrefix: "stk", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 6 * FT, flow: "with_points", system: SAN, points: [{ x: 0, y: 0, elevationMm: 6 * FT }, { x: 0, y: 0, elevationMm: -12 * FT }, { x: 20 * FT, y: 0, elevationMm: -12 * FT }] });
  b.ok({ type: "route_run", idPrefix: "sv", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 6 * FT, system: VENT, points: [{ x: 0, y: 0, elevationMm: 6 * FT }, { x: 0, y: 0, elevationMm: 16 * FT }] });
  for (const [id, typeId, def, y, joinFt] of [["s1", "pt-s1", SINK, 4, 2], ["s2", "pt-s2", second, -4, -8]] as const) {
    b.place(id, typeId, def, { x: 0, y: y * FT }, (joinFt + 1) * FT);
    b.ok({ type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: joinFt * FT, system: SAN, from: { kind: "part", partId: id, connectorId: "waste" }, points: [{ x: 0, y: y * FT, elevationMm: joinFt * FT }, { x: 0, y: 0, elevationMm: joinFt * FT }], to: { kind: "run_branch", segmentId: "stk-s1" } });
  }
  return b.head;
}

it("a stack vent total names the fixture whose load isn't known, and is checked in full once it is given", () => {
  const model = oneStack(waiting(SINK));
  const found = checkStackVenting(model);
  expect(found.map((f) => [f.code, f.severity])).toEqual([["stack_vent_load_unknown", "warning"]]);
  expect(found[0]!.message).toMatch(/^The drainage load of S2 isn't known, so whether .* isn't checked$/);
  expect(found[0]!.elementIds).toContain("s2");
  expect(checkStackVenting(given(model, "s2", { load: 1 }))).toEqual([]);
  expect(checkStackVenting(given(model, "s2", { load: 2 })).map((f) => f.code)).toContain("stack_vent_over_dfu");
});

it("the trap arm review, the layout checks and the wet vents read the rest of the model", () => {
  const model = oneStack(waiting(SINK));
  const same = oneStack(SINK);
  expect(reviewTrapArms(model, {})).toEqual(reviewTrapArms(same, {}));
  expect(checkVentLayout(model)).toEqual(checkVentLayout(same));
  expect([...wetVentedFixtures(model.elements, "drawn")]).toEqual([...wetVentedFixtures(same.elements, "drawn")]);
});

it("a drain saved with no size isn't measured, by name, and the other fixture is", () => {
  const model = given(oneStack(waiting(SINK, { flow: 2, diameter: { formula: "38.1 / n" } })), "s2", { n: 0 });
  const review = reviewTrapArms(model, {});
  if ("refused" in review) throw new Error(review.refused);
  const row = (id: string) => review.fixtures.find((f) => f.id === id);
  expect(row("s2")).toMatchObject({ status: "not_known", length: null, why: 'It isn\'t measured: its connector "Waste" can\'t be worked out: Division by zero.' });
  const before = reviewTrapArms(oneStack(SINK), {});
  expect(row("s1")).toEqual("fixtures" in before ? before.fixtures.find((f) => f.id === "s1") : null);
  expect(() => checkStackVenting(model)).not.toThrow();
});

it("a vent header's units say at least what is known, and name the fixture left out", () => {
  const scene = (headerIn: number, last: PartTypeDefinition): ModelState => {
    const b = new VentBuilding();
    for (const [stack, x, y] of [["a", 0, 0], ["b", 20, 5]] as const) {
      const foot = [{ x: x * FT, y: y * FT, elevationMm: 9 * FT }, { x: x * FT, y: y * FT, elevationMm: -4 * FT }];
      b.ok({ type: "route_run", idPrefix: `stk-${stack}`, levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: 9 * FT, flow: "with_points", system: SAN, points: [...foot, stack === "a" ? { x: 40 * FT, y: 0, elevationMm: -4 * FT } : { x: 20 * FT, y: 0, elevationMm: -4 * FT }], ...(stack === "b" ? { to: { kind: "run_branch" as const, segmentId: "stk-a-s2" } } : {}) });
      for (const [i, dx, dy, z] of [[1, -4, 0, -1], [2, 0, 4, -2.5]] as const) {
        const id = `wc-${stack}${i}`;
        const own = id === "wc-b2";
        b.place(id, own ? "pt-last" : "pt-wc", own ? last : WC, { x: (x + dx) * FT, y: (y + dy) * FT }, 0);
        b.ok({ type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: z * FT, system: SAN, from: { kind: "part", partId: id, connectorId: "waste" }, points: [{ x: (x + dx) * FT, y: (y + dy) * FT, elevationMm: z * FT }, { x: x * FT, y: y * FT, elevationMm: z * FT }], to: { kind: "run_branch", segmentId: `stk-${stack}-s1` } });
      }
    }
    b.place("outlet", "pt-outlet", { ...aavType(), familyName: "Vent through roof", typeValues: { default_connection_type: "VTR" } }, { x: 10 * FT, y: 0 }, 14 * FT);
    b.ok({ type: "route_run", idPrefix: "sv-a", levelId: "lvl-1", domain: "pipe", size: PVC(headerIn), elevationMm: 9 * FT, system: VENT, points: [{ x: 0, y: 0, elevationMm: 9 * FT }, { x: 0, y: 0, elevationMm: 11 * FT }, { x: 10 * FT, y: 0, elevationMm: 11 * FT }], to: { kind: "part", partId: "outlet", connectorId: "vent_in" } });
    const header = Object.values(b.head.elements).find((el) => el.kind === "run_segment" && el.id.startsWith("sv-a") && Math.abs(el.end.x - el.start.x) > 1000);
    const top = b.head.elements["stk-b-s1"];
    const topB = top?.kind === "run_segment" ? Math.max(top.start.z, top.end.z) : 9 * FT;
    b.ok({ type: "route_run", idPrefix: "sv-b", levelId: "lvl-1", domain: "pipe", size: PVC(headerIn), elevationMm: topB, system: VENT, points: [{ x: 20 * FT, y: 5 * FT, elevationMm: topB }, { x: 20 * FT, y: 5 * FT, elevationMm: 11 * FT }, { x: 5 * FT, y: 5 * FT, elevationMm: 11 * FT }, { x: 5 * FT, y: 0, elevationMm: 11 * FT }], to: { kind: "run_branch", segmentId: header?.id ?? "" } });
    return b.head;
  };
  const headerFindings = (m: ModelState) => checkVentLayout(m).filter((f) => f.rule.startsWith("vent-header"));
  expect(headerFindings(scene(2, WC))).toEqual([]);
  expect(headerFindings(scene(2, waiting(WC))).map((f) => f.message)).toEqual(["Review header sizing: the drainage load of WC-B2 isn't known, so the header is checked only for the rest (IPC 904.5)"]);
  const small = headerFindings(scene(1.5, waiting(WC)));
  expect(small.map((f) => f.code)).toEqual(["vent_header_limit_unknown", "vent_header_undersized"]);
  expect(small[1]!.message).toContain("carrying at least 12 DFU");
});
