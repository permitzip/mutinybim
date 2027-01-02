/**
 * @jest-environment node
 *
 * Framing proposed for a whole house. A two-storey box, 40 ft x 24 ft: 2x10 joists under a 3/4 in. deck, so the lower
 * walls stop at 120 - 0.75 - 9.25 = 110 in. A wall along the middle halves the 24 ft span. The roofs are the
 * residential-cross-gable-roof example's, with its framing taken out and proposed again.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, GEOMETRY_SOLID_PROGRAM_2_FEATURE, KINDS_ADDON_OWNED_FEATURE, PARTS_PACK_VALUES_FEATURE, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, runScript, sliceModel, structural, units, type ProposeHouseFramingSpec, type ScriptContext, type ScriptOutput } from "@permitzip/bim-script";
import crossGable from "../../bim-script/examples/residential-cross-gable-roof";
import { FRAMING_KEYS, floorFramingOf, isFloorFraming, isRoofFraming, isWallFraming, readFramingSettings, roofFramingOf, wallFramingOf, type HouseFramingItem } from "../src";

installFirstPartyAddOns();
const { ft, in: inch } = units;
const FEATURES: string[] = [ELEMENTS_CREATE_FEATURE, ELEMENTS_CORE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_PACK_VALUES_FEATURE, KINDS_ADDON_OWNED_FEATURE, "kinds:addon_shapes", "parts:unit_codes", "parts:long_text"];
const empty = (unitSystem: "imperial" | "metric" = "imperial"): ModelState => ({ modelId: "house", revision: 0 as Revision, elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem } });
function apply(model: ModelState, cmds: readonly Command[]): ModelState {
  let cur = model;
  withUpgradePolicy(() => true, () => {
    for (const cmd of cmds) {
      const res = executeCommand(cur, cmd);
      if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
  });
  return cur;
}
async function runOn(model: ModelState, script: ReturnType<typeof defineScript>): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:house" }));
  return { output, model: output.kind === "edits" ? apply(model, output.batches) : model };
}
const run = (model: ModelState, body: (ctx: ScriptContext) => void) => runOn(model, defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run: body }));
async function propose(model: ModelState, spec: ProposeHouseFramingSpec, applyIt = false): Promise<{ readonly items: readonly HouseFramingItem[]; readonly model: ModelState }> {
  let items: readonly HouseFramingItem[] = [];
  const r = await run(model, (ctx) => { items = structural.proposeHouseFraming(ctx, spec); if (applyIt) structural.applyHouseFraming(ctx, items); ctx.report("n", items.length); });
  return { items, model: r.model };
}
const of = (items: readonly HouseFramingItem[], key: string): HouseFramingItem => { const i = items.find((x) => x.key === key); if (!i) throw new Error(`${key} not in ${items.map((x) => x.key).join(", ")}`); return i; };

const FLOORS = { joistSize: "2x10", spacing: inch(16), maxSpan: ft(13), headerPlies: 2, trimmerPlies: 2 } as const;
const WALLS = { studSize: "2x6", studSpacing: inch(16), topPlates: 2, headerSize: "2-2x10", jacksPerSide: 1, kingsPerSide: 1, others: "non_bearing" } as const;
const GIRDER = { size: "3-2x10", postSize: "4x4", maxPostSpacing: ft(8), postBaseBelowJoists: inch(119.25) } as const;

/** The box: walls named w<side><storey>, the long wall `mid`, a short one `closet`, and the second floor `FL`. */
const box = async (middle: boolean, unitSystem: "imperial" | "metric" = "imperial"): Promise<ModelState> => (await run(empty(unitSystem), (ctx) => {
  building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
  building.level(ctx, { id: "L2", name: "Level 2", elevation: ft(10) });
  const w = (id: string, level: string, from: [number, number], to: [number, number], height: number) => building.wall(ctx, { id, level, from: { x: inch(from[0]), y: inch(from[1]) }, to: { x: inch(to[0]), y: inch(to[1]) }, thickness: inch(5.5), height: inch(height) });
  for (const [n, level, h] of [["1", "L1", 110], ["2", "L2", 96]] as const) {
    w(`wS${n}`, level, [2.75, 2.75], [477.25, 2.75], h); w(`wN${n}`, level, [2.75, 285.25], [477.25, 285.25], h);
    w(`wW${n}`, level, [2.75, 2.75], [2.75, 285.25], h); w(`wE${n}`, level, [477.25, 2.75], [477.25, 285.25], h);
  }
  if (middle) w("mid", "L1", [2.75, 144], [477.25, 144], 110);
  w("closet", "L1", [300, 220], [360, 220], 110);
  building.floor(ctx, { id: "FL", level: "L2", thickness: inch(0.75), points: [{ x: ft(0), y: ft(0) }, { x: ft(40), y: ft(0) }, { x: ft(40), y: ft(24) }, { x: ft(0), y: ft(24) }] });
})).model;

it("runs the joists the short way, on the middle wall and not on the closet's", async () => {
  const { items, model } = await propose(await box(true), { floors: FLOORS, walls: WALLS }, true);
  const floor = of(items, "floor:FL");
  expect(floor.action).toBe("frame");
  expect([...floor.supports].sort()).toEqual(["mid-1", "wN1-1", "wS1-1"]);
  expect(floor.because.join(" ")).toMatch(/Joists run at 90°/);
  expect(floor.because.join(" ")).toMatch(/mid-1 inside the floor is taken as bearing/);
  expect(floor.because.join(" ")).toMatch(/carries none here: closet-1/);
  const set = Object.values(model.elements).find(isFloorFraming)!;
  const read = floorFramingOf(model.elements, set, "imperial")!;
  expect(read.complete).toBe(true);
  // From the outer wall's centre to the middle wall's: 144 - 2.75 = 141.25 in.
  expect(Math.max(...read.members.filter((m) => m.role === "joist").map((m) => m.spanMm ?? 0)) / 25.4).toBeCloseTo(141.25, 0);
  // What carries joists is bearing; what doesn't is left to the engineer.
  const bearing = (id: string) => { const s = Object.values(model.elements).find((e) => isWallFraming(e) && readFramingSettings(e).wallId === id)!; expect(wallFramingOf(model.elements, s, "imperial")!.complete).toBe(true); return readFramingSettings(s).settings.bearing; };
  expect([bearing("mid-1"), bearing("wN1-1"), bearing("closet-1"), bearing("wE1-1")]).toEqual(["bearing", "bearing", "non_bearing", "non_bearing"]);
  // Left unsaid, a wall nothing stands on waits for the engineer.
  const unsaid = await propose(await box(true), { floors: FLOORS, walls: { ...WALLS, others: undefined } });
  expect(of(unsaid.items, "wall:closet-1")).toMatchObject({ action: "manual" });
  expect(of(unsaid.items, "wall:closet-1").because[0]).toMatch(/not framed until then/);
});

it("frames a metric model the same, and speaks in its units", async () => {
  const metric = { ...FLOORS, spacing: units.mm(400), maxSpan: units.m(3.7) };
  const { items, model } = await propose(await box(true, "metric"), { floors: metric, walls: { ...WALLS, studSpacing: units.mm(400) } }, true);
  expect(of(items, "floor:FL").action).toBe("frame");
  expect(of(items, "floor:FL").because.join(" ")).toMatch(/3[ ,]?700 mm|3\.7\d* m/);
  expect(items.flatMap((i) => i.because).join(" ")).not.toMatch(/\d'-\d/);
  expect(floorFramingOf(model.elements, Object.values(model.elements).find(isFloorFraming)!, "metric")!.complete).toBe(true);
  // 3.5 m is under the 3.588 m the middle wall leaves: no way to frame it.
  expect(of((await propose(await box(true, "metric"), { floors: { ...metric, maxSpan: units.m(3.5) } })).items, "floor:FL").action).toBe("manual");
});

it("keeps what is framed, changed by hand or not, and proposes it no more", async () => {
  const first = await propose(await box(true), { floors: FLOORS, walls: WALLS }, true);
  const changed = (await run(first.model, (ctx) => { structural.frameWall(ctx, { wall: "mid-1", studSpacing: inch(12) }); })).model;
  const again = await propose(changed, { floors: FLOORS, walls: { ...WALLS, studSize: "2x4" } }, true);
  expect(new Set(again.items.map((i) => i.action))).toEqual(new Set(["keep"]));
  expect(again.model.elements).toEqual(changed.elements);
  // A stale proposal adds nothing either: what is there wins.
  const late = await run(changed, (ctx) => { ctx.report("made", Object.keys(structural.applyHouseFraming(ctx, first.items)).length); });
  expect(late.model.elements).toEqual(changed.elements);
});

it("keeps a steel wall added after the wood preview in the same script", async () => {
  const wallId = "wS1-1";
  const spec = { walls: { ...WALLS, bearing: [wallId] }, only: [wallId] };
  const { model } = await run(await box(false), (ctx) => {
    const before = structural.proposeHouseFraming(ctx, spec);
    expect(before).toMatchObject([{ action: "frame" }]);
    const id = structural.steelWall(ctx, { wallId, id: "SW", layout: { stud: "600S162-54", track: "600T125-54", spacingMm: 406.4, bearing: "bearing" } });
    expect(structural.applyHouseFraming(ctx, before)).toEqual({});
    expect(structural.steelWallOf(ctx, id).members.length).toBeGreaterThan(0);
    expect(structural.proposeHouseFraming(ctx, spec)).toMatchObject([{ action: "keep", framingId: id }]);
  });
  expect(Object.values(model.elements).filter(isWallFraming)).toEqual([]);
});

it("puts girders under a floor no wall divides, and says what they need", async () => {
  const none = await propose(await box(false), { floors: FLOORS });
  expect(of(none.items, "floor:FL")).toMatchObject({ action: "manual" });
  expect(of(none.items, "floor:FL").because.join(" ")).toMatch(/No girder is stated/);
  const { items, model } = await propose(await box(false), { floors: { ...FLOORS, girder: GIRDER } }, true);
  expect(of(items, "floor:FL").action).toBe("frame");
  expect(of(items, "floor:FL").because.join(" ")).toMatch(/1 girder.*check that a post can stand there/);
  const read = floorFramingOf(model.elements, Object.values(model.elements).find(isFloorFraming)!, "imperial")!;
  expect(read.complete).toBe(true);
  // 40 ft in bays of at most 8 ft: posts 8 ft apart, the ends in the end walls.
  const posts = read.members.filter((m) => m.role === "post").map((m) => (m.v0 + m.v1) / 2).sort((a, b) => a - b);
  expect(Math.max(...posts.slice(1).map((p, i) => p - posts[i]!)) / 304.8).toBeLessThanOrEqual(8.01);
});

describe("a wall under something not framed yet is never ready as non-bearing", () => {
  const wall = (items: readonly HouseFramingItem[], id: string) => of(items, `wall:${id}`);
  it.each(["floor", "roof"])("finds a narrow unframed %s crossing between sample points", async (kind) => {
    const { model } = await run(empty(), (ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.level(ctx, { id: "L2", name: "Level 2", elevation: ft(10) });
      for (const [id, at] of [["under", 0], ["clear", 18]] as const) {
        building.wall(ctx, { id, level: "L1", from: { x: ft(0), y: ft(at) }, to: { x: ft(40), y: ft(at) }, thickness: inch(5.5), height: inch(110) });
      }
      const points = [{ x: ft(4), y: ft(-2) }, { x: ft(6), y: ft(-2) }, { x: ft(6), y: ft(2) }, { x: ft(4), y: ft(2) }];
      if (kind === "floor") building.floor(ctx, { id: "FL", level: "L2", thickness: inch(0.75), points });
      else building.roof(ctx, { level: "L2", form: "gable", slopeRise: 0.5, slopeDirectionDeg: 0, thickness: inch(1), baseOffset: inch(0), points });
    });
    const { items } = await propose(model, { walls: WALLS });
    expect(wall(items, "under-1").action).toBe("manual");
    expect(wall(items, "under-1").possibleLoads).toHaveLength(1);
    expect(wall(items, "clear-1").action).toBe("frame");
  });
  it("a higher end does not erase a possible seat on the lower part of a wall", async () => {
    const model = await box(true);
    const mid = model.elements["mid-1"];
    if (mid?.kind !== "wall") throw new Error("Missing mid-1");
    const bodyProfile = [
      { atMm: 0, baseMm: 0, topMm: mid.height },
      { atMm: Math.hypot(mid.end.x - mid.start.x, mid.end.y - mid.start.y), baseMm: 0, topMm: mid.height + 500 },
    ];
    const { items } = await propose({ ...model, elements: { ...model.elements, [mid.id]: { ...mid, bodyProfile } } }, { walls: WALLS });
    expect(wall(items, mid.id)).toMatchObject({ action: "manual", possibleLoads: ["FL, whose framing isn't settled yet"] });
  });
  it("scopes the two wall proposals without losing the unframed floor above them", async () => {
    const only = ["mid-1", "closet-1"];
    const { items } = await propose(await box(true), { only, walls: WALLS });
    expect(items.map((i) => i.elementIds[0]).sort()).toEqual([...only].sort());
    for (const id of only) expect(wall(items, id)).toMatchObject({ action: "manual", possibleLoads: ["FL, whose framing isn't settled yet"] });
  });
  it("walls proposed alone, or with a floor nothing tried can frame", async () => {
    for (const spec of [{ walls: WALLS }, { walls: WALLS, floors: { ...FLOORS, maxSpan: ft(8) } }, { walls: WALLS, floors: FLOORS, levels: ["L1"] }]) {
      const { items } = await propose(await box(true), spec);
      for (const id of ["mid-1", "wN1-1", "closet-1"]) {
        expect(wall(items, id)).toMatchObject({ action: "manual", possibleLoads: ["FL, whose framing isn't settled yet"] });
        expect(wall(items, id).because[0]).toMatch(/Settle that framing first and propose again, name the wall in bearing, or include it to take it as non-bearing/);
      }
      // No floor or roof is over the upper walls.
      if (!("levels" in spec)) expect(wall(items, "wN2-1").action).toBe("frame");
    }
  });
  it("the engineer's word settles it: by name, or by including the item", async () => {
    const { items, model } = await propose(await box(true), { walls: { ...WALLS, bearing: ["mid-1"] } }, true);
    expect(wall(items, "mid-1")).toMatchObject({ action: "frame" });
    expect(wall(items, "mid-1").possibleLoads).toBeUndefined();
    expect(Object.values(model.elements).filter(isWallFraming).map((e) => readFramingSettings(e).wallId)).not.toContain("closet-1");
    const forced = await run(await box(true), (ctx) => { structural.applyHouseFraming(ctx, structural.proposeHouseFraming(ctx, { walls: WALLS }), { include: ["wall:closet-1"] }); });
    const closet = Object.values(forced.model.elements).find((e) => isWallFraming(e) && readFramingSettings(e).wallId === "closet-1");
    expect(closet && readFramingSettings(closet).settings.bearing).toBe("non_bearing");
    // Framing already stored as non-bearing is kept, and says what to look at.
    expect(wall((await propose(forced.model, { walls: WALLS })).items, "closet-1").because.join(" ")).toMatch(/Under FL, whose framing isn't settled yet: check/);
  });
  it("once the floor is framed the same walls are ready", async () => {
    const floor = await propose(await box(true), { floors: FLOORS }, true);
    const { items } = await propose(floor.model, { walls: WALLS });
    expect(items.every((i) => i.action === "frame" && !i.possibleLoads)).toBe(true);
    expect(wall(items, "mid-1").because[0]).toMatch(/^Bearing: it carries the joists of FL/);
    expect(wall(items, "closet-1").values).toMatchObject({ [FRAMING_KEYS.bearing]: "non_bearing" });
  });
  it("a wall a bearing wall stands on bears, when that one is only said to be bearing", async () => {
    const floor = await propose(await box(true), { floors: FLOORS }, true);
    const { items } = await propose(floor.model, { walls: { ...WALLS, bearing: ["wE2-1"] } });
    expect(wall(items, "wE1-1").because[0]).toMatch(/bearing wall wE2-1 above/);
    expect(wall(items, "wW1-1").values).toMatchObject({ [FRAMING_KEYS.bearing]: "non_bearing" });
  });
  it("a beam that carries joists makes the walls it ends on bearing, and not where a post takes it", async () => {
    // The box with no middle wall, and a beam along the middle under the joists instead.
    const withBeam = async (post: boolean) => (await run(await box(false), (ctx) => {
      building.beam(ctx, { level: "L1", from: { x: inch(2.75), y: inch(144) }, to: { x: inch(477.25), y: inch(144) }, width: inch(5.5), depth: inch(11.25), baseOffset: inch(110) });
      if (post) building.column(ctx, { level: "L1", at: { x: inch(2.75), y: inch(144) }, width: inch(5.5), depth: inch(5.5), height: inch(98.75) });
    })).model;
    const { items } = await propose(await withBeam(false), { floors: FLOORS, walls: WALLS });
    expect(of(items, "floor:FL").action).toBe("frame");
    for (const id of ["wW1-1", "wE1-1"]) expect(wall(items, id).because[0]).toMatch(/^Bearing: it carries .*, a beam under the joists of FL/);
    const held = await propose(await withBeam(true), { floors: FLOORS, walls: WALLS });
    expect(wall(held.items, "wW1-1").values).toMatchObject({ [FRAMING_KEYS.bearing]: "non_bearing" });
    expect(wall(held.items, "wE1-1").values).toMatchObject({ [FRAMING_KEYS.bearing]: "bearing" });
  });

  // The box with no middle wall and a beam there instead, `from` and `to` in inches along the house.
  const beamed = async (from: number, to: number, more: (ctx: ScriptContext) => void = () => undefined) => (await propose((await run(await box(false), (ctx) => {
    building.beam(ctx, { id: "B1", level: "L1", from: { x: inch(from), y: inch(144) }, to: { x: inch(to), y: inch(144) }, width: inch(5.5), depth: inch(11.25), baseOffset: inch(110) });
    more(ctx);
  })).model, { floors: FLOORS, walls: WALLS })).items;
  const partition = (ctx: ScriptContext, height: number) => building.wall(ctx, { id: "part", level: "L1", from: { x: inch(240), y: inch(100) }, to: { x: inch(240), y: inch(200) }, thickness: inch(5.5), height: inch(height) });
  it("a wall a loaded beam passes over between its ends waits for the engineer, and one well below it doesn't", async () => {
    const touching = wall(await beamed(2.75, 477.25, (ctx) => { partition(ctx, 98.75); }), "part-1");
    expect(touching).toMatchObject({ action: "manual", possibleLoads: [expect.stringMatching(/a beam that passes over it$/)] });
    expect(touching.because[0]).toMatch(/passes over it\. Name the wall in bearing, or include it to take it as non-bearing yourself/);
    const low = wall(await beamed(2.75, 477.25, (ctx) => { partition(ctx, 84); }), "part-1");
    expect(low.possibleLoads).toBeUndefined();
    expect(low.values).toMatchObject({ [FRAMING_KEYS.bearing]: "non_bearing" });
  });
  it("names a beam under the joists whose end stands on nothing, until something holds it", async () => {
    const loose = async (from: number, to: number, more?: (ctx: ScriptContext) => void) => of(await beamed(from, to, more), "floor:FL").findings.filter((f) => f.code === "beam-end").map((f) => f.message);
    const post = (x: number) => (ctx: ScriptContext) => { building.column(ctx, { level: "L1", at: { x: inch(x), y: inch(144) }, width: inch(5.5), depth: inch(5.5), height: inch(98.75) }); };
    expect(await loose(2.75, 477.25)).toEqual([]);
    expect(await loose(2.75, 470)).toEqual([expect.stringMatching(/its end at x 39'-2", y 12'-0" stands on no post, wall or beam/)]);
    expect(await loose(2.75, 470, post(470))).toEqual([]);
    // Two posts inside its ends hold a beam that hangs past both.
    expect(await loose(10, 470, (ctx) => { post(60)(ctx); post(420)(ctx); })).toEqual([]);
  });
});

describe("roofs", () => {
  const ROOFS = { rafterSize: "2x8", spacing: inch(16), ridge: { kind: "beam", size: "3-2x12", postSize: "6x6", maxPostSpacing: ft(22) }, valleySize: "2-2x10", valleyPlateSize: "2x8" } as const;
  let bare: ModelState;
  let framed: ModelState;
  beforeAll(async () => {
    framed = (await runOn(empty(), crossGable)).model;
    const sets = Object.values(framed.elements).filter((e) => e.kind === "component").map((e) => e.id);
    bare = apply(framed, [{ type: "delete_elements", ids: sets, policy: "disconnect" } as Command]);
  }, 60_000);

  it("groups the roofs that cross, picks how each pair meets, and matches the framing drawn by hand", async () => {
    const { items, model } = await propose(bare, { roofs: ROOFS }, true);
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.action)).toEqual(["frame", "frame"]);
    const words = items.map((i) => i.because.join(" "));
    expect(words.some((w) => /valley rafters carry the jacks of both/.test(w))).toBe(true);
    expect(words.some((w) => /Valley rafters were tried first/.test(w))).toBe(true);
    const mine = Object.values(model.elements).filter(isRoofFraming).map((e) => roofFramingOf(model.elements, e, "imperial")!);
    expect(mine.every((r) => r.complete)).toBe(true);
    const hand = Object.values(framed.elements).filter(isRoofFraming).map((e) => roofFramingOf(framed.elements, e, "imperial")!).find((r) => r.members.some((m) => m.role === "valley_rafter"))!;
    const same = mine.find((r) => r.members.some((m) => m.role === "valley_rafter"))!;
    const keys = (r: typeof hand) => r.members.map((m) => `${m.key} ${Math.round(m.lengthMm)}`).sort();
    expect(keys(same)).toEqual(keys(hand));
  });

  it("asks for a valley size, and leaves out what it is told to", async () => {
    const { valleySize: _a, valleyPlateSize: _b, ...no } = ROOFS;
    const { items } = await propose(bare, { roofs: no });
    expect(items.every((i) => i.action === "manual" && /need a valley size/.test(i.because.join(" ")))).toBe(true);
    const some = await propose(bare, { roofs: ROOFS, except: [items[0]!.elementIds[0]!, items[0]!.elementIds[1]!] });
    expect(some.items).toHaveLength(1);
  });
});

it("refuses a spec that states nothing, and options it does not know", async () => {
  const refuse = async (spec: object) => { try { await propose(await box(true), spec); return ""; } catch (e) { return String(e); } };
  expect(await refuse({})).toMatch(/Nothing is assumed/);
  expect(await refuse({ floors: { ...FLOORS, maxSpan: 13 } })).toMatch(/maxSpan is a length/);
  expect(await refuse({ floors: { ...FLOORS, joistSize: "TJI" } })).toMatch(/not a sawn or built-up size/);
  expect(await refuse({ roofs: { rafterSize: "2x8", spacing: inch(16), ridge: { kind: "beam", size: "3-2x12" } } })).toMatch(/a ridge beam stands on posts/);
  expect(await refuse({ walls: { ...WALLS, others: "maybe" } })).toMatch(/"bearing" or "non_bearing"/);
});
