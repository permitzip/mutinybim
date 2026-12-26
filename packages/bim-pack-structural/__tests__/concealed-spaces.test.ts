/**
 * @jest-environment node
 *
 * Concealed spaces the engineer states (IRC 2021 R302.11 items 2, 3, 5 and 6, R1003.18, R1003.19, R1005.1), on a
 * small house built here. Counts, gaps and areas are worked by hand from its layout.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, ELEMENTS_CORE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_PACK_VALUES_FEATURE, KINDS_ADDON_OWNED_FEATURE, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, runScript, sliceModel, structural, units, type FireBlockingSpec, type ScriptContext } from "@permitzip/bim-script";
import { chimneyClearance, corniceCrossings, FIRE_BLOCKING_PLAN_GRAPHICS, fireBlockingOf, fireBlockingSheetSpec, outlineGap, stringerBlocks, woodOrderOf } from "../src";

installFirstPartyAddOns();
const { ft, in: inch } = units;
type Space = NonNullable<FireBlockingSpec["spaces"]>[number];
const FEATURES = [ELEMENTS_CREATE_FEATURE, ELEMENTS_CORE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_PACK_VALUES_FEATURE, KINDS_ADDON_OWNED_FEATURE, "kinds:addon_shapes", "parts:unit_codes", "parts:long_text_values", "graph:determinations", "elements:ceilings"];
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe("the geometry", () => {
  it("measures the gap between two outlines, 0 where they touch, cross or one holds the other", () => {
    const a = rect(0, 0, 100, 100);
    expect(outlineGap(a, rect(150, 0, 200, 100))).toBe(50);
    expect(outlineGap(a, rect(130, 140, 200, 200))).toBeCloseTo(50, 6);
    expect([rect(100, 0, 200, 100), rect(-50, 40, 150, 60), rect(20, 20, 30, 30), rect(-50, -50, 200, 200)].map((b) => outlineGap(a, b))).toEqual([0, 0, 0, 0]);
  });
  it("cuts stringer blocks: a 36 in. stair on 3 stringers leaves two 15.75 in. spaces, at each end of each run", () => {
    expect(stringerBlocks(36 * 25.4, 3, 1)).toEqual({ count: 4, lengthMm: expect.closeTo(15.75 * 25.4, 6) });
    expect(stringerBlocks(36 * 25.4, 2, 2)).toEqual({ count: 4, lengthMm: expect.closeTo(33 * 25.4, 6) });
    expect(stringerBlocks(50, 2, 1)).toBeNull();
  });
  it("takes a chimney's clearance from R1003.18, or from its listing, and has none for a factory-built one without a listing", () => {
    const listing = { text: "a listed one", clearanceIn: 0.5, source: "test" };
    expect(chimneyClearance({ build: "masonry", stands: "interior" })).toEqual({ mm: 50.8, section: "R1003.18" });
    expect(chimneyClearance({ build: "masonry", stands: "outside" })).toEqual({ mm: 25.4, section: "R1003.18" });
    expect(chimneyClearance({ build: "masonry", stands: "interior", listing })).toEqual({ mm: 12.7, section: "R1003.18 exception 1" });
    expect(chimneyClearance({ build: "factory_built", stands: "interior", listing })).toEqual({ mm: 12.7, section: "R1005.1" });
    expect(chimneyClearance({ build: "factory_built", stands: "interior" })).toBeNull();
  });
  it("finds the cornice at each roof edge the units' line leaves by, and its overhang; an end inside the roof is none", () => {
    const roof = rect(0, 0, 1000, 800);
    const walls = [{ a: { x: 100, y: 100 }, b: { x: 900, y: 100 }, half: 50 }, { a: { x: 100, y: 650 }, b: { x: 900, y: 650 }, half: 50 }];
    expect(corniceCrossings(roof, { x: 500, y: -10 }, { x: 500, y: 900 }, walls)).toEqual([{ at: { x: 500, y: 0 }, overhangMm: 50 }, { at: { x: 500, y: 800 }, overhangMm: 100 }]);
    expect(corniceCrossings(roof, { x: 500, y: -10 }, { x: 500, y: 400 }, walls)).toHaveLength(1);
    expect(corniceCrossings(roof, { x: 500, y: -10 }, { x: 500, y: 900 }, [])[0]?.overhangMm).toBeNull();
    expect(corniceCrossings(roof, { x: 2000, y: 0 }, { x: 2000, y: 900 }, walls)).toEqual([]);
  });
});

// 24 ft x 16 ft, Level 2 at 9 ft. South and north walls carry 2x10 joists; a 28 in. square hole takes a 24 in. chimney.
const empty = (): ModelState => ({ modelId: "concealed", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const apply = (model: ModelState, cmds: readonly Command[]): ModelState => withUpgradePolicy(() => true, () => cmds.reduce((cur, cmd) => {
  const res = executeCommand(cur, cmd);
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
  return { ...res.model, revision: (cur.revision + 1) as Revision };
}, model));
async function run(model: ModelState, body: (ctx: ScriptContext) => void): Promise<ModelState> {
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run: body });
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:spaces" }));
  if (output.kind !== "edits") throw new Error(JSON.stringify(output).slice(0, 600));
  return apply(model, output.batches);
}
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const box = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
/** A square chimney of this many inches, in the middle of the hole. */
const square = (sideIn: number) => { const h = sideIn / 24; return box(16 - h, 8 - h, 16 + h, 8 + h); };
const ids: Record<string, string> = {};
const base = (over: Partial<FireBlockingSpec> = {}): FireBlockingSpec => ({
  framing: [ids.south!, ids.north!, ids.floor!, ids.roof!], dwelling: { kind: "one_family", source: "test program" }, material: { kind: "lumber_2x", source: "test specification" },
  amendments: { text: "none", source: "test ordinance" }, ...over,
});
let house: ModelState;

beforeAll(async () => {
  house = await run(apply(empty(), [{
    type: "record_determination", determinationId: "det-irc", subject: { kind: "model" }, key: "code_of_record.structural.irc", title: "IRC", value: "IRC 2021",
    inputs: [{ key: "instrument", value: "IRC" }, { key: "edition", value: "2021" }, { key: "source_reference", value: "test adoption record" }], reasoning: "test", decidedBy: "t", decidedAt: "2026-12-26T00:00:00Z", edition: "2021", confidence: "high",
  } as Command]), (ctx) => {
    const l1 = building.level(ctx, { name: "L1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "L2", elevation: ft(9) });
    const wall = (y: number) => building.wall(ctx, { level: l1, from: at(0, y), to: at(24, y), thickness: inch(5.5), height: inch(98) });
    const [south, north] = [wall(0), wall(16)];
    const h = 28 / 24;
    const deck = building.floor(ctx, { level: l2, thickness: inch(0.75), points: box(0, 0, 24, 16), holes: [box(16 - h, 8 - h, 16 + h, 8 + h)] });
    ids.floor = structural.frameFloor(ctx, { floor: deck, joistSize: "2x10", spacing: inch(16), direction: 90, supports: [north, south], headerPlies: 2, trimmerPlies: 2 });
    const settings = { studSize: "2x6", studSpacing: inch(16), topPlates: 2, bearing: "bearing", headerSize: "2-2x10", jacksPerSide: 1 } as const;
    ids.south = structural.frameWall(ctx, { wall: south, ...settings });
    ids.north = structural.frameWall(ctx, { wall: north, ...settings });
    ids.stair = building.stair(ctx, { level: l1, from: at(2, 4), to: at(12, 4), width: ft(3) });
    const roof = building.roof(ctx, { level: l2, points: [at(0, -1), at(24, -1), at(24, 17), at(0, 17)], form: "gable", slopeDirectionDeg: 90, slopeRise: 0.5, thickness: inch(1), baseOffset: inch(108) });
    ids.roof = structural.frameRoof(ctx, { roof, rafterSize: "2x8", spacing: inch(16), supports: [south, north], ridge: { kind: "beam", size: "3-2x12", posts: [inch(2.75), inch(285)], postSize: "6x6", postBase: ft(9) } });
    ids.l1 = l1; ids.l2 = l2;
  });
  house = await run(house, (ctx) => { ids.fb = structural.fireBlocking(ctx, base()); });
}, 60_000);
const read = (m: ModelState) => fireBlockingOf(m.elements, m.elements[ids.fb!]!)!;
const restate = (over: Partial<FireBlockingSpec>, m = house) => run(m, (ctx) => { structural.fireBlocking(ctx, { ...base(over), id: ids.fb! }); });
const codes = (m: ModelState) => read(m).findings.filter((f) => f.severity !== "info").map((f) => f.code);
const place = (m: ModelState, kind: string) => read(m).places.filter((p) => p.kind === kind);
const source = "test statement";

describe("a stated soffit", () => {
  // 2 ft of soffit off the south wall from 2 ft to 10 ft along it, 7 ft up.
  const soffit = (over: object = {}): Space => ({ kind: "soffit", id: "K1", level: ids.l1!, what: "soffit", outline: box(2, 0.23, 10, 2.23), underside: ft(7), source, ...over } as Space);
  it("asks about the stud spaces behind it, and cuts a block in each when told to", async () => {
    const asked = await restate({ spaces: [soffit()] });
    const [p] = place(asked, "soffit");
    expect(p).toMatchObject({ status: "input", section: "R302.11(2)", closure: "fireblocking", key: `${ids.south}/soffit:K1/underside` });
    expect(codes(asked)).toContain("input-soffit");
    const done = await restate({ spaces: [soffit()], decisions: [{ at: p!.key, do: "block", source }] });
    // Studs at 16 in.: the spaces from 16 in. to 128 in., the end two half behind it, number 7.
    expect(place(done, "soffit")).toMatchObject([{ status: "blocked", spaces: 7 }]);
    expect(read(done).blocks).toHaveLength(7);
    expect(read(done).blocks.every((b) => Math.abs(b.z0 - 84 * 25.4) < 0.1 && b.size === "2x6")).toBe(true);
  });
  it("asks at its top too where wall carries on over it, takes the engineer's word, and says when it meets no wall", async () => {
    const both = await restate({ spaces: [soffit({ top: ft(7.5) })], decisions: [{ at: `${ids.south}/soffit:K1/top`, do: "noted", note: "1/2 in gypsum board runs up behind it", source }] });
    expect(place(both, "soffit").map((p) => p.status)).toEqual(["input", "noted"]);
    expect(codes(await restate({ spaces: [soffit({ outline: box(2, 5, 10, 7) })] }))).toContain("space-meets-nothing");
  });
});

describe("stated stringers", () => {
  it("put blocks at the top and bottom of the run in the cut list and the lumber list, and none where the underside is open", async () => {
    const spaces = (underside: "closed" | "open"): Space[] => [{ kind: "stringers", stair: ids.stair!, count: 3, size: "2x12", underside, source }];
    const closed = await restate({ spaces: spaces("closed") });
    expect(place(closed, "stairs")).toMatchObject([{ status: "blocked", spaces: 4, section: "R302.11(3)" }]);
    expect(read(closed).stringerBlocks.map((b) => [b.size, Math.round(b.lengthMm / 25.4 * 100) / 100])).toEqual(Array(4).fill(["2x12", 15.75]));
    expect(woodOrderOf(closed.elements, [ids.fb!]).cuts).toMatchObject([{ size: "2x12", count: 4 }]);
    expect(place(await restate({ spaces: spaces("open") }), "stairs")).toMatchObject([{ status: "met" }]);
  });
  it("can't be answered by asking for blocks where none can be cut", async () => {
    const m = await restate({ decisions: [{ at: `${ids.stair}/stairs`, do: "block", source }] });
    expect(place(m, "stairs")).toMatchObject([{ status: "input" }]);
    expect(read(m).findings.find((f) => f.code === "input-stairs")?.message).toMatch(/No block is cut here/);
  });
});

describe("the space under a stair (R302.7)", () => {
  const under = (over: object): Space[] => [{ kind: "under_stair", stair: ids.stair!, source, ...over } as Space];
  const all = ["walls", "underside", "soffits"];
  it("is asked about, and needs no board where it is open or sealed", async () => {
    expect(place(await restate({ spaces: [] }), "under_stair")).toMatchObject([{ status: "input", section: "R302.7", closure: "gypsum_board" }]);
    for (const space of ["open", "sealed"]) expect(place(await restate({ spaces: under({ space }) }), "under_stair")).toMatchObject([{ status: "met" }]);
  });
  it("with a door, takes 1/2 in. gypsum board on every surface: thinner, or one left bare, is open", async () => {
    const says = async (over: object) => { const m = await restate({ spaces: under({ space: "accessed", ...over }) }); return [place(m, "under_stair")[0]?.status, read(m).findings.find((f) => f.code === "under-stair-board")?.message ?? null] as const; };
    expect(await says({ board: { gypsumIn: 0.5, covers: all } })).toEqual(["noted", null]);
    expect((await says({ board: { gypsumIn: 0.375, covers: all } }))[1]).toMatch(/0\.375 in\. gypsum board is thinner/);
    expect((await says({ board: { gypsumIn: 0.625, covers: ["walls", "soffits"] } }))[1]).toMatch(/the underside is not stated/);
    expect((await says({}))[1]).toMatch(/no board is stated/);
  });
  it("on a stair that isn't there is reported", async () => {
    expect(codes(await restate({ spaces: [{ kind: "under_stair", stair: "gone", space: "open", source } as Space] }))).toContain("space-lost");
  });
});

describe("a stated chimney", () => {
  const chimney = (sideIn: number, over: object = {}): Space => ({ kind: "chimney", id: "CH1", level: ids.l1!, build: "masonry", stands: "interior", outline: square(sideIn), top: ft(17), source, ...over } as Space);
  const closure = { material: "26 gauge sheet steel", noncombustible: true, fastened: true, support: "metal_strips", source } as const;
  it("clear of the framing by 2 in. and closed with noncombustible material: 1.44 sq ft round it, and no lumber", async () => {
    const m = await restate({ spaces: [chimney(24, { closure })] });
    // 28 in. square less 24 in. square: 208 sq in.
    expect(read(m).chimneyRings).toMatchObject([{ material: "26 gauge sheet steel", areaMm2: expect.closeTo(208 * 25.4 * 25.4, 0) }]);
    expect(place(m, "chimney")).toMatchObject([{ status: "blocked", closure: "noncombustible", section: "R302.11(5), R1003.19" }]);
    expect(codes(m).filter((c) => c.startsWith("chimney"))).toEqual([]);
    expect(read(m).blocks).toEqual([]);
  });
  it("an inch larger each way, reports the framing inside its clearance, and moves nothing", async () => {
    const before = await restate({ spaces: [chimney(24, { closure })] });
    const m = await restate({ spaces: [chimney(26, { closure })] });
    const f = read(m).findings.find((x) => x.code === "chimney-clearance");
    expect(f?.message).toMatch(/needs 0'-2" \(51 mm\) clear of framing \(R1003.18\).*at 0'-1" \(25 mm\)\. Nothing is moved/);
    const others = (x: ModelState) => Object.values(x.elements).filter((e) => e.id !== ids.fb).map((e) => JSON.stringify(e)).sort();
    expect(others(m)).toEqual(others(before));
    // A listed lining's own clearance is used instead (R1003.18 exception 1).
    expect(codes(await restate({ spaces: [chimney(26, { closure, listing: { text: "listed lining system", clearanceIn: 0.5, source } })] }))).not.toContain("chimney-clearance");
  });
  it("asks for its closure, and won't take lumber", async () => {
    const open = await restate({ spaces: [chimney(24)] });
    const [p] = place(open, "chimney");
    expect(p).toMatchObject({ status: "input", key: `chimney:CH1/${ids.floor}` });
    const lumber = await restate({ spaces: [chimney(24)], decisions: [{ at: p!.key, do: "block", source }] });
    expect(place(lumber, "chimney")).toMatchObject([{ status: "input" }]);
    expect(read(lumber).blocks).toEqual([]);
  });
  it("factory-built, checks nothing without its listing, and takes only the listing's own part", async () => {
    const listing = { text: "listed factory-built chimney", clearanceIn: 2, source };
    const none = await restate({ spaces: [chimney(24, { build: "factory_built", closure })] });
    expect(codes(none)).toEqual(expect.arrayContaining(["chimney-listing", "input-chimney"]));
    expect(place(await restate({ spaces: [chimney(24, { build: "factory_built", listing, closure })] }), "chimney")).toMatchObject([{ status: "input" }]);
    expect(place(await restate({ spaces: [chimney(24, { build: "factory_built", listing, closure: { ...closure, support: "listed_part" } })] }), "chimney")).toMatchObject([{ status: "blocked" }]);
  });
  it("closes the space at a ceiling it passes through too, and says that ceiling has no opening round it", async () => {
    const m = await run(house, (ctx) => { ids.ceiling = building.ceiling(ctx, { level: ids.l1!, outline: box(13, 5, 19, 11), height: ft(7) }); });
    const r = await restate({ spaces: [chimney(24, { closure })] }, m);
    expect(place(r, "chimney").map((p) => p.key).sort()).toEqual([`chimney:CH1/${ids.ceiling}`, `chimney:CH1/${ids.floor}`].sort());
    expect(read(r).findings.filter((f) => f.code === "chimney-no-opening").map((f) => f.message)).toEqual([expect.stringMatching(/ceiling .* has no opening round the whole chimney/)]);
  });
  it("says when the floor has no opening round it", async () => {
    expect(codes(await restate({ spaces: [chimney(24, { outline: box(4, 9, 6, 11), closure })] }))).toEqual(expect.arrayContaining(["chimney-no-opening", "chimney-clearance"]));
  });
});

describe("a stated chase, and the line between two units", () => {
  const chase = (over: object = {}): Space => ({ kind: "chase", id: "V1", level: ids.l1!, outline: square(20), source, ...over } as Space);
  it("counts the material over a chase, and hands a rated shaft back as a tested assembly", async () => {
    const key = `chase:V1/${ids.floor}`;
    expect(place(await restate({ spaces: [chase()] }), "chase")).toMatchObject([{ status: "input", key, closure: "fireblocking" }]);
    const m = await restate({ spaces: [chase()], decisions: [{ at: key, do: "block", source }] });
    expect(place(m, "chase")).toMatchObject([{ status: "blocked" }]);
    expect(read(m).materialFaceMm2).toBeCloseTo(400 * 25.4 * 25.4, 0);
    const rated = await restate({ spaces: [chase({ rating: { text: "1 hour", source } })], decisions: [{ at: key, do: "block", source }] });
    expect(place(rated, "chase")).toMatchObject([{ status: "input", closure: "rated" }]);
    expect(read(rated).findings.find((f) => f.code === "input-chase")?.message).toMatch(/tested assembly, not fireblocking/);
  });
  it("finds both cornices of a two-family dwelling with their 9.25 in. overhang, and ignores the line for one family", async () => {
    const line: Space = { kind: "unit_separation", from: at(12, -3), to: at(12, 19), source };
    const two = await restate({ spaces: [line], dwelling: { kind: "two_family", source } });
    expect(place(two, "cornice").map((p) => [p.status, Math.round(p.at.y / 304.8)])).toEqual([["input", -1], ["input", 17]]);
    expect(place(two, "cornice")[0]?.text).toMatch(/9 1\/4"/);
    expect(codes(await restate({ spaces: [line] }))).toContain("space-lost");
  });
});

describe("the set as a whole", () => {
  it("refuses a space stated twice, and reports one whose level or stair is gone", async () => {
    const s: Space = { kind: "stringers", stair: ids.stair!, count: 3, size: "2x12", underside: "closed", source };
    await expect(restate({ spaces: [s, s] })).rejects.toThrow(/stated twice/);
    expect(codes(await restate({ spaces: [{ ...s, stair: "gone" }] }))).toContain("space-lost");
  });
  it("draws a chase on its own plan and on the floor it passes through, and prints what closes each place", async () => {
    const m = await restate({ spaces: [{ kind: "chase", id: "V1", level: ids.l1!, outline: square(20), source }] });
    const words = (levelId: string) => FIRE_BLOCKING_PLAN_GRAPHICS.planGraphics(m.elements[ids.fb!]!, { elements: m.elements, levelId, detail: "medium" } as never)!.flatMap((g) => (g.form === "text" ? [g.text] : []));
    expect([words(ids.l1!), words(ids.l2!)]).toEqual([["CHASE"], ["CHASE"]]);
    const spec = fireBlockingSheetSpec(m, { subjectId: ids.fb! } as never);
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.sections?.find((x) => x.title === "Places")?.headers).toEqual(["Place", "Section", "Closed by", "Status", "Spaces"]);
  });
});
