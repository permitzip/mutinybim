/**
 * @jest-environment node
 *
 * A vent taken off a fixture's own trap arm vents that fixture alone. The circuit vent check only knew a
 * vent on the fixture's own vent connector, so three such fixtures on one drain read as a circuit-vented
 * battery, with an error on every vent.
 */
import { asElementId, elementsOfKind, type ModelState, type PartTypeDefinition, type PortRef, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { analyzeVentLayout, checkCircuitVenting, plumbingRules } from "../src";
import { checkTrapVenting } from "../src/checks/trap-venting";
import { codeRulesFor } from "../src/checks/venting";
import { FT, IN, PVC, SAN, VENT, VentBuilding, fixtureType } from "./issue-1128-fixtures";

/** How a lavatory on the drain is vented: off its trap arm, at its own vent connector, or not by a vent of its own. */
type How = "arm" | "port" | "none";

interface Scene {
  readonly lavs: readonly How[];
  /** A vent on the shared drain itself, between this lavatory (1 is the most upstream) and the next. */
  readonly sharedAfter?: number;
  readonly ventIn?: number;
  /** The shared vent's size, where it differs. */
  readonly sharedIn?: number;
  /** Draw the shared drain, the trap arms or both from their low ends. */
  readonly reverse?: "main" | "arms" | "both";
  /** Cut every trap arm in two, above and below its vent. */
  readonly splitArms?: boolean;
  /** Cut the shared drain between each pair of lavatories. */
  readonly splitMain?: boolean;
  /** Tee a capped stub into every trap arm, above the vent. */
  readonly tapArms?: boolean;
  /** The first lavatory's drain is the upstream end of the shared drain, not a tee into it. */
  readonly head?: boolean;
  readonly label?: string;
  /** Lavatories whose arm vent ends in a cap, by number. */
  readonly capped?: readonly number[];
  /** Lavatories whose arm vent leaves the underside of the arm, by number. */
  readonly below?: readonly number[];
  /** Kitchen sinks in place of the lavatories: no bathroom group, so no wet vent (IPC 912.1). */
  readonly sinks?: boolean;
}

const SPACING = 5;
const pipes = (m: ModelState, system: string): RunSegment[] => elementsOfKind(m.elements, "run_segment").filter((s) => s.systemId === system);
const sloped = (s: RunSegment): boolean => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) > 100;
const between = (v: number, a: number, b: number): boolean => v > Math.min(a, b) && v < Math.max(a, b);

const LAV: PartTypeDefinition = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, rimMm: 150 });
const SINK: PartTypeDefinition = fixtureType("Kitchen sink", { dfu: 1, wasteIn: 1.25, rimMm: 150 });
const LAV_WITH_VENT: PartTypeDefinition = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, rimMm: 150, vent: true, ventZMm: 0 });

/** Lavatories 5 ft apart on a 3 in. drain falling 1/4 in. per ft towards +x, each on a 4 ft trap arm. */
function scene(spec: Scene): VentBuilding {
  const b = new VentBuilding();
  const ventIn = spec.ventIn ?? 1.5;
  const plain = spec.sinks ? SINK : LAV;
  const first = spec.head ? SPACING : 0;
  const last = (spec.lavs.length + 1) * SPACING;
  const z = (xFt: number) => (-12 - xFt * 0.25) * IN;
  const fromLowEnd = spec.reverse === "main" || spec.reverse === "both";
  const armsFromLowEnd = spec.reverse === "arms" || spec.reverse === "both";
  const upstream = spec.head ? [{ x: first * FT, y: -4 * FT }, { x: first * FT, y: 0 }] : [{ x: 0, y: 0 }];
  if (spec.head) b.place("lav-1", "pt-lav", plain, { x: first * FT, y: -4 * FT }, FT);
  const points = [...upstream, { x: last * FT, y: 0 }];
  b.ok({
    type: "route_run", idPrefix: "main", levelId: "lvl-1", domain: "pipe", size: PVC(3), slopeInPerFt: 0.25, system: SAN,
    elevationMm: fromLowEnd ? z(last) : z(first) + (spec.head ? IN : 0),
    flow: fromLowEnd ? "against_points" : "with_points",
    points: fromLowEnd ? [...points].reverse() : points,
    ...(spec.head ? { [fromLowEnd ? "to" : "from"]: { kind: "part", partId: "lav-1", connectorId: "waste" } } : {}),
  } as Parameters<VentBuilding["ok"]>[0]);
  const mainAt = (x: number): RunSegment => {
    const hit = pipes(b.head, SAN.id).find((s) => Math.abs(s.start.y) < 1 && Math.abs(s.end.y) < 1 && between(x, s.start.x, s.end.x));
    if (!hit) throw new Error(`no shared drain at x = ${x}`);
    return hit;
  };
  const armAt = (x: number, y: number): RunSegment => {
    const hit = pipes(b.head, SAN.id).find((s) => sloped(s) && Math.abs(s.start.x - x) < 1 && Math.abs(s.end.x - x) < 1 && between(y, s.start.y, s.end.y));
    if (!hit) throw new Error(`no trap arm at ${x}, ${y}`);
    return hit;
  };
  const cut = (id: string, seg: RunSegment, x: number, y: number) =>
    b.ok({ type: "split_run", segmentId: seg.id, atMm: Math.hypot(x - seg.start.x, y - seg.start.y), idPrefix: id });

  for (const [i, how] of spec.lavs.entries()) {
    const id = `lav-${i + 1}`;
    const xFt = (i + 1) * SPACING;
    const x = xFt * FT;
    if (!(spec.head && i === 0)) {
      b.place(id, how === "port" ? "pt-lav-vent" : "pt-lav", how === "port" ? LAV_WITH_VENT : plain, { x, y: -4 * FT }, 0);
      const fixture = { kind: "part" as const, partId: id, connectorId: "waste" };
      const drain = { kind: "run_branch" as const, segmentId: mainAt(x - 1).id };
      const arm = [{ x, y: -4 * FT }, { x, y: 0 }];
      b.ok({
        type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), slopeInPerFt: 0.25, system: SAN,
        ...(armsFromLowEnd
          ? { elevationMm: z(xFt), flow: "against_points", from: drain, points: arm.reverse(), to: fixture }
          : { elevationMm: z(xFt) + IN, from: fixture, points: arm, to: drain }),
      });
    }
    if (spec.tapArms) {
      b.ok({ type: "route_run", idPrefix: `${id}-stub`, levelId: "lvl-1", domain: "pipe", size: PVC(1.25), slopeInPerFt: 0.25, system: SAN, elevationMm: z(xFt) + 1.5 * IN, from: { kind: "run_branch", segmentId: armAt(x, -3 * FT).id }, points: [{ x, y: -3 * FT }, { x: x + FT, y: -3 * FT }], capEnd: true });
    }
    if (how === "arm") {
      const low = spec.below?.includes(i + 1);
      b.ok({
        type: "route_run", idPrefix: `${id}-v`, levelId: "lvl-1", domain: "pipe", size: PVC(ventIn), elevationMm: low ? -6 * FT : 12 * FT, system: VENT,
        from: { kind: "run_branch", segmentId: armAt(x, -2 * FT).id, face: low ? "bottom" : "top" }, points: [{ x, y: -2 * FT }], ...(spec.capped?.includes(i + 1) ? { capEnd: true } : {}),
      });
    } else if (how === "port") {
      b.ok({ type: "route_run", idPrefix: `${id}-v`, levelId: "lvl-1", domain: "pipe", size: PVC(ventIn), elevationMm: 7 * FT, system: VENT, from: { kind: "part", partId: id, connectorId: "v" }, points: [{ x, y: -4 * FT }, { x, y: -6 * FT }, { x, y: -6 * FT, elevationMm: 12 * FT }] });
    }
    if (spec.splitArms) {
      cut(`${id}-cut-a`, armAt(x, -2.5 * FT), x, -2.5 * FT);
      cut(`${id}-cut-b`, armAt(x, -1 * FT), x, -1 * FT);
    }
  }
  if (spec.sharedAfter !== undefined) {
    const x = (spec.sharedAfter + 0.5) * SPACING * FT;
    b.ok({ type: "route_run", idPrefix: "shared-v", levelId: "lvl-1", domain: "pipe", size: PVC(spec.sharedIn ?? ventIn), elevationMm: 12 * FT, system: VENT, from: { kind: "run_branch", segmentId: mainAt(x).id, face: "top" }, points: [{ x, y: 0 }] });
  }
  if (spec.splitMain) {
    for (let i = 1; i < spec.lavs.length; i++) cut(`main-cut-${i}`, mainAt((i + 0.25) * SPACING * FT), (i + 0.25) * SPACING * FT, 0);
  }
  if (spec.label) {
    const vent = pipes(b.head, VENT.id)[0] as RunSegment;
    b.head = { ...b.head, elements: { ...b.head.elements, [vent.id]: { ...vent, label: spec.label } as RunSegment } };
  }
  return b;
}

const lavs = (n: number, how: How): How[] => Array.from({ length: n }, () => how);
const found = (spec: Scene): string[] => checkCircuitVenting(scene(spec).head).map((f) => `${f.code} ${f.anchorId.replace(/-s\d+$/, "")}`);
const unvented = (spec: Scene): string[] => checkTrapVenting(scene(spec).head).map((f) => `${f.code} ${f.anchorId}`);
const SHARED = "circuit_vent_undersized shared-v";

describe("circuit vent check: fixtures vented on their own trap arms", () => {
  it.each([1, 2, 3, 4, 9])("%i lavatories, each with a vent on its own trap arm, are no circuit-vented battery", (n) => {
    for (const ventIn of [1.25, 1.5]) expect(found({ lavs: lavs(n, "arm"), ventIn })).toEqual([]);
  });

  it("the lint run reports nothing on three of them", () => {
    const m = scene({ lavs: lavs(3, "arm") }).head;
    const engine = new LintEngine(plumbingRules);
    engine.build(m);
    expect(engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, onlyRules: ["circuit-vent-check", "unvented-fixture-trap"] })).toEqual([]);
  });

  it("one vent on the drain that three lavatories share is still a circuit vent", () => {
    const spec = { lavs: lavs(3, "none"), sharedAfter: 1 };
    expect(found(spec)).toEqual([SHARED]);
    // The layout reader calls the first lavatory dry-vented too, so its label cannot tell the two apart.
    expect(analyzeVentLayout(scene(spec).head).fixtures.find((f) => f.fixtureId === "lav-1")?.ventedBy).toBe("dry");
    expect(found({ ...spec, lavs: lavs(9, "none") })).toEqual(["circuit_vent_too_many_fixtures main", SHARED]);
  });

  it("it is one too where the first lavatory's drain is the end of the shared drain", () => {
    for (const reverse of [undefined, "main"] as const) {
      expect(found({ lavs: lavs(3, "none"), sharedAfter: 1, head: true, reverse })).toEqual([SHARED]);
      expect(found({ lavs: lavs(3, "arm"), head: true, reverse })).toEqual([]);
    }
  });

  it.each([
    ["downstream of the battery", [...lavs(3, "none"), ...lavs(3, "arm")], 1],
    ["upstream of the battery", [...lavs(3, "arm"), ...lavs(3, "none")], 4],
    ["among the battery", ["none", "arm", "none", "arm", "none", "none"] as How[], 1],
    ["vented at their own connectors", [...lavs(3, "none"), ...lavs(2, "port")], 1],
  ])("a mix reports the shared vent alone: individually vented lavatories %s", (_where, mixed, sharedAfter) => {
    expect(found({ lavs: mixed, sharedAfter })).toEqual([SHARED]);
  });

  it("a mix counts only the fixtures that share the vent", () => {
    // Nine fixtures on the drain, six of them on the shared vent: under the limit of eight.
    expect(found({ lavs: [...lavs(6, "none"), ...lavs(3, "arm")], sharedAfter: 1, sharedIn: 2 })).toEqual([]);
    expect(found({ lavs: [...lavs(9, "none"), ...lavs(1, "arm")], sharedAfter: 1, sharedIn: 2 })).toEqual(["circuit_vent_too_many_fixtures main"]);
  });

  it("three lavatories with no vent but their neighbour's are still reported", () => {
    expect(found({ lavs: ["arm", ...lavs(3, "none")] })).toEqual(["circuit_vent_undersized lav-1-v"]);
  });

  it("a vent off the underside of an arm is not that fixture's own", () => {
    expect(found({ lavs: lavs(3, "arm"), below: [1, 2, 3] })).toEqual(["lav-1", "lav-2", "lav-3"].map((id) => `circuit_vent_undersized ${id}-v`));
  });

  it("vents on the shared drain between every pair are read once each, however many there are", () => {
    const b = scene({ lavs: lavs(30, "arm") });
    for (let i = 1; i < 30; i++) {
      const x = (i + 0.5) * SPACING * FT;
      const main = pipes(b.head, SAN.id).find((s) => Math.abs(s.start.y) < 1 && Math.abs(s.end.y) < 1 && between(x, s.start.x, s.end.x)) as RunSegment;
      b.ok({ type: "route_run", idPrefix: `mid-${i}`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 12 * FT, system: VENT, from: { kind: "run_branch", segmentId: main.id, face: "top" }, points: [{ x, y: 0 }] });
    }
    expect(checkCircuitVenting(b.head)).toEqual([]);
  });

  it.each(["main", "arms", "both"] as const)("reads the same with the drains drawn from their low ends: %s", (reverse) => {
    expect(found({ lavs: lavs(3, "arm"), reverse })).toEqual([]);
    expect(found({ lavs: lavs(3, "none"), sharedAfter: 1, reverse })).toEqual([SHARED]);
    expect(found({ lavs: [...lavs(3, "arm"), ...lavs(3, "none")], sharedAfter: 4, reverse })).toEqual([SHARED]);
  });

  it.each([
    ["trap arms cut in three", { splitArms: true }],
    ["the shared drain cut between fixtures", { splitMain: true }],
    ["both cut", { splitArms: true, splitMain: true }],
    ["a capped stub teed into every trap arm", { tapArms: true }],
  ])("reads the same with %s", (_what, how) => {
    expect(found({ lavs: lavs(3, "arm"), ...how })).toEqual([]);
    expect(found({ lavs: lavs(3, "none"), sharedAfter: 1, ...how })).toEqual([SHARED]);
    expect(found({ lavs: [...lavs(3, "none"), ...lavs(3, "arm")], sharedAfter: 1, ...how })).toEqual([SHARED]);
  });

  it("a vent named as a circuit vent is checked as one, on a trap arm or not", () => {
    expect(found({ lavs: lavs(3, "arm"), label: "Circuit Vent CV-1" })).toEqual(["lav-1", "lav-2", "lav-3"].map((id) => `circuit_vent_undersized ${id}-v`));
  });
});

/** Two sinks with no vent on the main. Two more on a side branch: one at its end, and one that tees in below the 1-1/2 in. vent there and has a vent at its own connector. */
function sideBranch(ownVent: "open" | "capped"): ModelState {
  const b = scene({ lavs: lavs(2, "none"), sinks: true });
  const x = 12.5 * FT;
  const z = (yFt: number) => (-12 - 12.5 * 0.25 + yFt * 0.25) * IN;
  const on = (test: (s: RunSegment) => boolean): string => {
    const hit = pipes(b.head, SAN.id).find(test);
    if (!hit) throw new Error("no drain there");
    return hit.id;
  };
  const side = (y: number) => on((s) => sloped(s) && Math.abs(s.start.x - x) < 1 && Math.abs(s.end.x - x) < 1 && between(y, s.start.y, s.end.y));
  const main = on((s) => Math.abs(s.start.y) < 1 && Math.abs(s.end.y) < 1 && between(x, s.start.x, s.end.x));
  b.place("end", "pt-sink", SINK, { x, y: 12 * FT }, 0);
  b.ok({ type: "route_run", idPrefix: "side", levelId: "lvl-1", domain: "pipe", size: PVC(2), slopeInPerFt: 0.25, system: SAN, elevationMm: z(12), from: { kind: "part", partId: "end", connectorId: "waste" }, points: [{ x, y: 12 * FT }, { x, y: 0 }], to: { kind: "run_branch", segmentId: main } });
  b.place("teed", "pt-sink-vent", fixtureType("Kitchen sink", { dfu: 1, wasteIn: 1.25, rimMm: 150, vent: true, ventZMm: 0 }), { x: x + 4 * FT, y: 4 * FT }, 0);
  b.ok({ type: "route_run", idPrefix: "teed-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), slopeInPerFt: 0.25, system: SAN, elevationMm: z(4) + IN, from: { kind: "part", partId: "teed", connectorId: "waste" }, points: [{ x: x + 4 * FT, y: 4 * FT }, { x, y: 4 * FT }], to: { kind: "run_branch", segmentId: side(4 * FT) } });
  b.ok({ type: "route_run", idPrefix: "side-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 12 * FT, system: VENT, from: { kind: "run_branch", segmentId: side(8 * FT), face: "top" }, points: [{ x, y: 8 * FT }] });
  b.ok({ type: "route_run", idPrefix: "teed-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 12 * FT, system: VENT, from: { kind: "part", partId: "teed", connectorId: "v" }, points: [{ x: x + 4 * FT, y: 4 * FT }], ...(ownVent === "capped" ? { capEnd: true } : {}) });
  return b.head;
}

it("a capped vent at a sink's own connector doesn't make the vent above it another sink's alone", () => {
  const sized = (model: ModelState) => checkCircuitVenting(model).map((f) => f.anchorId.replace(/-s\d+$/, ""));
  expect(sized(sideBranch("open"))).toEqual([]);
  expect(sized(sideBranch("capped"))).toContain("side-v");
});

describe("trap check: a capped vent on a trap arm beside open ones", () => {
  it("goes by the rules it is given, whichever were asked for first", () => {
    const { head } = scene({ lavs: lavs(3, "arm"), capped: [1, 2] });
    const own = codeRulesFor(head.elements);
    const allowsTwo = { ...own, venting: { ...own.venting, wetVentMaxUpstreamFixtures: 2 } };
    const codes = (rules?: typeof own) => checkTrapVenting(head, rules).map((f) => `${f.code} ${f.anchorId}`);
    const both = ["fixture_vent_capped lav-1", "fixture_vent_capped lav-2"];
    expect(codes()).toEqual(both);
    expect(codes(allowsTwo)).toEqual([]);
    expect(codes(own)).toEqual(both);
  });

  it("is reported where no neighbour may wet vent the fixture", () => {
    for (const capped of [[1], [1, 2], [2, 3]]) {
      expect(unvented({ lavs: lavs(3, "arm"), sinks: true, capped })).toEqual(capped.map((n) => `fixture_vent_capped lav-${n}`));
    }
    // Two lavatories upstream of the one with air: a wet vent allows one (IPC 912.2.1).
    expect(unvented({ lavs: lavs(3, "arm"), capped: [1, 2] })).toEqual(["fixture_vent_capped lav-1", "fixture_vent_capped lav-2"]);
  });

  it("is not reported where a neighbour's drain wet vents it, or a vent on the shared drain serves it", () => {
    for (const capped of [[], [1], [2, 3]]) expect(unvented({ lavs: lavs(3, "arm"), capped })).toEqual([]);
    expect(unvented({ lavs: lavs(3, "arm"), sinks: true, capped: [1, 2], sharedAfter: 2, sharedIn: 2 })).toEqual([]);
  });

  it("is reported below a shared vent only where no circuit vent check reads the sink with it", () => {
    const below = (n: number, more: Partial<Scene> = {}) => ({ lavs: ["none", ...lavs(n - 1, "arm")] as How[], sinks: true, capped: Array.from({ length: n - 1 }, (_, i) => i + 2), sharedAfter: 1, sharedIn: 2, ...more });
    const sized = ["lav-2", "lav-3"].map((id) => `circuit_vent_undersized ${id}-v`);
    // Two sinks are no battery, so nothing sizes the vent they share. Three are: every vent there is sized, the capped 1-1/2 in. ones too.
    expect([unvented(below(2)), found(below(2))]).toEqual([["fixture_vent_capped lav-2"], []]);
    expect([unvented(below(3)), found(below(3))]).toEqual([[], sized]);
    expect([unvented(below(3, { sharedIn: 1.5 })), found(below(3, { sharedIn: 1.5 }))]).toEqual([[], [SHARED, ...sized]]);
    // A bathroom group may be wet vented there.
    expect(unvented(below(2, { sinks: false }))).toEqual([]);
  });
});

describe("trap check: a capped vent on an arm that meets its neighbours at a fitting of its own", () => {
  type Joint = "tee" | "wye" | "cross";
  const ARMS = { tee: ["A", "B"], wye: ["A", "B"], cross: ["A", "B", "C"] } as const;
  const FROM = { A: { x: -1, y: 0 }, B: { x: 0, y: -1 }, C: { x: 0, y: 1 } } as const;

  /** Fixtures on 4 ft arms, each with a vent on a tee halfway along, that meet at one tee, wye or cross and drain on towards +x. No fitting here is hosted on a pipe. */
  function meeting(joint: Joint, kinds: Partial<Record<"A" | "B" | "C", PartTypeDefinition>>, other: PartTypeDefinition, capped: readonly string[], open: { readonly ventIn?: number; readonly label?: string; readonly vents?: readonly string[]; readonly mark?: string } = {}): ModelState {
    const b = new VentBuilding();
    const run = (idPrefix: string, system: typeof SAN | typeof VENT, inches: number, elevationMm: number, points: object[], more: object = {}) =>
      b.ok({ type: "route_run", idPrefix, levelId: "lvl-1", domain: "pipe", size: PVC(inches), system, elevationMm, points, ...more } as Parameters<VentBuilding["ok"]>[0]);
    const z = (ft: number) => (-12 + ft * 0.25) * IN;
    const point = (arm: "A" | "B" | "C", ft: number) => ({ x: FROM[arm].x * ft * FT, y: FROM[arm].y * ft * FT });
    for (const arm of ARMS[joint]) {
      const type = kinds[arm] ?? other;
      b.place(arm, type === SINK ? "pt-sink" : "pt-lav", type, point(arm, 4), 0);
      run(`${arm}-up`, SAN, 1.5, z(4), [point(arm, 4), point(arm, 2)], { slopeInPerFt: 0.25, from: { kind: "part", partId: arm, connectorId: "waste" } });
      if (open.vents?.includes(arm) ?? true) run(`${arm}-vent`, VENT, capped.includes(arm) ? 1.5 : (open.ventIn ?? 1.5), z(2), [point(arm, 2), { ...point(arm, 2), elevationMm: 12 * FT }], capped.includes(arm) ? { capEnd: true } : {});
      run(`${arm}-down`, SAN, 1.5, z(2), [point(arm, 2), { x: 0, y: 0 }], { slopeInPerFt: 0.25 });
    }
    run("out", SAN, 2, z(0), [{ x: 0, y: 0 }, { x: 10 * FT, y: 0 }], { slopeInPerFt: 0.25 });

    const elements: Record<string, ModelState["elements"][string]> = { ...b.head.elements };
    const last = (prefix: string) => pipes(b.head, SAN.id).filter((s) => s.id.startsWith(`${prefix}-s`)).at(-1)?.id ?? prefix;
    const join = (id: string, fittingType: RunFitting["fittingType"], ends: readonly (readonly [string, "start" | "end", { x: number; y: number; z: number }])[]) => {
      const model = Object.values(elements).find((el): el is RunFitting => el.kind === "run_fitting" && el.systemId === SAN.id);
      const at = elements[ends[0]?.[0] ?? ""];
      if (!model || at?.kind !== "run_segment") throw new Error(`nothing to join at ${id}`);
      const { family: _family, ...rest } = model;
      const ports = ends.map(([segId, end, direction], i) => {
        const seg = elements[segId] as RunSegment;
        elements[segId] = { ...seg, links: { ...seg.links, [end]: { elementId: asElementId(id), port: `p${i}` } satisfies PortRef } };
        return { id: `p${i}`, position: seg[end], direction, size: seg.size, link: { elementId: seg.id, port: end } };
      });
      elements[id] = { ...rest, id: asElementId(id), fittingType, label: id, position: at[ends[0]?.[1] ?? "end"], ports };
    };
    const outward = (arm: "A" | "B" | "C", sign: 1 | -1) => ({ x: FROM[arm].x * sign + 0, y: FROM[arm].y * sign + 0, z: 0 });
    for (const arm of ARMS[joint]) join(`${arm}-tee`, "tee", [[last(`${arm}-up`), "end", outward(arm, 1)], [`${arm}-down-s1`, "start", outward(arm, -1)], ...(elements[`${arm}-vent-s1`] ? [[`${arm}-vent-s1`, "start", { x: 0, y: 0, z: 1 }] as const] : [])]);
    join("meet", joint === "wye" ? "wye" : "tee", [...ARMS[joint].map((arm) => [`${arm}-down-s1`, "end", outward(arm, 1)] as const), ["out-s1", "start", { x: 1, y: 0, z: 0 }]]);
    if (open.label) for (const arm of ARMS[joint]) if (!capped.includes(arm)) elements[`${arm}-vent-s1`] = { ...(elements[`${arm}-vent-s1`] as RunSegment), label: open.label } as RunSegment;
    if (open.mark) for (const arm of ARMS[joint]) elements[arm] = { ...elements[arm], mark: `${open.mark}-${arm}` } as ModelState["elements"][string];
    return { ...b.head, elements };
  }
  const said = (joint: Joint, type: PartTypeDefinition, capped: readonly string[], kinds = {}): string[] => checkTrapVenting(meeting(joint, kinds, type, capped)).map((f) => `${f.code} ${f.elementIds.filter((id) => id.length === 1).join()}`);
  const JOINTS: readonly Joint[] = ["tee", "wye", "cross"];

  it.each(JOINTS)("is reported for a kitchen sink, which no wet vent may serve: %s", (joint) => {
    for (const arm of joint === "cross" ? ARMS.cross : (["A"] as const)) expect(said(joint, SINK, [arm])).toEqual([`fixture_vent_capped ${arm}`]);
  });

  describe.each(["tee", "wye"] as const)("a sink that joins its neighbour's drain below that neighbour's vent, at a %s", (joint) => {
    // A's drain runs straight on and B's joins it below A's vent, so A's vent could only serve B as a circuit vent.
    const both = (ventIn: number, label?: string) => {
      const m = meeting(joint, {}, SINK, ["B"], { ventIn, label });
      return { trap: checkTrapVenting(m).map((f) => `${f.code} ${f.anchorId}`), circuit: checkCircuitVenting(m).map((f) => `${f.code} ${f.anchorId}`) };
    };

    it.each([1.25, 1.5, 2])("is reported when no circuit vent check reads the two, whatever size the open vent is: %s in.", (ventIn) => {
      expect(both(ventIn)).toEqual({ trap: ["fixture_vent_capped B"], circuit: [] });
      // A label that doesn't say circuit vent changes nothing.
      expect(both(ventIn, "Vent V-1")).toEqual(both(ventIn));
    });

    it("is left to the circuit vent check when the open vent is labelled as one", () => {
      for (const ventIn of [1.25, 1.5]) expect(both(ventIn, "Circuit Vent CV-1")).toEqual({ trap: [], circuit: ["circuit_vent_undersized A-vent-s1", "circuit_vent_undersized B-vent-s1"] });
      // The capped vent is 1-1/2 in., so it is still sized. The open 2 in. vent passes.
      expect(both(2, "Circuit Vent CV-1")).toEqual({ trap: [], circuit: ["circuit_vent_undersized B-vent-s1"] });
    });
  });

  it("a vent above a cross is a circuit vent unless both drains that join there have their own", () => {
    const vented = (vents: readonly string[]) => checkCircuitVenting(meeting("cross", {}, SINK, [], { vents })).map((f) => `${f.code} ${f.anchorId}`);
    // A's drain runs straight on, below A's vent, and B's and C's join it.
    expect(vented(["A"])).toEqual(["circuit_vent_undersized A-vent-s1"]);
    expect(vented(["A", "B", "C"])).toEqual([]);
  });

  it.each(JOINTS)("reads a plain sink marked as a lavatory as one: %s", (joint) => {
    const basin = fixtureType("Sink", { dfu: 1, wasteIn: 1.25, rimMm: 150 });
    const capped = (mark?: string) => checkTrapVenting(meeting(joint, {}, basin, ["A"], { mark })).map((f) => `${f.code} ${f.anchorId}`);
    expect(capped("LAV")).toEqual([]);
    expect(capped()).toEqual(["fixture_vent_capped A"]);
  });

  it.each(JOINTS)("is not reported for a lavatory that its neighbours wet vent: %s", (joint) => {
    for (const arm of ARMS[joint]) expect(said(joint, LAV, [arm])).toEqual([]);
  });

  it.each(JOINTS)("is not reported where every vent is open: %s", (joint) => {
    for (const type of [SINK, LAV]) expect(said(joint, type, [])).toEqual([]);
  });

  it("is reported for a lavatory where a kitchen sink drains into the same joint", () => {
    for (const joint of JOINTS) expect(said(joint, LAV, ["A"], { B: SINK })).toEqual(["fixture_vent_capped A"]);
    for (const joint of ["tee", "wye"] as const) expect(said(joint, LAV, ["B"], { A: SINK })).toEqual(["fixture_vent_capped B"]);
  });
});
