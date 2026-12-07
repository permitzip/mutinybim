/**
 * @jest-environment node
 *
 * Conduit routing: the kernel routes `domain: "conduit"` runs, and the
 * Electrical add-on makes their bends at the NEC Chapter 9 Table 2 radius
 * for the trade size, refuses sizes a type isn't listed in, refuses a
 * branch (conduit ends at a box) and a run bending more than 360° between
 * pull points.
 *
 * Worked example (needs licensed review): a 3/4" EMT run 20 ft east, then
 * 10 ft north. The 90° bend's radius is 5 in. (Table 2, other bends), so it
 * reaches tan(45°) x 5 in. = 5 in. into each leg.
 */
import { DEFAULT_SETTINGS, executeCommand, legalRunAngles, planCommit, withUpgradePolicy, type Command, type ModelState, type RunFitting, type RunSegment, type RunSize } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { conduitBendRadiusMm, conduitOutsideDiameterMm, conduitSizeIssue } from "@permitzip/bim-pack-electrical";

const FT = 304.8;
const IN = 25.4;
const ALL = PackSet.create(FIRST_PARTY_ADDONS);
const EMT34: RunSize = { shape: "conduit", tradeSizeMm: 0.75 * IN, conduitType: "emt" };
const PVC4: RunSize = { shape: "conduit", tradeSizeMm: 4 * IN, conduitType: "pvc" };
const POWER = { id: "sys-pw", kind: "power" as const, name: "Power" };

let seq = 0;
function commit(model: ModelState, command: Command): ModelState {
  const d = withPackSet(ALL, () =>
    withUpgradePolicy(() => true, () => planCommit(model, [], { idempotencyKey: `cdt-${++seq}`, baseRevision: model.revision, actor: { id: "eng", name: "Eng", kind: "human" }, command }, () => "2026-12-07T00:00:00.000Z")),
  );
  if (!d.ok) throw new Error(d.error.message);
  return d.model;
}

function refusal(model: ModelState, command: Command): string {
  const r = withPackSet(ALL, () => executeCommand(model, command));
  if (r.ok) throw new Error("expected a refusal");
  return r.error.message;
}

function site(): ModelState {
  const m: ModelState = { modelId: "cdt", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
}

const run = (over: Partial<Extract<Command, { type: "route_run" }>> = {}): Command => ({
  type: "route_run", idPrefix: "c1", levelId: "lvl-1", domain: "conduit", size: EMT34, system: POWER, elevationMm: 9 * FT,
  points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }, { x: 20 * FT, y: 10 * FT }], ...over,
});

describe("conduit routing", () => {
  it("routes EMT with a bend at the Table 2 radius for its trade size", () => {
    const m = commit(site(), run());
    const segs = Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment");
    const bends = Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting");
    expect(segs).toHaveLength(2);
    expect(segs.every((s) => s.domain === "conduit" && s.size.shape === "conduit")).toBe(true);
    expect(bends).toHaveLength(1);
    expect(bends[0]).toMatchObject({ fittingType: "elbow", family: "conduit.bend", angleDeg: 90 });
    // 5 in. radius over a 3/4 in. trade size.
    expect(bends[0]?.params?.["r_over_w"]).toBeCloseTo(5 / 0.75, 3);
    expect(conduitBendRadiusMm(0.75 * IN, "other")).toBeCloseTo(5 * IN, 6);
    expect(conduitBendRadiusMm(1 * IN, "one_shot")).toBeCloseTo(5.75 * IN, 6);
  });

  it("bends any angle up to 90° and heads any way in plan", () => {
    const legal = withPackSet(ALL, () => legalRunAngles({ domain: "conduit" }));
    expect(legal).toMatchObject({ allowsAnyAngle: true, maxTurnDeg: 90 });
    const m = commit(site(), run({ points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }, { x: 30 * FT, y: 10 * FT * Math.tan(Math.PI / 6) }] }));
    const bend = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting");
    expect(bend?.angleDeg).toBeCloseTo(30, 1);
    expect(refusal(site(), run({ points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }, { x: 10 * FT, y: 10 * FT }] }))).toMatch(/turns at most 90°/);
  });

  it("refuses a trade size the type isn't listed in", () => {
    expect(conduitSizeIssue({ shape: "conduit", tradeSizeMm: 6 * IN, conduitType: "emt" })).toMatch(/EMT is listed from 1\/2" to 4" \(NEC 358\.20\), not 6"/);
    expect(refusal(site(), run({ size: { shape: "conduit", tradeSizeMm: 6 * IN, conduitType: "emt" }, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] }))).toMatch(/EMT is listed from/);
    expect(refusal(site(), run({ size: { shape: "conduit", tradeSizeMm: 0.6 * IN, conduitType: "rmc" }, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] }))).toMatch(/isn't a conduit trade size/);
  });

  it("refuses a run bending more than 360° between pull points", () => {
    const pts = [[0, 0], [20, 0], [20, 20], [0, 20], [0, 5], [10, 5]].map(([x, y]) => ({ x: (x ?? 0) * FT, y: (y ?? 0) * FT }));
    expect(refusal(site(), run({ points: pts.concat([{ x: 10 * FT, y: 15 * FT }]) }))).toMatch(/turns 450° in all, more than 360°.*pull box/);
    expect(() => commit(site(), run({ points: pts }))).not.toThrow();
  });

  it("refuses a branch: conduit ends at a box", () => {
    const m = commit(site(), run());
    expect(refusal(m, { type: "route_run", idPrefix: "c2", levelId: "lvl-1", domain: "conduit", size: EMT34, system: POWER, from: { kind: "run_branch", segmentId: "c1-s1" }, points: [{ x: 5 * FT, y: 0 }, { x: 5 * FT, y: -10 * FT }] })).toMatch(/Conduit doesn't branch.*End the run at a box/);
  });

  it("routes below grade, rising into the building at a 90° bend", () => {
    const m = commit(site(), run({ idPrefix: "db", size: PVC4, elevationMm: -3 * FT, points: [{ x: 0, y: 0 }, { x: 40 * FT, y: 0, elevationMm: 1 * FT }] }));
    const segs = Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment");
    expect(segs.map((s) => [s.start.z, s.end.z])).toEqual([[-3 * FT, -3 * FT], [-3 * FT, 1 * FT]].map(([a, b]) => [expect.closeTo(a ?? 0, 3), expect.closeTo(b ?? 0, 3)]));
    expect(conduitOutsideDiameterMm(PVC4)).toBeCloseTo(4.5 * IN, 3);
  });

  it("caps a spare conduit's end", () => {
    const m = commit(site(), run({ capEnd: true }));
    expect(Object.values(m.elements).some((e) => e.kind === "run_fitting" && e.family === "conduit.cap")).toBe(true);
  });
});
