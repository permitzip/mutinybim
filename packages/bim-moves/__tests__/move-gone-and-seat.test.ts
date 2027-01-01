/** @jest-environment node */
// Pieces that are gone from a step on, and a move that meets nothing until it lands on its support. Distances worked by hand.
import { DEFAULT_SETTINGS, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { checkMoveSequence, checkStraightMove, linkedMoveBounds, type MoveStep, type StraightMove } from "../src";

type Three = readonly [number, number, number];
type Place = { x?: number; y?: number; offsetMm?: number; rotationDeg?: number };
const rec = (id: string, kind: string, data: object) => ({ id, kind, version: 1, authoredRev: {}, partition: { level: "floor" }, ...data }) as unknown as BimElement;
const box = (center: Three, size: Three) => ({ kind: "box", center, size });
const part = (id: string, geometry: readonly object[], { x = 0, y = 0, offsetMm = 0, rotationDeg = 0 }: Place = {}, more: object = {}) => [
  rec(`${id}-type`, "part_type", { definition: { familyName: "Test", typeName: id, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], symbol: [], connectors: [], tagFields: [], source: { kind: "builtin", libraryVersion: "1" }, geometry } }),
  rec(id, "part", { typeId: `${id}-type`, levelId: "floor", position: { x, y }, offsetMm, rotationDeg, values: {}, mark: id, ...more })];
const model = (...elements: readonly (readonly BimElement[])[]): ModelState => ({ modelId: "gone", revision: 1 as ModelState["revision"], connections: [], settings: DEFAULT_SETTINGS,
  elements: Object.fromEntries([rec("floor", "level", { name: "floor", elevationMm: 0 }), ...elements.flat()].map(e => [e.id, e])) });
const slide = (partId: string, localAxis: Three, byMm: number, more: object = {}): MoveStep => ({ kind: "slide", partId, localAxis: [...localAxis], byMm, ...more });
const run = (m: ModelState, ...steps: readonly MoveStep[]) => checkMoveSequence(m, { kind: "sequence", steps }, []);

/** 400 square and 500 high, its middle at its insertion point in plan. */
const CUBE = [box([0, 0, 250], [400, 400, 500])];
const EAST = [1, 0, 0] as const, UP = [0, 0, 1] as const, DOWN = [0, 0, -1] as const;

describe("gone from a step on", () => {
  // The post's near face is 700 ahead of the cart's front.
  const cart = part("cart", CUBE), post = part("post", [box([0, 0, 250], [100, 100, 500])], { x: 950 });
  const m = model(cart, post);

  it("stops being in the way when its step comes, and not a step sooner", () => {
    expect(run(m, slide("cart", EAST, 2000))).toMatchObject({ state: "blocked", steps: [{ contacts: [{ obstacleId: "post", enterMm: 700 }] }] });
    expect(run(m, slide("cart", EAST, 2000, { gone: ["post"] }))).toMatchObject({ state: "clear", blockedAt: null, firstNotClear: null });
    expect(run(m, slide("cart", EAST, 2000), slide("cart", EAST, 100, { gone: ["post"] }))).toMatchObject({ state: "blocked", blockedAt: 0 });
    // Named once, it stays gone.
    expect(run(m, slide("cart", EAST, 100, { gone: ["post"] }), slide("cart", EAST, 2000)).state).toBe("clear");
    expect(run(m, { kind: "turn", partId: "cart", localAxis: [0, 0, 1], localPivotMm: [475, 0, 0], byDeg: 180 }).state).toBe("blocked");
    expect(run(m, { kind: "turn", partId: "cart", localAxis: [0, 0, 1], localPivotMm: [475, 0, 0], byDeg: 180, gone: ["post"] }).state).toBe("clear");
  });

  it("refuses an id it can't take away, by name, and asks nothing after it", () => {
    const linked = linkedMoveBounds([]).map(l => l.id);
    expect(linked.length).toBeGreaterThan(0);
    for (const id of ["pots", "floor", "post-type", ...linked]) for (const links of [[], linkedMoveBounds([])]) {
      const a = checkMoveSequence(m, { kind: "sequence", steps: [slide("cart", EAST, 100, { gone: ["post", id] }), slide("cart", EAST, 100)] }, links);
      expect(a).toMatchObject({ state: "not-proven", blockedAt: null, firstNotClear: 0 });
      expect(a.steps).toMatchObject([{ state: "not-proven", contacts: [], unresolved: [id], unresolvedEvidence: [{ obstacleId: id, reason: "gone-piece-not-found" }], clearBeforeMm: 0 }, null]);
    }
    const turned = run(m, { kind: "turn", partId: "cart", localAxis: [0, 0, 1], byDeg: 5, gone: ["pots"] });
    expect(turned.steps[0]).toMatchObject({ kind: "turn", state: "not-proven", unresolved: ["pots"], unresolvedEvidence: [{ obstacleId: "pots", reason: "gone-piece-not-found" }] });
    for (const gone of ["post", [1], [" "], null]) expect(run(m, slide("cart", EAST, 100, { gone })).state).toBe("not-proven");
  });

  it("refuses to move a part that is gone, or to stand one on it", () => {
    const a = run(m, slide("cart", EAST, 100, { gone: ["post"] }), slide("post", EAST, 100));
    expect(a).toMatchObject({ state: "not-proven", firstNotClear: 1, steps: [{ state: "clear" }, { state: "not-proven", unresolvedEvidence: [{ obstacleId: "post", reason: "moving-part-is-gone" }] }] });
    expect(run(m, slide("cart", EAST, 100, { gone: ["cart"] })).steps[0]).toMatchObject({ state: "not-proven", unresolvedEvidence: [{ obstacleId: "cart", reason: "moving-part-is-gone" }] });
    expect(run(m, slide("cart", EAST, 100, { gone: ["post"], restsOn: ["post"] })).steps[0]).toMatchObject({ state: "not-proven", unresolvedEvidence: [{ obstacleId: "post", reason: "unresolved-resting-support" }] });
  });

  it("takes a wall's openings along with it, and leaves whatever else is on it", () => {
    const wall = rec("wall", "wall", { levelId: "floor", start: { x: 1000, y: -3000 }, end: { x: 1000, y: 3000 }, height: 2700, thickness: 100, placement: { kind: "line", levelId: "floor", lateral: "center" } });
    const door = rec("door", "opening", { hostId: "wall", offset: 2500, width: 1000, height: 2100, sill: 0, openingKind: "door", swing: "left" });
    // The panel is recorded as fixed to the wall, and stands out 700 from it, in the cart's way.
    const panel = part("panel", [box([0, 0, 250], [100, 100, 500])], { x: 900 }, { host: { elementId: "wall" } });
    const whole = model(cart, [wall, door], panel), through = (gone: string[]) => run(whole, slide("cart", EAST, 2000, { gone }));
    expect(run(model(cart, [wall, door]), slide("cart", EAST, 2000)).state).not.toBe("clear");
    expect(run(model(cart, [wall, door]), slide("cart", EAST, 2000, { gone: ["wall"] })).state).toBe("clear");
    expect(through(["wall"])).toMatchObject({ state: "blocked", steps: [{ contacts: [{ obstacleId: "panel", enterMm: 650 }] }] });
    expect(through(["wall", "panel"]).state).toBe("clear");
  });

  it("puts what is gone in the receipt, and changes nothing when nothing is", () => {
    const plain = run(m, slide("cart", EAST, 100)), none = run(m, slide("cart", EAST, 100, { gone: [] })), gone = run(m, slide("cart", EAST, 100, { gone: ["post"] }));
    expect(none.basis.geometryKey).toBe(plain.basis.geometryKey);
    expect(gone.basis.geometryKey).not.toBe(plain.basis.geometryKey);
  });
});

describe("seated: clear all the way, touching only its support at the very end", () => {
  /** A plinth 300 high, and the cube held `above` it. */
  const over = (above: number, more: readonly (readonly BimElement[])[] = [], place: Place = {}) =>
    model(part("plinth", [box([0, 0, 150], [600, 600, 300])], place), part("cart", CUBE, { ...place, offsetMm: 300 + above }), ...more);
  const lower = (m: ModelState, toMm: number, more: Partial<StraightMove> = {}) =>
    checkStraightMove(m, { partId: "cart", kind: "slide", localAxis: [0, 0, -1], fromMm: 0, toMm, restsOn: ["plinth"], ...more }, []);

  it("has its own answer, neither clear nor blocked", () => {
    expect(lower(over(800), 800)).toMatchObject({ state: "seated", seatedOn: ["plinth"], contacts: [{ obstacleId: "plinth", enterMm: 800 }], clearBeforeMm: 800, unresolved: [] });
    // It stops 60 short: nothing is touched.
    const short = lower(over(800), 740);
    expect(short).toMatchObject({ state: "clear", contacts: [] });
    expect(short).not.toHaveProperty("seatedOn");
    // Not named as its support, the plinth is a hit like any other.
    expect(lower(over(800), 800, { restsOn: [] })).toMatchObject({ state: "blocked", contacts: [{ obstacleId: "plinth", enterMm: 800 }] });
  });

  it("never gives it to pressing in, a touch on the way, or rubbing", () => {
    for (const into of [1e-3, 0.005, 0.01, 1, 100]) expect(lower(over(800), 800 + into)).toMatchObject({ state: "blocked", contacts: [{ obstacleId: "plinth" }] });
    // A guide beside the cart, flush with it all the way or over the last 50.
    const flush = (top: number) => part("guide", [box([0, 0, top / 2], [100, 400, top])], { x: 250 });
    for (const top of [2000, 350]) for (const restsOn of [["plinth"], ["plinth", "guide"]])
      expect(lower(over(800, [flush(top)]), 800, { restsOn })).toMatchObject({ state: "blocked" });
    // Already standing on it: down is in, along is Main's own support rule, and up starts by touching.
    expect(lower(over(0), 10).state).toBe("blocked");
    expect(lower(over(0), 0).state).toBe("clear");
    expect(lower(over(0), 500, { localAxis: [0, 0, 1] }).state).toBe("blocked");
    // Down and out over it at a slope so shallow that it all but rubs.
    expect(lower(over(1e-9), 100, { localAxis: [1, 0, -1e-11] }).state).not.toBe("seated");
    // Lifted against something above it, named or not.
    expect(checkStraightMove(over(100, [part("lid", [box([0, 0, 50], [600, 600, 100])], { offsetMm: 1500 })]), { partId: "cart", kind: "slide", localAxis: [0, 0, 1], fromMm: 0, toMm: 600, restsOn: ["lid"] }, []))
      .toMatchObject({ state: "blocked", contacts: [{ obstacleId: "lid", enterMm: 600 }] });
  });

  it("needs everything else clear and read, and a proven touch", () => {
    // Something else is met at the same moment.
    const step = part("step", [box([0, 0, 150], [100, 100, 300])], { x: 0, y: 240 });
    expect(lower(over(800, [step]), 800)).toMatchObject({ state: "blocked" });
    expect(lower(over(800, [step]), 800, { restsOn: ["plinth", "step"] })).toMatchObject({ state: "seated", seatedOn: ["plinth", "step"] });
    expect(lower(over(800, [[rec("odd", "mystery", {})]]), 800)).toMatchObject({ state: "not-proven", unresolved: ["odd"], contacts: [{ obstacleId: "plinth" }] });
    // A round foot is known only by its outline, so its touch isn't proven.
    const drum = part("cart", [{ kind: "cylinder", center: [0, 0, 250], axis: "z", radius: 200, height: 500 }], { offsetMm: 1100 });
    expect(lower(model(part("plinth", [box([0, 0, 150], [600, 600, 300])]), drum), 800).state).toBe("not-proven");
  });

  it("holds at odd heights, far from the origin, and after earlier steps", () => {
    for (const at of [0, 12_345.678, 1e7 / 3]) for (const drop of [800, 254.1, 1e3 / 3]) {
      const m = over(drop, [], { x: at, y: -at });
      expect(lower(m, drop).state).toBe("seated");
      expect(lower(m, drop + 0.001).state).toBe("blocked");
      expect(lower(m, drop - 0.001).state).toBe("clear");
      const away = slide("cart", EAST, 1500), back = slide("cart", EAST, -1500), down = slide("cart", DOWN, drop, { restsOn: ["plinth"] });
      expect(run(m, away, back, down)).toMatchObject({ state: "seated", blockedAt: null, firstNotClear: null, steps: [{ state: "clear" }, { state: "clear" }, { state: "seated" }] });
      expect(run(m, away, back, { ...down, byMm: drop + 0.001 } as MoveStep)).toMatchObject({ state: "blocked", blockedAt: 2 });
      // Seated, it is in the way of the next one.
      expect(run(m, down, slide("plinth", UP, 1)).state).toBe("blocked");
    }
  });
});
