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

  it("never turns a doubt from rounding into a landing", () => {
    const away = slide("cart", EAST, 1500), back = slide("cart", EAST, -1500), down = (byMm: number) => slide("cart", DOWN, byMm, { restsOn: ["plinth"] });
    // It stops a hair short, this far out. Out and back again leaves it just as short.
    for (const [x, gap] of [[1e7, 1e-7], [1e8, 1e-6], [1e10, 1e-4]] as const) {
      const m = over(800, [], { x });
      expect(lower(m, 800 - gap)).toMatchObject({ state: "clear", contacts: [] });
      expect(run(m, away, back, down(800 - gap))).toMatchObject({ state: "not-proven", firstNotClear: 2, blockedAt: null,
        steps: [{ state: "clear" }, { state: "clear" }, { state: "not-proven", contacts: [], unresolved: ["plinth"], unresolvedEvidence: [{ obstacleId: "plinth", reason: "closer-than-rounding-in-earlier-moves" }] }] });
      // Up and down as far as it is out.
      expect(run(m, slide("cart", UP, x), slide("cart", DOWN, x), down(800 - gap)).state).toBe("not-proven");
    }
    // So short that the distance out hides it, though the heights don't.
    const near = lower(over(800, [], { x: 1e8 }), 800 - 3e-7);
    expect(near).toMatchObject({ state: "not-proven", contacts: [], unresolvedEvidence: [{ obstacleId: "plinth", reason: "landing-not-shown" }] });
    expect(near).not.toHaveProperty("seatedOn");
  });

  it("doesn't call it a landing when it only comes down edge to edge, or may miss", () => {
    const beside = (x: number, gapMm: number) => model(part("plinth", [box([0, 0, 150], [600, 600, 300])], { x: x + 500 + gapMm }), part("cart", CUBE, { x, offsetMm: 1100 }));
    for (const [x, gapMm] of [[0, 0], [1e8, 2e-7]] as const) expect(lower(beside(x, gapMm), 800)).toMatchObject({ state: "not-proven", contacts: [], unresolved: ["plinth"] });
    expect(run(beside(1e8, 1e-6), slide("cart", EAST, 1500), slide("cart", EAST, -1500), slide("cart", DOWN, 800, { restsOn: ["plinth"] })).state).toBe("not-proven");
    expect(lower(beside(0, -1), 800).state).toBe("seated");
    expect(lower(beside(0, 1), 800).state).toBe("clear");
    // Not named, or pressed in, it is a hit as before.
    expect(lower(beside(0, 0), 800, { restsOn: [] }).state).toBe("blocked");
    expect(lower(beside(0, 0), 801).state).toBe("blocked");
  });

  it("still sees a real landing far out, down a slope and after a tall lift", () => {
    const down = (byMm: number) => slide("cart", DOWN, byMm, { restsOn: ["plinth"] });
    for (const x of [1e5, 1e7, 1e9, 1e11]) {
      const m = over(254.1, [], { x, y: -x });
      expect(lower(m, 254.1).state).toBe("seated");
      expect(run(m, slide("cart", UP, 1000), slide("cart", EAST, 1500), slide("cart", EAST, -1500), slide("cart", DOWN, 1000), down(254.1)).state).toBe("seated");
    }
    // Up 30 m, across and back, down to just above, then the last bit slowly.
    for (const [up, last] of [[30_000, 300], [29_870.4, 304.8], [30_000.1, 250.3]] as const)
      expect(run(over(800, [], { x: 12_000 }), slide("cart", UP, up), slide("cart", EAST, 4000), slide("cart", EAST, -4000), slide("cart", DOWN, up + 800 - last), down(last)).state).toBe("seated");
    // Tipped a quarter over and back.
    const tip = (byDeg: number): MoveStep => ({ kind: "turn", partId: "cart", localAxis: [1, 0, 0], localPivotMm: [0, 0, 2000], byDeg });
    expect(run(over(800), slide("cart", UP, 5000), tip(90), tip(-90), slide("cart", DOWN, 5000), down(800)).state).toBe("seated");
    // 5 along for every 12 down.
    expect(lower(over(120), 130, { localAxis: [5, 0, -12] }).state).toBe("seated");
  });

  it("finds a hair's gap that a taller lift would swallow", () => {
    const up = (byMm: number) => slide("cart", UP, byMm), down = (byMm: number) => slide("cart", DOWN, byMm, { restsOn: ["plinth"] });
    for (const [lift, gap] of [[1e5, 7e-12], [1e6, 5e-11], [1e8, 7e-9], [1e10, 9e-7]] as const) for (const back of [[lift], [lift / 2, lift / 2]])
      expect(run(over(800), up(gap), up(lift), ...back.map(mm => slide("cart", DOWN, mm)), down(800))).toMatchObject({ state: "not-proven", blockedAt: null });
    // The gap is where the model has it, and one long stroke takes back the lift as well.
    expect(run(over(800 + 9e-10), up(1e7), down(1e7 + 800)).state).toBe("not-proven");
    // Asked from partway down, only what is left of the way counts.
    for (const fromMm of [300, -300]) expect(lower(over(800), 800, { fromMm })).toMatchObject({ state: "seated", contacts: [{ enterMm: 800 - fromMm }] });
  });

  it("sees a landing near height zero on a wide support, a hundred feet above its level", () => {
    const inch = 25.4, elevationMm = -1200 * inch;
    for (let n = 4; n <= 40; n += 1) {
      const top = n * inch, offsetMm = -elevationMm - top, up = (400 + 7 * n) * inch;
      const m = model(part("plinth", [box([0, 0, top / 2], [50_000, 50_000, top])], { offsetMm }), part("cart", CUBE, { offsetMm: offsetMm + top + n * inch }));
      const low: ModelState = { ...m, elements: { ...m.elements, floor: rec("floor", "level", { name: "floor", elevationMm }) } };
      expect(lower(low, n * inch).state).toBe("seated");
      expect(run(low, slide("cart", UP, up), slide("cart", DOWN, up + (n - 3) * inch), slide("cart", DOWN, 3 * inch, { restsOn: ["plinth"] })).state).toBe("seated");
      expect(run(low, slide("cart", UP, up), slide("cart", DOWN, up + (n - 3) * inch), slide("cart", DOWN, 3 * inch - 1e-10, { restsOn: ["plinth"] })).state).not.toBe("seated");
    }
  });

  it("gives a wide support no more room for a gap than a small one", () => {
    for (const wide of [600, 50_000, 200_000]) {
      const m = model(part("plinth", [box([0, 0, 150], [wide, wide, 300])]), part("cart", CUBE, { offsetMm: 1100 }));
      const after = (byMm: number) => run(m, slide("cart", EAST, 1500), slide("cart", EAST, -1500), slide("cart", DOWN, byMm, { restsOn: ["plinth"] })).state;
      expect(after(800)).toBe("seated");
      for (const gap of [1e-11, 1.3e-10, 5e-10]) for (const state of [after(800 - gap), lower(m, 800 - gap).state]) expect(["clear", "not-proven"]).toContain(state);
    }
  });

  it("sees a small part land after a crane lift in inches and fractions", () => {
    const inch = 25.4, small = (topMm: number, dropMm: number) => model(
      part("plinth", [box([0, 0, topMm / 2], [600, 600, topMm])]), part("cart", [box([0, 0, 50], [150, 150, 100])], { offsetMm: topMm + dropMm }));
    // The first is a top at 11 in, 14 in to come down, a lift of 912 in and a last 3 in.
    for (const [unit, top, drop, lift, last] of [[inch, 11, 14, 912, 3], [inch / 16, 177, 211, 18_901, 33], [0.1, 2793, 3557, 299_873, 511], [1 / 3, 700, 1000, 89_999, 100]] as const) {
      const m = small(top * unit, drop * unit), down = (n: number) => slide("cart", DOWN, n * unit, { restsOn: ["plinth"] });
      const lifted = [slide("cart", UP, lift * unit), slide("cart", EAST, 2000), slide("cart", EAST, -2000), slide("cart", DOWN, (lift + drop - last) * unit)];
      expect(run(m, ...lifted, down(last)).state).toBe("seated");
      expect(run(m, ...lifted, slide("cart", DOWN, (last - 1) * unit, { restsOn: ["plinth"] })).state).toBe("clear");
      expect(run(m, ...lifted, down(last + 1)).state).toBe("blocked");
    }
  });

  it("calls a part left on its side landed only where its place in plan gives its height closely enough", () => {
    // Tipped a quarter over about its own x, its -y points down. It starts 800 up, and lies with 200 of it below its pivot.
    const onItsSide = (y: number, gapMm = 0) => run(
      model(part("plinth", [box([0, 0, 150], [3000, 3000, 300])], { y }), part("cart", CUBE, { y, offsetMm: 1100 })),
      slide("cart", UP, 2000), { kind: "turn", partId: "cart", localAxis: [1, 0, 0], byDeg: 90 }, slide("cart", [0, -1, 0], 2600 - gapMm, { restsOn: ["plinth"] })).state;
    for (const y of [0, 50_000.3, 400_000.7, 1e8]) expect(onItsSide(y)).toBe("seated");
    expect(onItsSide(1e8 + 0.3)).toBe("not-proven");
    for (const y of [1e8, 1e8 + 0.3]) expect(onItsSide(y, 1e-8)).toBe("not-proven");
  });

  describe("on a support whose height is in its placement, on a level far from height zero", () => {
    const R = [[-300, -300], [300, -300], [300, 300], [-300, 300]].map(([x, y]) => ({ x, y })), at = { x: 0, y: 0 };
    const start = { x: -1000, y: 0 }, end = { x: 1000, y: 0 };
    const area = (vertical: string, offsetMm: number, thickness = 300) => ["slab", { outline: R, thickness, placement: { kind: "area", levelId: "deep", offsetMm, vertical, outline: R } }] as const;
    const beam = (vertical: string, offsetMm: number) => ["beam", { start, end, widthMm: 300, depthMm: 300.1, placement: { kind: "line", levelId: "deep", start, end, startOffsetMm: offsetMm, endOffsetMm: offsetMm, lateral: "center", vertical } }] as const;
    const point = (offsetMm: number) => ({ kind: "point", levelId: "deep", position: at, offsetMm, rotationDeg: 0 });
    it.each<[string, number, number, readonly [string, object]]>([
      ["a slab by its top", -50000.3, 800.4, area("top", 50000.7)],
      ["a deeper slab", -1000000.1, 800.1, area("top", 1000000.2)],
      ["a slab by its underside", -50000.3, 800.4, area("bottom", 49700.6, 300.1)],
      ["a slab by its middle", -50000.3, 800.4, area("center", 49850.7)],
      ["a tall wall", -50000.3, 800.4, ["wall", { start, end, height: 50000.7, thickness: 300, placement: { kind: "line", levelId: "deep", start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } }]],
      ["a wall on the level its partition names", -50000.3, 800.4, ["wall", { start, end, height: 50000.7, thickness: 300, partition: { level: "deep" } }]],
      ["a column", -50000.3, 800.4, ["column", { material: "concrete", position: at, size: { x: 600, y: 600 }, height: 1000.1, placement: point(49000.6) }]],
      ["a beam by its top", -50000.3, 800.4, beam("top", 50000.7)],
      ["a beam by its underside", -50000.3, 800.4, beam("bottom", 49700.6)],
      ["furniture", -50000.3, 800.4, ["component", { category: "furniture", typeName: "Plinth", position: at, size: { x: 600, y: 600 }, rotationDeg: 0, height: 1000.1, placement: point(49000.6) }]],
    ])("sees a landing on %s, and no landing a hair short of it", (_, elevationMm, offsetMm, [kind, data]) => {
      const m = model([rec("deep", "level", { name: "deep", elevationMm }), rec("plinth", kind, data)], part("cart", CUBE, { offsetMm }));
      const after = (byMm: number) => run(m, slide("cart", EAST, 1500), slide("cart", EAST, -1500), slide("cart", DOWN, byMm, { restsOn: ["plinth"] })).state;
      expect(after(800)).toBe("seated");
      for (const gap of [2e-9, 1e-7]) expect(["clear", "not-proven"]).toContain(after(800 - gap));
      expect(after(800.001)).toBe("blocked");
    });

    it("sees a landing on a typical's copy as it does on the original", () => {
      const [kind, data] = area("top", 50000.7), copy = "bay#002/plinth";
      const bay = rec("bay", "organization", { entry: { type: "group", name: "Bay", typical: { label: "Bay", mark: "001", basePoint: { x: 0, y: 0 }, copies: [{ id: "c", mark: "002", offset: { x: 5000, y: 0 }, rotationDeg: 0 }] } } });
      const m = model([rec("deep", "level", { name: "deep", elevationMm: -50000.3 }), rec("plinth", kind, { ...data, groupId: "bay" }), bay], part("cart", CUBE, { x: 5000, offsetMm: 800.4 }));
      const after = (byMm: number) => run(m, slide("cart", EAST, 1500), slide("cart", EAST, -1500), slide("cart", DOWN, byMm, { restsOn: [copy] })).state;
      expect(after(800)).toBe("seated");
      for (const gap of [2e-9, 1e-7]) expect(["clear", "not-proven"]).toContain(after(800 - gap));
      expect(after(800.001)).toBe("blocked");
    });
  });
});
