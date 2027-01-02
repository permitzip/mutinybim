/** @jest-environment node */
// Taking placed parts apart along straight lines, and putting them together again. Every layout is made up, and worked by hand.
import { DEFAULT_SETTINGS, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { checkFitOrder, linkedMoveBounds, MAX_APART_PIECES, takeApart } from "../src";

type Three = readonly [number, number, number];
/** Two opposite corners, in mm from the model's origin. */
type Block = readonly [Three, Three];
const rec = (id: string, kind: string, data: object) => ({ id, kind, version: 1, authoredRev: {}, partition: { level: "floor" }, ...data }) as unknown as BimElement;
const geometryOf = (blocks: readonly Block[]) => blocks.map(([a, b]) => ({ kind: "box", center: a.map((v, i) => (v + (b[i] ?? 0)) / 2), size: a.map((v, i) => (b[i] ?? 0) - v) }));
const part = (id: string, blocks: readonly Block[] | readonly object[], more: object = {}) => [
  rec(`${id}-type`, "part_type", { definition: { familyName: "Test", typeName: id, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], symbol: [], connectors: [], tagFields: [], source: { kind: "builtin", libraryVersion: "1" },
    geometry: Array.isArray(blocks[0]) ? geometryOf(blocks as readonly Block[]) : blocks } }),
  rec(id, "part", { typeId: `${id}-type`, levelId: "floor", position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, values: {}, mark: id, ...more })];
const slab = [rec("slab", "slab", { thickness: 150, outline: [[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]].map(([x, y]) => ({ x, y })) })];
const model = (...elements: readonly (readonly BimElement[])[]): ModelState => ({ modelId: "apart", revision: 1 as ModelState["revision"], connections: [], settings: DEFAULT_SETTINGS,
  elements: Object.fromEntries([rec("floor", "level", { name: "floor", elevationMm: 0 }), ...slab, ...elements.flat()].map(e => [e.id, e])) });
const apart = (m: ModelState, ...pieces: string[]) => takeApart(m, { pieces }, []);

/** 400 square and 500 high. */
const PUMP: Block[] = [[[-200, -200, 20], [200, 200, 520]]];
const WALLS: Block[] = [[[-400, -400, 20], [-380, 400, 700]], [[380, -400, 20], [400, 400, 700]], [[-380, -400, 20], [380, -380, 700]], [[-380, 380, 20], [380, 400, 700]]];
const BOTTOM: Block = [[-400, -400, 0], [400, 400, 20]], LID: Block = [[-400, -400, 700], [400, 400, 720]];
/** The same walls and top, down to the slab, open below. */
const COVER: Block[] = [...WALLS.map(([a, b]): Block => [[a[0], a[1], 0], b]), LID];
const LOW_PUMP: Block[] = [[[-200, -200, 0], [200, 200, 500]]];

it("finds no straight way out for a pump sealed in a case, and names the case", () => {
  const a = apart(model(part("pump", PUMP), part("case", [BOTTOM, ...WALLS, LID])), "pump", "case");
  expect(a.state).toBe("stuck");
  expect(a.off).toEqual([]);
  const pump = a.stuck.find(s => s.partId === "pump");
  expect(pump).toMatchObject({ why: "no-straight-way-out", by: ["case"], says: "no straight way out found: case in the way" });
  expect(pump?.tries.map(t => [t.direction, t.state, t.by])).toEqual(["up", "+x", "+y", "-x", "-y"].map(d => [d, "blocked", ["case"]]));
  expect(a.stuck.find(s => s.partId === "case")).toMatchObject({ why: "carries", by: ["pump"], tries: [] });
});

it("lifts the cover off before the pump, and puts the pump in before the cover", () => {
  const m = model(part("pump", LOW_PUMP), part("cover", COVER));
  const a = apart(m, "pump", "cover");
  expect(a).toMatchObject({ state: "order-found", reviewRequired: true, stuck: [], off: [{ partId: "cover", round: 1, direction: "up" }, { partId: "pump", round: 2, direction: "up" }] });
  expect(a.putBack).toMatchObject({ state: "fits", steps: [{ partId: "pump", state: "fits", landsOn: ["slab"] }, { partId: "cover", state: "fits", landsOn: ["slab"] }] });

  // The other way round, nothing gets the pump in.
  const wrong = checkFitOrder(m, { order: [{ partId: "cover" }, { partId: "pump" }] }, []);
  expect(wrong).toMatchObject({ state: "refused", refusedAt: 1, steps: [{ partId: "cover", state: "fits" }, { partId: "pump", state: "refused", why: "no-straight-way-in", by: ["cover"] }] });
  expect(checkFitOrder(m, { order: [{ partId: "pump" }, { partId: "cover" }] }, []).state).toBe("fits");
});

it("reports a part that hovers 60 above its support, recorded or not", () => {
  const stand = part("stand", [[[-300, -300, 0], [300, 300, 400]]]);
  const box = (up: number, more: object = {}) => part("box", [[[-200, -200, 400 + up], [200, 200, 700 + up]]], more);
  const at = (m: ModelState) => { const a = apart(m, "stand", "box"); return { state: a.state, box: a.supports.find(s => s.partId === "box") }; };
  expect(at(model(stand, box(0)))).toMatchObject({ state: "order-found", box: { state: "held", on: [{ id: "stand", how: "touches" }] } });
  expect(at(model(stand, box(60)))).toMatchObject({ state: "not-proven", box: { state: "unsupported", on: [], below: { id: "stand", gapMm: 60 } } });
  const mounted = { host: { kind: "part", elementId: "stand", at: { x: 0, y: 0 }, heightMm: 0 } };
  expect(at(model(stand, box(0, mounted)))).toMatchObject({ state: "order-found", box: { state: "held", on: [{ id: "stand", how: "recorded" }] } });
  expect(at(model(stand, box(60, mounted)))).toMatchObject({ state: "not-proven", box: { state: "unsupported", on: [{ id: "stand", how: "recorded" }], below: { id: "stand", gapMm: 60 } } });
  // A component says itself what it carries. This pad has no solid the check can read, so it may be holding the box.
  const pad = [rec("pad", "component", { category: "structural_foundation", typeName: "Pad", position: { x: 0, y: 0 }, rotationDeg: 0, height: 400, placement: { kind: "point", levelId: "floor" }, supports: ["box"] })];
  expect(at(model(pad, stand, box(60))).box).toMatchObject({ state: "not-proven", on: [{ id: "pad", how: "recorded" }], below: { id: "stand", gapMm: 60 } });
  // What stands on a hovering part isn't held either, and touching along one edge only is no rest.
  const rider = part("rider", [[[-100, -100, 760], [100, 100, 900]]]);
  expect(takeApart(model(stand, box(60), rider), { pieces: ["stand", "box", "rider"] }, []).supports.filter(s => s.state === "unsupported").map(s => s.partId)).toEqual(["box", "rider"]);
  expect(at(model(stand, part("box", [[[300, -200, 400], [700, 200, 700]]])))).toMatchObject({ box: { state: "unsupported", on: [] } });
});

it("never takes a padded shape for a support", () => {
  // The drum's outline comes within a hair of the slab, but only its outline is known.
  const drum = part("drum", [{ kind: "cylinder", center: [0, 0, 250], axis: "x", radius: 250, height: 600 }]);
  const a = apart(model(drum), "drum");
  expect(a.supports).toMatchObject([{ partId: "drum", state: "not-proven", on: [], mayTouch: ["slab"] }]);
  expect(a.state).toBe("not-proven");
});

it("with one object nearby that can't be read, nothing is clear", () => {
  const m = model(part("pump", LOW_PUMP), part("cover", COVER), [rec("odd", "mystery", {})]);
  const a = apart(m, "pump", "cover");
  expect(a).toMatchObject({ state: "not-proven", off: [] });
  // The cover is proven to be in the pump's way, whatever the odd thing is. Nobody can say the cover comes off.
  expect(a.stuck).toMatchObject([{ partId: "cover", why: "not-proven", by: ["odd"] }, { partId: "pump", why: "no-straight-way-out", by: ["cover"] }]);
  expect(a.stuck[0]?.says).toBe("not proven: odd can't be ruled out");
  expect(checkFitOrder(m, { order: [{ partId: "pump" }, { partId: "cover" }] }, [])).toMatchObject({ state: "not-proven", refusedAt: 0 });
  // Nor with linked models nobody has listed.
  expect(takeApart(model(part("pump", LOW_PUMP)), { pieces: ["pump"] }, linkedMoveBounds([])).state).toBe("not-proven");
});

it("doesn't call a piece clear while it rubs along its neighbour", () => {
  const left = part("left", [[[-400, 0, 0], [0, 400, 400]]]);
  const right = (x: number) => part("right", [[[x, 0, 0], [x + 400, 400, 400]]]);
  const a = apart(model(left, right(0)), "left", "right");
  // Up and along, their faces rub. Straight apart they only part.
  expect(a.off).toMatchObject([{ partId: "left", direction: "-x" }, { partId: "right", direction: "+x" }]);
  expect(apart(model(left, right(1)), "left", "right").off).toMatchObject([{ partId: "left", direction: "up" }, { partId: "right", direction: "up" }]);
  // Flush on all four sides there is no way but rubbing.
  const ring = part("ring", [[[-500, 0, 0], [-400, 400, 400]], [[0, 0, 0], [100, 400, 400]], [[-500, 400, 0], [100, 500, 400]], [[-500, -100, 0], [100, 0, 400]]]);
  expect(apart(model(left, ring), "left").stuck).toMatchObject([{ partId: "left", why: "no-straight-way-out", by: ["ring"] }]);
});

it("slides a cartridge out along what it stands on, and refuses it before its plate", () => {
  const plate: Block = [[-300, -200, 0], [300, 200, 50]];
  const hood: Block[] = [[[-300, -200, 400], [300, 200, 420]], [[280, -200, 50], [300, 200, 400]], [[-300, -200, 50], [280, -180, 400]], [[-300, 180, 50], [280, 200, 400]]];
  const cartridge = part("cartridge", [[[-280, -170, 50], [270, 170, 390]]]);
  const m = model(part("plate", [plate]), part("hood", hood), cartridge), a = apart(m, "plate", "hood", "cartridge");
  expect(a).toMatchObject({ state: "order-found", off: [{ partId: "cartridge", direction: "-x", round: 1 }, { partId: "hood", direction: "up", round: 1 }, { partId: "plate", direction: "up", round: 2 }] });
  expect(checkFitOrder(m, { order: [{ partId: "cartridge" }, { partId: "plate" }, { partId: "hood" }] }, [])).toMatchObject({ state: "refused", refusedAt: 0, steps: [{ why: "support-not-in-yet", by: ["plate"] }, { state: "not-asked" }, { state: "not-asked" }] });
  // Drawn as one part, the housing rises above what the cartridge slides on, and Main's support rule doesn't excuse it.
  expect(apart(model(part("housing", [plate, ...hood]), cartridge), "housing", "cartridge").stuck).toMatchObject([{ partId: "cartridge", why: "no-straight-way-out", by: ["housing"] }, { why: "carries" }]);
});

it("says the same whatever order the pieces are listed in", () => {
  const blocks: readonly (readonly [string, Block[]])[] = [["a", LOW_PUMP], ["b", COVER], ["c", [[[-100, -100, 720], [100, 100, 900]]]], ["d", [[[500, 0, 0], [800, 300, 300]]]], ["e", [[[500, 0, 300], [800, 300, 500]]]], ["f", [[[1200, 0, 0], [1300, 100, 100]]]]];
  const m = model(...blocks.map(([id, b]) => part(id, b))), ids = blocks.map(([id]) => id), first = apart(m, ...ids);
  expect(first).toMatchObject({ state: "order-found" });
  expect(first.off.map(o => [o.round, o.partId])).toEqual([[1, "c"], [1, "e"], [1, "f"], [2, "b"], [2, "d"], [3, "a"]]);
  for (let k = 1; k < 12; k++) {
    const shuffled = [...ids].sort((p, q) => ((p.charCodeAt(0) * 7919 * k) % 101) - ((q.charCodeAt(0) * 7919 * k) % 101));
    expect(apart(m, ...shuffled)).toEqual(first);
  }
  // Within a round, any order works.
  const swapped = ["a", "d", "b", "f", "e", "c"].map(partId => ({ partId }));
  expect(checkFitOrder(m, { order: swapped }, []).state).toBe("fits");
});

it("holds in inches, turned parts and far from the origin", () => {
  const inch = 25.4;
  for (const rotationDeg of [0, 90, 180, -90]) for (const position of [{ x: 0, y: 0 }, { x: 60_000.1, y: 560_000.3 }]) {
    const place = { position, rotationDeg }, big = (b: Block): Block => b.map(p => p.map(v => v * inch) as unknown as Three) as unknown as Block;
    const base = part("base", [big([[-20, -10, 0], [20, 10, 6.1]])], place), unit = part("unit", [big([[-9, -9, 0], [9, 9, 20.3]])], { ...place, offsetMm: 6.1 * inch });
    const ground = part("ground", [big([[-90, -90, -1], [90, 90, 0]])], place);
    const m = model(base, unit, ground);
    delete (m.elements as Record<string, unknown>).slab;
    const a = apart(m, "base", "unit");
    expect(a).toMatchObject({ state: "order-found", off: [{ partId: "unit", direction: "up" }, { partId: "base", direction: "up" }] });
  }
});

it("refuses a list it can't use, and bounds the work", () => {
  const m = model(part("pump", LOW_PUMP));
  for (const [pieces, id, reason] of [[["pump", "pomp"], "pomp", "not-a-placed-part"], [["slab"], "slab", "not-a-placed-part"], [["pump", "pump"], "pump", "listed-twice"]] as const)
    expect(takeApart(m, { pieces }, [])).toMatchObject({ state: "not-proven", off: [], refused: [{ id, reason }] });
  for (const pieces of [[], null, "pump", [1], Array.from({ length: MAX_APART_PIECES + 1 }, (_, i) => `p${i}`)])
    expect(takeApart(m, { pieces: pieces as unknown as string[] }, [])).toMatchObject({ state: "not-proven", refused: [{ id: "", reason: "invalid-piece-list" }] });
  expect(checkFitOrder(m, { order: [{ partId: "pump", direction: "down" as "up" }] }, [])).toMatchObject({ state: "not-proven", refused: [{ id: "pump", reason: "unknown-direction" }] });
  // Forty separate blocks: one round, one direction each way.
  const many = Array.from({ length: MAX_APART_PIECES }, (_, i) => part(`p${i}`, [[[i * 200, 0, 0], [i * 200 + 100, 100, 100]]]));
  const a = takeApart(model(...many), { pieces: Array.from({ length: MAX_APART_PIECES }, (_, i) => `p${i}`) }, []);
  expect(a.state).toBe("order-found");
  expect(a.checks).toBe(2 * MAX_APART_PIECES);
});

/** One part: a base with a low wall on each side, and the pump standing in it. Nothing readable is above. */
const TRAY = part("tray", [BOTTOM, ...WALLS.map(([a, b]): Block => [a, [b[0], b[1], 200]])]);
const ODD = [rec("odd", "mystery", {})];
const mountedOn = (elementId: string) => ({ host: { kind: "part", elementId, at: { x: 0, y: 0 }, heightMm: 0 } });
const upOf = (a: ReturnType<typeof takeApart>, id: string) => a.stuck.find(s => s.partId === id)?.tries.find(t => t.direction === "up");

it("says not proven, not blocked, when only something unreadable keeps a piece from going up out of its tray", () => {
  const inTray = [TRAY, part("pump", PUMP)];
  expect(apart(model(...inTray), "tray", "pump")).toMatchObject({ state: "order-found", off: [{ partId: "pump", direction: "up" }, { partId: "tray" }] });
  // Its outline is overhead, a little way up.
  const pipe = part("pipe", [{ kind: "cylinder", center: [0, 0, 900], axis: "x", radius: 60, height: 2000 }]);
  for (const [m, links, by] of [[model(...inTray, ODD), [], ["odd"]], [model(...inTray, pipe), [], ["pipe"]], [model(...inTray), linkedMoveBounds([]), linkedMoveBounds([]).map(l => l.id)]] as const) {
    const a = takeApart(m, { pieces: ["tray", "pump"] }, links);
    expect(a.state).toBe("not-proven");
    expect(a.stuck.find(s => s.partId === "pump")).toMatchObject({ why: "not-proven", by });
    expect(upOf(a, "pump")).toMatchObject({ state: "not-proven", by });
    // Nor may it be refused on the way in, with the tray standing there.
    expect(checkFitOrder(m, { order: [{ partId: "pump" }] }, links)).toMatchObject({ state: "not-proven", steps: [{ state: "not-proven", why: "not-proven", by }] });
  }
});

it("names only what is in the way up, not what the piece touches where it stands", () => {
  const box = (id: string, a: Three, b: Three) => part(id, [[a, b]]);
  const plinths = [box("p1", [-200, -200, 0], [200, 200, 100]), box("p2", [200, -200, 0], [600, 200, 100]), box("pump", [-200, -200, 100], [200, 200, 500])];
  const shut = part("case", [[[-400, -400, 0], [-380, 400, 520]], [[780, -400, 0], [800, 400, 520]], [[-380, -400, 0], [780, -380, 520]], [[-380, 380, 0], [780, 400, 520]], [[-400, -400, 520], [800, 400, 540]]]);
  expect(upOf(apart(model(...plinths, shut), "pump"), "pump")).toMatchObject({ state: "blocked", by: ["case"] });
  expect(upOf(apart(model(...plinths, shut, ODD), "pump"), "pump")).toMatchObject({ state: "blocked", by: ["case"] });
  expect(upOf(apart(model(...plinths, ODD), "pump"), "pump")).toMatchObject({ state: "not-proven", by: ["odd"] });
});

it("passes held, and not proven, up a whole stack", () => {
  const stateOf = (m: ModelState, ...ids: string[]) => Object.fromEntries(apart(m, ...ids).supports.map(s => [s.partId, s.state]));
  const frame = part("frame", [[[-500, -500, 0], [500, 500, 100]]]), plinth = (z: number) => part("plinth", [[[-200, -200, z], [200, 200, z + 100]]]);
  const pump = (z: number) => part("pump", [[[-150, -150, z], [150, 150, z + 340]]], mountedOn("frame"));
  expect(stateOf(model(frame, plinth(100), pump(200)), "frame", "plinth", "pump")).toEqual({ frame: "held", plinth: "held", pump: "held" });
  // The plinth hovers. The pump stands on it, and its recorded mount is out of reach.
  expect(stateOf(model(frame, plinth(160), pump(260)), "frame", "plinth", "pump")).toEqual({ frame: "held", plinth: "unsupported", pump: "unsupported" });

  // A round drum's top is only known by its outline, and nothing further up is surer than that.
  const level = (id: string, z: number) => part(id, [[[-200, -200, z], [200, 200, z + 100]]]);
  const drum = part("drum", [{ kind: "cylinder", center: [0, 0, 200], axis: "z", radius: 300, height: 400 }]);
  expect(stateOf(model(drum, level("b1", 400), level("b2", 500), level("b3", 600)), "drum", "b1", "b2", "b3")).toEqual({ drum: "not-proven", b1: "not-proven", b2: "not-proven", b3: "not-proven" });
  // Another way down that is proven settles it, whichever is read first.
  const post = part("post", [[[150, -50, 0], [200, 50, 500]]]);
  expect(stateOf(model(drum, post, level("b2", 500), level("b3", 600)), "b2", "b3")).toEqual({ b2: "held", b3: "held" });
  // A recorded support that can't be read may be holding it.
  expect(stateOf(model(ODD, part("box", [[[0, 0, 500], [100, 100, 600]]], mountedOn("odd"))), "box")).toEqual({ box: "not-proven" });
});

it("leaves a piece where it is while something not listed is mounted or standing on it", () => {
  const cover = part("cover", [[[-400, -400, 0], [400, 400, 300]]]);
  // Against its side, and just off it. Either way the cover has a clear way out.
  for (const x of [400, 405]) {
    const m = model(cover, part("bracket", [[[x, -50, 100], [x + 50, 50, 150]]], mountedOn("cover")));
    expect(apart(m, "cover")).toMatchObject({ state: "stuck", off: [], stuck: [{ partId: "cover", why: "carries", by: ["bracket"], says: "stays while it carries bracket (not listed)" }] });
    expect(checkFitOrder(m, { order: [{ partId: "cover" }] }, [])).toMatchObject({ state: "refused", refusedAt: 0, steps: [{ state: "refused", why: "carries", by: ["bracket"] }] });
    // Listed, it comes off first. Touching a side holds nothing up unless the model records the mount.
    expect(apart(m, "cover", "bracket").off.map(o => o.partId)).toEqual(["bracket", "cover"]);
  }
  // With no mount recorded, what stands on it is in the way whichever way it goes.
  const standing = apart(model(cover, part("box", [[[-50, -50, 300], [50, 50, 400]]])), "cover");
  expect(standing).toMatchObject({ state: "stuck", off: [], stuck: [{ why: "no-straight-way-out", by: ["box"] }] });
});

it("says what comes next on the same line, past where a piece counts as out", () => {
  const roomy = part("case", [[[-400, -400, 0], [-380, 400, 800]], [[380, -400, 0], [400, 400, 800]], [[-380, -400, 0], [380, -380, 800]], [[-380, 380, 0], [380, 400, 800]], [[-400, -400, 800], [400, 400, 820]]]);
  const small = part("pump", [[[-100, -100, 0], [100, 100, 200]]]);
  // The case isn't listed, and its top is 600 above the pump. Out means 100 past the box round the pieces listed.
  expect(apart(model(roomy, small), "pump").off).toMatchObject([{ partId: "pump", direction: "up", travelMm: 300, beyond: { id: "case", atMm: 600 } }]);
  expect(takeApart(model(roomy, small), { pieces: ["pump"], pastMm: 700 }, [])).toMatchObject({ state: "stuck", stuck: [{ why: "no-straight-way-out", by: ["case"] }] });
  expect(apart(model(roomy, small), "pump", "case").off).toMatchObject([{ partId: "case", beyond: null }, { partId: "pump", beyond: null }]);
  // Far outside the reach of the search too, sideways, and never the floor it slides along.
  const shelf = part("shelf", [[[-200, -200, 300], [300, 200, 320]]]), wall = part("wall", [[[9000, -500, 0], [9100, 500, 900]]]), off = part("off", [[[9000, 600, 0], [9100, 900, 900]]]);
  expect(apart(model(small, shelf, wall, off), "pump").off).toMatchObject([{ direction: "+x", beyond: { id: "wall", atMm: 8900 } }]);
});
