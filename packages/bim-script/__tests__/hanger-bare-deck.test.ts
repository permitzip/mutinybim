// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Nothing is hung from bare steel deck: rods go to the joist or beam under it. A concrete slab, or deck with concrete
 * on it, takes the rod as before.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, executeCommand, supportAnchorPoints, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, defineScript, routes, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();
const { mm, in: inch, ft } = units;
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const AREA = [at(0, 0), at(6000, 0), at(6000, 3600), at(0, 3600)];

function apply(model: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () => commands.reduce((m, command) => {
    const r = executeCommand(m, command);
    if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
    return r.model;
  }, model));
}
async function run(model: ModelState, body: (ctx: ScriptContext) => void): Promise<ModelState> {
  const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run(ctx) { body(ctx); ctx.report("done", true); } });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "hanger-bare-deck" });
  return out.kind === "edits" ? apply(model, out.batches.flatMap((b) => b.commands)) : model;
}
const empty = apply({ modelId: "hanger-bare-deck", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }, { type: "create_level", levelId: "L2", name: "Roof", elevationMm: 4000 },
]);
const metalDeck = (ctx: ScriptContext) => building.metalDeck(ctx, { level: "L2", points: AREA, spanDirectionDeg: 0 });
const beam = (ctx: ScriptContext) => building.beam(ctx, { level: "L2", from: at(3000, 0), to: at(3000, 3600), width: mm(150), depth: mm(300), baseOffset: mm(-38), id: "beam" });
const pipe = (ctx: ScriptContext) => routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(inch(2), "copper"), system: { id: "cw", kind: "domestic_cold_water", name: "CW" }, height: mm(2700), points: [at(500, 1800), at(5500, 1800)] }).segment(1);

/** Places one hanger at `atMm` and gives its rod length, or why it was refused. */
async function hang(structure: (ctx: ScriptContext) => void, atMm: number, clear = false): Promise<{ length?: number; moved?: number; why?: string; model: ModelState }> {
  const out: { length?: number; moved?: number; why?: string } = {};
  const model = await run(empty, (ctx) => {
    structure(ctx);
    const segment = pipe(ctx);
    try {
      const placed = routes.placeHanger(ctx, { segment, at: mm(atMm), rods: "to_structure", ...(clear ? { clear: { within: ft(2) } } : {}), id: "h" });
      out.length = placed.rodLengthMm;
      out.moved = placed.clearance?.movedMm;
    } catch (error) { out.why = error instanceof Error ? error.message : String(error); }
  });
  return { ...out, model };
}

it("refuses bare metal deck with no beam over the rod, and places nothing", async () => {
  const r = await hang((ctx) => { metalDeck(ctx); beam(ctx); }, 1000);
  expect(r.why).toMatch(/Only bare deck \(.+\) is over this point.*joist, beam or girder/);
  expect(r.model.elements.h).toBeUndefined();
});

it("hangs from the beam under bare metal deck", async () => {
  const deckOnly = await hang(metalDeck, 2500);
  expect(deckOnly.why).toMatch(/Only bare deck/);
  const underBeam = await hang((ctx) => { metalDeck(ctx); beam(ctx); }, 2500);
  const points = supportAnchorPoints(underBeam.model, { supportIds: ["h"] }).points;
  expect(points.map((p) => p.beamId)).toEqual(["beam"]);
});

it("moves along the run to the beam when asked with `clear`", async () => {
  const r = await hang((ctx) => { metalDeck(ctx); beam(ctx); }, 2100, true);
  expect(r.why).toBeUndefined();
  expect(Math.abs(r.moved ?? 0)).toBeGreaterThanOrEqual(300);
  expect(supportAnchorPoints(r.model, { supportIds: ["h"] }).points.map((p) => p.beamId)).toEqual(["beam"]);
});

it("hangs from a concrete slab, and from deck that has a concrete slab on it", async () => {
  const slab = (ctx: ScriptContext) => building.floor(ctx, { level: "L2", points: AREA, thickness: inch(6), id: "slab" });
  expect((await hang(slab, 1000)).why).toBeUndefined();
  // The same slab with a separate deck element under it as its form.
  const onForm = (ctx: ScriptContext) => { slab(ctx); building.metalDeck(ctx, { level: "L2", points: AREA, spanDirectionDeg: 0, baseOffset: inch(-6) }); };
  expect((await hang(onForm, 1000)).why).toBeUndefined();
});

it("puts a rod that falls on a flange onto the beam's centerline, unless told to leave it", async () => {
  const roof = (ctx: ScriptContext) => { metalDeck(ctx); beam(ctx); };
  // Station 2540 is x 3040: on the 150 mm beam, 40 mm off its centerline.
  const centered = await hang(roof, 2540);
  expect(centered.why).toBeUndefined();
  expect(supportAnchorPoints(centered.model, { supportIds: ["h"] }).points.map((p) => p.at.x)).toEqual([expect.closeTo(3000, 0)]);
  const left = await run(empty, (ctx) => { roof(ctx); routes.placeHanger(ctx, { segment: pipe(ctx), at: mm(2540), rods: "to_structure", offCenter: true, id: "h" }); });
  expect(supportAnchorPoints(left, { supportIds: ["h"] }).points.map((p) => p.at.x)).toEqual([expect.closeTo(3040, 0)]);
  const searched = await hang(roof, 2100, true);
  expect(supportAnchorPoints(searched.model, { supportIds: ["h"] }).points.map((p) => p.at.x)).toEqual([expect.closeTo(3000, 0)]);
});
