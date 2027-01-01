/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * #448: a leader that ends above or below an overflow nozzle routes to it. With no height given, the route changes
 * height on its last leg; every rule on sizes, fitting room, straight lengths, slope and flow still applies.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, builtinPartType, commandSchema, executeCommand, planCommit, portInfo, straightPiece, validateModel, withUpgradePolicy, type Changeset, type Command, type ElementId, type ModelState, type RunSegment } from "@permitzip/bim-kernel";

installFirstPartyAddOns();

const NOZZLE = "builtin:overflow-downspout-nozzle@1";
const BASE: ModelState = { modelId: "m", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const PIPE = { type: "route_run", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material: "cast_iron" }, system: { id: "st", kind: "storm", name: "Overflow" } } as const;
const attempt = (m: ModelState, c: unknown) => withUpgradePolicy(() => true, () => executeCommand(m, commandSchema.parse(c)));
const run = (m: ModelState, ...cs: unknown[]) => cs.reduce<ModelState>((a, c) => { const r = attempt(a, c); if (!r.ok) throw new Error(r.error.message); return r.model; }, m);
const refused = (m: ModelState, c: unknown): string => { const r = attempt(m, c); if (r.ok) throw new Error("expected a refusal"); return r.error.message; };

/** A nozzle at 3 m turned `deg`, and a leader ending `above` it, 3.75 m back along the way the nozzle faces. */
function site(above: number, deg = 0) {
  const turn = (y: number) => ({ x: -y * Math.sin((deg * Math.PI) / 180), y: y * Math.cos((deg * Math.PI) / 180) });
  const model = run(BASE, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "place_part", partId: "n", typeId: NOZZLE, partType: builtinPartType(NOZZLE)!.definition, levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 3_000, rotationDeg: deg, mark: "DN", values: { wall_depth: 250 } },
    { ...PIPE, idPrefix: "a", elevationMm: 3_000 + above, slopeInPerFt: 0.125, points: [turn(-6_000), turn(-4_000)] });
  const join = { ...PIPE, idPrefix: "r", from: { kind: "run_end", elementId: "a-s1", port: "end" }, to: { kind: "part", partId: "n", connectorId: "in" }, points: [turn(-4_000), turn(-250)] };
  return { model, join, turn };
}
const pieces = (m: ModelState): RunSegment[] => Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith("r-"));
const families = (m: ModelState) => Object.values(m.elements).flatMap((e) => (e.kind === "run_fitting" ? [e.family] : []));

/** Joined at the nozzle's own port, square into it, every piece long enough and the drain falling all the way. */
function expectJoined(m: ModelState, drains: boolean) {
  const port = portInfo(m.elements, { elementId: "n" as ElementId, port: "in" })!;
  const part = m.elements.n;
  const link = part?.kind === "part" ? part.links?.in : undefined;
  const last = m.elements[link?.elementId ?? ""];
  if (last?.kind !== "run_segment") throw new Error("the nozzle isn't joined");
  const tip = last[link!.port as "start" | "end"];
  const tail = last[link!.port === "end" ? "start" : "end"];
  for (const k of ["x", "y", "z"] as const) expect(tip[k]).toBeCloseTo(port.position[k], 1);
  const long = Math.hypot(tail.x - tip.x, tail.y - tip.y);
  expect(((tail.x - tip.x) * port.direction.x + (tail.y - tip.y) * port.direction.y) / long).toBeGreaterThan(0.999);
  for (const s of pieces(m)) if (drains) expect(s.start.z).toBeGreaterThan(s.end.z);
  expect(validateModel(m)).toEqual([]);
}

describe("a leader at another height joins the nozzle (#448)", () => {
  it.each([[300, "dwv.eighth_bend"], [1_000, "dwv.quarter_bend"]])("%i mm above: drops to it just before the port", (above, bend) => {
    const { model, join } = site(above);
    const done = run(model, join);
    expectJoined(done, true);
    expect(families(done)).toHaveLength(2);
    for (const f of families(done)) expect(f).toContain(bend);
    // The rest of the leg stays up: the drop is in the last metre and a half.
    expect(pieces(done)[0]!.end.y).toBeGreaterThan(-1_700);
  });

  it.each([300, 1_000])("%i mm below: refused for a drain, routed when a pump lifts it to a drawn point", (below) => {
    const { model, join, turn } = site(-below);
    expect(refused(model, join)).toMatch(/drains by gravity.*would have to climb.*route it as pumped and give a point the connection's height/);
    // A pumped run goes as drawn, so its height change is drawn too.
    expect(refused(model, { ...join, pumped: true })).toMatch(/route at that height to meet it/);
    expectJoined(run(model, { ...join, pumped: true, riseStyle: "45", points: [turn(-4_000), { ...turn(-2_500), elevationMm: 3_000 }, turn(-250)] }), false);
  });

  it("works with the nozzle turned, and keeps a level leader as it was", () => {
    for (const deg of [90, 45]) { const s = site(600, deg); expectJoined(run(s.model, s.join), true); }
    // Same height, allowing for the fall: one straight piece, no fittings.
    const flat = site(0.125 / 12 * 5_750);
    const done = run(flat.model, { ...flat.join, slopeInPerFt: 0.125 });
    expectJoined(done, true);
    expect(families(done)).toEqual([]);
  });

  it("takes the slope asked for, and only that one", () => {
    const { model, join } = site(1_000);
    expect(families(run(model, { ...join, riseStyle: "45" }))).toEqual(["dwv.eighth_bend", "dwv.eighth_bend"]);
    expect(refused(site(100).model, { ...join, riseStyle: "45" })).toMatch(/doesn't fit on the last leg.*long/);
  });

  it("says why when there is no room, when the last leg misses the port, and when a height was given", () => {
    const { model, join, turn } = site(1_000);
    const near = run(model, { ...PIPE, idPrefix: "b", elevationMm: 4_000, points: [{ x: 0, y: -2_500 }, { x: 0, y: -550 }] });
    expect(refused(near, { ...join, from: { kind: "run_end", elementId: "b-s1", port: "end" }, points: [turn(-550), turn(-250)] })).toMatch(/has to drop.*That doesn't fit on the last leg, which is 0'-11 13\/16" long/);
    expect(refused(model, { ...join, points: [turn(-4_000), { x: 1_000, y: -250 }, turn(-250)] })).toMatch(/last leg.*doesn't point into it/);
    // A stated height is still held to; the refusal now says how to let the route change it.
    expect(refused(model, { ...join, elevationMm: 3_979.167 })).toMatch(/route at that height to meet it, or give the route no height of its own and it drops just before it/);
    // Doing that works.
    expectJoined(run(model, join), true);
  });

  it("doesn't look for obstacles itself, and a point with a height moves the change clear of one", () => {
    const { model, join, turn } = site(1_000);
    // A 300 mm deep beam across the leg, 0.7 m back from the nozzle and between the two heights.
    const beam = { y: [-855, -555], z: [3_350, 3_650] } as const;
    const inside = (v: number, [lo, hi]: readonly [number, number]) => v > lo - 60 && v < hi + 60;
    const hits = (m: ModelState) => pieces(m).some((s) => Array.from({ length: 201 }, (_, i) => i / 200).some((t) => inside(s.start.y + (s.end.y - s.start.y) * t, beam.y) && inside(s.start.z + (s.end.z - s.start.z) * t, beam.z)));
    expect(hits(run(model, join))).toBe(true);
    const own = run(model, { ...join, points: [turn(-4_000), { ...turn(-3_000), elevationMm: 3_000 }, turn(-250)] });
    expectJoined(own, true);
    expect(hits(own)).toBe(false);
  });

  it("is one edit: undo takes it all back, and the join survives a save", () => {
    const { model, join } = site(1_000);
    const commit = (m: ModelState, command: Command, history: readonly Changeset[]) => {
      const d = withUpgradePolicy(() => true, () => planCommit(m, [], { idempotencyKey: command.type, baseRevision: m.revision, actor: { id: "avery", name: "Avery", kind: "human" }, command }, () => "2026-12-30T00:00:00Z", history));
      if (!d.ok) throw new Error(d.error.message);
      return d;
    };
    const first = commit(model, commandSchema.parse(join) as Command, []);
    expectJoined(JSON.parse(JSON.stringify(first.model)) as ModelState, true);
    const back = commit(first.model, { type: "undo", revision: first.changeset.revision }, [first.changeset]);
    expect(pieces(back.model)).toEqual([]);
    const part = back.model.elements.n;
    expect(part?.kind === "part" ? part.links?.in : null).toBeFalsy();
  });
});

describe("fixed sanitary ends with an automatic height change", () => {
  it.each([[20, 14, 45], [4, 24, 90]])("joins a %i ft gap and %i in drop with two %i° bends", (apart, drop, angle) => {
    const ft = 304.8;
    const pipe = { ...PIPE, size: { ...PIPE.size, material: "pvc" }, system: { id: "san", kind: "sanitary", name: "Sanitary" }, slopeInPerFt: 0.25 };
    const upper = run(BASE, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { ...pipe, idPrefix: "up", elevationMm: 8 * ft, points: [{ x: -4 * ft, y: 0 }, { x: 0, y: 0 }] });
    const high = (upper.elements["up-s1"] as RunSegment).end.z;
    const model = run(upper, { ...pipe, idPrefix: "low", elevationMm: high - drop * 25.4, points: [{ x: apart * ft, y: 0 }, { x: (apart + 6) * ft, y: 0 }] });
    const join = { ...pipe, idPrefix: "r", from: { kind: "run_end", elementId: "up-s1", port: "end" }, to: { kind: "run_end", elementId: "low-s1", port: "start" }, points: [] };
    const routed = run(model, join);
    expect(Object.values(routed.elements).flatMap((e) => e.kind === "run_fitting" ? [e.angleDeg] : [])).toEqual([angle, angle]);
    const segments = pieces(routed);
    expect(segments).toHaveLength(3);
    for (const segment of segments) {
      expect(segment.start.z).toBeGreaterThan(segment.end.z);
      expect(straightPiece(routed.elements, segment).lengthMm).toBeGreaterThan(-0.5);
    }
    expect(validateModel(routed)).toEqual([]);
    if (angle === 45) {
      // A square drop cannot fit in this gap. Never change a requested angle silently.
      const reason = refused(model, { ...join, riseStyle: "vertical" });
      expect(reason.match(/two elbows there need/g)).toHaveLength(1);
    }
  });
});
