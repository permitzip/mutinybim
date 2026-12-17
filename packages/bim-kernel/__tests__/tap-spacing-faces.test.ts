/**
 * @jest-environment node
 *
 * Issue #1247: the duct branch-spacing check compared takeoff stations along
 * the trunk and never looked at which face each takeoff leaves. Two unit bath
 * exhaust branches leaving a shaft riser north and south at the same ceiling
 * height were refused (`tap_spacing`), though their fittings never touch.
 *
 * Now the spacing applies between takeoffs on the same face, and takeoffs on
 * other faces are refused only where their bodies meet at the trunk's corner.
 * Fails on the old code: the opposed and the clear neighbouring-face pairs
 * below came back `tap_spacing`.
 */
import { DEFAULT_SETTINGS, planCommit, takeoffPairs, validateModel, type Command, type ModelState, type RunSegment, type RunSize } from "../src";

const FT = 304.8;
const IN = 25.4;
const EA = { id: "sys-ea", kind: "exhaust_air" as const, name: "Exhaust Air" };
const R8x8: RunSize = { shape: "rect", width: 8 * IN, height: 8 * IN };
const R6x4: RunSize = { shape: "rect", width: 6 * IN, height: 4 * IN };
const R4x4: RunSize = { shape: "rect", width: 4 * IN, height: 4 * IN };
const R8x4: RunSize = { shape: "rect", width: 8 * IN, height: 4 * IN };
/** Branch height on the riser (8'-6" above the floor). */
const H = 8.5 * FT;

let k = 0;
function submit(model: ModelState, command: Command) {
  return planCommit(model, [], { idempotencyKey: `tsf-${++k}`, baseRevision: model.revision, actor: { id: "avery", name: "Avery", kind: "human" }, command }, () => "2026-12-17T00:00:00.000Z");
}
function ok(model: ModelState, command: Command): ModelState {
  const d = submit(model, command);
  if (!d.ok) throw new Error(`${command.type}: ${d.error.message}`);
  return d.model;
}
const riserOf = (m: ModelState): RunSegment => {
  const r = Object.values(m.elements).find((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith("R-") && Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y) < 1);
  if (!r) throw new Error("fixture: no riser");
  return r;
};

/** A plumb 8x8 exhaust riser at the origin, from the floor to 12 ft. */
function riser(): ModelState {
  let m: ModelState = { modelId: "tsf", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = ok(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  return ok(m, { type: "route_run", idPrefix: "R", levelId: "lvl-1", domain: "duct", size: R8x8, elevationMm: 0, system: EA, points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: 12 * FT }] });
}

function branch(id: string, size: RunSize, toward: { x: number; y: number }, height = H): Command {
  return { type: "route_run", idPrefix: id, levelId: "lvl-1", domain: "duct", size, elevationMm: height, system: EA, from: { kind: "run_branch", segmentId: "R-s1" }, points: [{ x: 0, y: 0 }, { x: toward.x * 3 * FT, y: toward.y * 3 * FT }] };
}

const spacing = (m: ModelState) => validateModel(m).filter((i) => i.code === "tap_spacing");

describe("duct takeoff spacing reads which face each takeoff leaves (#1247)", () => {
  it("accepts two branches leaving opposite faces of a plumb riser at the same height", () => {
    let m = riser();
    m = ok(m, branch("N", R6x4, { x: 0, y: 1 }));
    const d = submit(m, branch("S", R4x4, { x: 0, y: -1 }));
    expect(d.ok ? null : d.error.message).toBeNull();
    if (!d.ok) return;
    expect(spacing(d.model)).toEqual([]);
    expect(validateModel(d.model)).toEqual([]);
    expect(takeoffPairs(d.model.elements, riserOf(d.model), DEFAULT_SETTINGS.minTapSpacingMm)).toEqual([
      expect.objectContaining({ relation: "opposite", gapMm: 0, bodiesOverlap: false }),
    ]);
  });

  it("accepts branches on neighbouring faces whose bodies clear the corner", () => {
    let m = riser();
    m = ok(m, branch("N", R6x4, { x: 0, y: 1 }));
    const d = submit(m, branch("E", R4x4, { x: 1, y: 0 }));
    expect(d.ok ? null : d.error.message).toBeNull();
    if (d.ok) expect(spacing(d.model)).toEqual([]);
  });

  it("still refuses neighbouring-face branches whose bodies meet at the corner", () => {
    let m = riser();
    m = ok(m, branch("N", R8x4, { x: 0, y: 1 }));
    const d = submit(m, branch("E", R8x4, { x: 1, y: 0 }));
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.error.code).toBe("tap_spacing");
      expect(d.error.message).toMatch(/meet at its corner/);
    }
  });

  it("still refuses two branches on the same face closer than the spacing", () => {
    let m = riser();
    m = ok(m, branch("N1", R4x4, { x: 0, y: 1 }));
    const d = submit(m, branch("N2", R4x4, { x: 0, y: 1 }, H + 1 * FT));
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.error.code).toBe("tap_spacing");
      expect(d.error.message).toMatch(/same face/);
    }
  });

  it("accepts same-face branches at the spacing, with an opposed branch between them", () => {
    let m = riser();
    m = ok(m, branch("N1", R4x4, { x: 0, y: 1 }, 6 * FT));
    m = ok(m, branch("S", R4x4, { x: 0, y: -1 }, 7 * FT));
    m = ok(m, branch("N2", R4x4, { x: 0, y: 1 }, 6 * FT + DEFAULT_SETTINGS.minTapSpacingMm));
    expect(spacing(m)).toEqual([]);
  });
});
