// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Hanger rods and the joists above them (#547). "to_structure" takes a rod to the deck, through a joist that stands
 * in between. `clear` finds the nearest point along the run where every rod misses it, and says what it did.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, executeCommand, partBaseMm, supportRods, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { bodiesNear, boxConvex, measurePair } from "@permitzip/bim-lint";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, defineScript, routes, runScript, sliceModel, structural, units, type ScriptContext } from "../src";

installFirstPartyAddOns();
const { mm, in: inch, ft } = units;
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
/** Joists every 600 mm from x 0, so one stands at x 3000. The deck's underside is at 3981 mm, and a joist's at 3727. */
const DECK = 3981, JOIST = 3000;

function apply(model: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () => commands.reduce((m, command) => {
    const r = executeCommand(m, command);
    if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
    return r.model;
  }, model));
}
async function run(model: ModelState, body: (ctx: ScriptContext) => void, all = true): Promise<ModelState> {
  const script = defineScript({ kind: "route", reads: all ? { all: true } : { levels: true, kinds: ["run_segment", "slab", "part_type"] }, parameters: {}, run(ctx) { body(ctx); ctx.report("done", true); } });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "hanger-clearance" });
  return out.kind === "edits" ? apply(model, out.batches.flatMap((b) => b.commands)) : model;
}
const empty = apply({ modelId: "hanger-clearance", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }, { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 },
]);
const deck = (ctx: ScriptContext) => building.floor(ctx, { level: "L2", points: [at(0, -76), at(6000, -76), at(6000, 3676), at(0, 3676)], thickness: mm(19), id: "deck" });
const walls = (ctx: ScriptContext, height: number) => [0, 3600].map((y) => building.wall(ctx, { level: "L1", from: at(0, y), to: at(6000, y), thickness: inch(6), height: mm(height) }));
const steel = (ctx: ScriptContext) => { const supports = walls(ctx, DECK - 254); deck(ctx); structural.steelFloor(ctx, { floor: "deck", layout: { joist: "1000S162-54", rim: "1000T200-54", spacingMm: 600, directionDeg: 90, supports } }); };
const wood = (ctx: ScriptContext) => { const supports = walls(ctx, DECK - 235); deck(ctx); structural.frameFloor(ctx, { floor: "deck", joistSize: "2x10", spacing: mm(600), direction: 90, supports }); };
const pipe = (ctx: ScriptContext, from = at(500, 1800), to = at(5500, 1800), size = 2) => routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(inch(size), "copper"), system: { id: "cw", kind: "domestic_cold_water", name: "CW" }, height: mm(2700), points: [from, to] }).segment(1);

/** What a hanger's rods go through in the saved model, measured here apart from the kit: everything but the deck and its own run. */
function through(m: ModelState, id: string): string[] {
  const p = m.elements[id];
  if (p?.kind !== "part") throw new Error(`no hanger ${id}`);
  const t = m.elements[p.typeId];
  if (t?.kind !== "part_type") throw new Error("no type");
  const a = (p.rotationDeg * Math.PI) / 180, z = partBaseMm(m, p);
  const rods = supportRods(t.definition, p.values).map((r) => {
    const x = p.position.x + r.x * Math.cos(a), y = p.position.y + r.x * Math.sin(a);
    return { min: { x: x - r.radius, y: y - r.radius, z: z + r.bottom }, max: { x: x + r.radius, y: y + r.radius, z: z + r.top - 2 } };
  });
  return rods.flatMap((rod) => bodiesNear(m, rod, new Set([id, "deck", String(p.supportedRunId)])).bodies.filter((b) => measurePair([boxConvex(rod)], b.pieces, 0).kind === "overlap").map((b) => m.elements[b.id]?.kind ?? ""));
}
const hanger = (m: ModelState, id: string) => { const p = m.elements[id]; if (p?.kind !== "part") throw new Error(`no hanger ${id}`); return p; };
type Placed = ReturnType<typeof routes.placeHanger>;

describe.each([["cold-formed steel", steel], ["wood", wood]] as const)("under a %s floor", (_, floor) => {
  it("goes through a joist without `clear`, as it did, and stands beside it with it", async () => {
    let plain: Placed | undefined, moved: Placed | undefined;
    const m = await run(empty, (ctx) => {
      floor(ctx);
      const segment = pipe(ctx);
      moved = routes.placeHanger(ctx, { segment, at: mm(JOIST - 500), rods: "to_structure", clear: { within: mm(200) }, id: "moved" });
      plain = routes.placeHanger(ctx, { segment, at: mm(JOIST - 500), rods: "to_structure", id: "plain" });
    });
    expect(plain?.clearance).toBeUndefined();
    expect(hanger(m, "plain").position).toMatchObject(at0(JOIST));
    expect(through(m, "plain")).toContain("component");
    expect(moved?.clearance).toMatchObject({ requestedAtMm: 2500, notMeasured: [], met: [expect.stringMatching(/floor framing \(/)] });
    const by = moved?.clearance?.movedMm ?? 0;
    expect(Math.abs(by)).toBeGreaterThan(0);
    expect(Math.abs(by)).toBeLessThanOrEqual(60);
    expect(hanger(m, "moved")).toMatchObject({ position: at0(JOIST + by), supportedRunId: hanger(m, "plain").supportedRunId });
    expect(through(m, "moved").filter((kind) => kind !== "part")).toEqual([]);
    // Both rods still end at the deck.
    expect(moved?.rodLengthMm).toBeCloseTo(plain?.rodLengthMm ?? 0, 3);
  });
  it("keeps the spot asked for when it is clear", async () => {
    let kept: Placed | undefined;
    const m = await run(empty, (ctx) => { floor(ctx); kept = routes.placeHanger(ctx, { segment: pipe(ctx), at: mm(JOIST - 200), rods: "to_structure", clear: { within: ft(1) }, id: "h" }); });
    expect(kept?.clearance).toEqual({ requestedAtMm: 2800, atMm: 2800, movedMm: 0, met: [], notMeasured: [] });
    expect(hanger(m, "h").position).toMatchObject(at0(JOIST + 300));
  });
});
const at0 = (x: number, y = 1800) => ({ x: expect.closeTo(x, 3), y: expect.closeTo(y, 3) });

/** Along the 45° run, where one rod of the strut stands on the joist at x 3000. */
const TRAPEZE = 1500 * Math.SQRT2 + 254;
it("clears both rods of a trapeze, on a run that crosses the joists at an angle", async () => {
  let placed: Placed | undefined;
  const m = await run(empty, (ctx) => {
    steel(ctx);
    placed = routes.placeHanger(ctx, { segment: pipe(ctx, at(1500, 300), at(4500, 3300)), rods: "to_structure", type: "builtin:hanger-trapeze-24@1", at: mm(TRAPEZE), clear: { within: ft(1), gap: mm(10) }, id: "h" });
  });
  expect(hanger(m, "h").rotationDeg).toBeCloseTo(135, 6);
  expect(placed?.clearance?.movedMm).not.toBe(0);
  expect(through(m, "h")).toEqual([]);
});

it("follows a sloped run to its new height", async () => {
  let placed: Placed | undefined;
  const m = await run(empty, (ctx) => {
    wood(ctx);
    const segment = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(inch(2), "pvc"), system: { id: "san", kind: "sanitary", name: "SAN" }, height: mm(2700), slope: { rise: inch(0.25), per: ft(1) }, points: [at(500, 1800), at(5500, 1800)] }).segment(1);
    placed = routes.placeHanger(ctx, { segment, at: mm(2500), rods: "to_structure", clear: { within: mm(200) }, id: "h" });
  });
  const part = hanger(m, "h"), type = m.elements[part.typeId];
  if (type?.kind !== "part_type") throw new Error("no type");
  expect(placed?.clearance?.movedMm).not.toBe(0);
  expect(through(m, "h")).toEqual([]);
  // The rod still starts at the pipe there, and ends at the deck.
  expect(part.offsetMm).toBeLessThan(2700);
  expect(part.offsetMm + (supportRods(type.definition, part.values)[0]?.top ?? 0)).toBeCloseTo(DECK, 0);
});

it("counts a beam the rod ends under as its support, and one it goes through as in the way", async () => {
  const beam = (ctx: ScriptContext) => { deck(ctx); building.beam(ctx, { level: "L2", from: at(JOIST, 0), to: at(JOIST, 3600), width: mm(150), depth: mm(300), baseOffset: mm(-19), id: "beam" }); };
  let under: Placed | undefined, beside: Placed | undefined;
  const m = await run(empty, (ctx) => {
    beam(ctx);
    const segment = pipe(ctx);
    under = routes.placeHanger(ctx, { segment, at: mm(2500), rods: "to_structure", clear: { within: ft(1) }, id: "under" });
    beside = routes.placeHanger(ctx, { segment, at: mm(2500), rods: mm(1100), clear: { within: ft(1) }, id: "beside" });
  });
  expect(under?.clearance).toMatchObject({ movedMm: 0, met: [] });
  expect(under?.rodLengthMm).toBeLessThan(1000);
  expect(Math.abs(beside?.clearance?.movedMm ?? 0)).toBeGreaterThan(75);
  expect(through(m, "beside")).toEqual([]);
});

describe("with no clear spot", () => {
  const why = async (spec: Partial<Parameters<typeof routes.placeHanger>[1]>, segment: (ctx: ScriptContext) => string = pipe, all = true) => {
    let message = "";
    const m = await run(empty, (ctx) => { steel(ctx); pipe(ctx, at(500, 900), at(5500, 900)); });
    const after = await run(m, (ctx) => {
      const id = all ? segment(ctx) : String(ctx.model.ofKind("run_segment")[0]?.id);
      try { routes.placeHanger(ctx, { segment: id, at: mm(2500), rods: "to_structure", ...spec, id: "h" }); } catch (error) { message = error instanceof Error ? error.message : String(error); }
    }, all);
    // The script went on after the refusal, and nothing of the hanger was saved.
    expect(after.elements.h).toBeUndefined();
    expect(Object.values(after.elements).filter((e) => e.kind === "part_type")).toEqual([]);
    return message;
  };
  it("says what is in the way, and places nothing", async () => {
    expect(await why({ clear: { within: mm(0) } })).toMatch(/a rod would go through .*clear\.within lets it move no farther.*Nothing was placed/);
    expect(await why({ clear: { within: mm(10) } })).toMatch(/no point within .* is clear/);
    // A run under a joist's own line: along it, there is only more joist.
    expect(await why({ at: mm(1500), clear: { within: ft(3) } }, (ctx) => pipe(ctx, at(JOIST, 300), at(JOIST, 3300)))).toMatch(/a rod would go through .*no point within/);
  });
  it("refuses a reach out of range, and a script that didn't read everything", async () => {
    expect(await why({ clear: { within: ft(11) } })).toMatch(/from 0 to 10'/);
    expect(await why({ clear: { within: ft(1), gap: mm(-1) } })).toMatch(/clear\.gap/);
    expect(await why({ clear: { within: ft(1) }, rods: mm(600) }, pipe, false)).toMatch(/needs a complete working model/);
  });
});
