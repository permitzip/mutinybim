// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `games.fromFindings`: a walk game from what the checks find, brought up to
 * date when it is run again, and `games.finds` to ask about what was called.
 */
import { asElementId, asRevision, DEFAULT_SETTINGS, elementsOfKind, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { PackSet } from "@permitzip/bim-kernel/packs";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";
import { serverProtocol } from "@permitzip/bim-sync";
import mistakes from "../examples/find-the-mistakes";
import ask from "../examples/find-the-mistakes-questions";
import { checks, defineScript, games, runScript, sliceModel, units, type FindingGame, type FindingGameSpec, type GameFind, type OwnFindSpec, type ScriptDefinition, type ScriptOutput } from "../src";

const packs = PackSet.create([...installedFirstPartyPacks()]);
const empty: ModelState = { modelId: "finds", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

const run = (script: ScriptDefinition, model: ModelState, given: Readonly<Record<string, string | number>> = {}) => {
  const values = Object.fromEntries(Object.entries(script.manifest.parameters).flatMap(([key, p]) => ("default" in p && p.default !== undefined ? [[key, p.default]] : [])));
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features), values: { ...values, ...given }, scriptHash: "sha256:finds", packs });
};
const reported = (out: ScriptOutput, label: string): unknown => out.report?.find((r) => r.label === label)?.value;
const edit = (model: ModelState, commands: readonly Command[]): ModelState => withUpgradePolicy(() => true, () => commands.reduce((m, command) => {
  const result = executeCommand(m, command);
  if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
  return result.model;
}, model));
const applied = (model: ModelState, out: ScriptOutput): ModelState => {
  if (out.kind !== "edits") throw new Error(`${out.kind}: ${JSON.stringify(out)}`);
  return edit(model, out.batches.flatMap((b) => b.commands));
};
const findsOf = (out: ScriptOutput) => reported(out, "Finds") as readonly { readonly number: number; readonly rule: string; readonly says: string }[];
const stands = (model: ModelState) => elementsOfKind(model.elements, "part").filter((p) => p.typeId === "games.call-stand");
const everything = defineScript({
  kind: "layout", notes: { publicNote: "Read every finding." }, reads: { all: true }, parameters: {},
  run(ctx) { ctx.report("All", checks.clashes(ctx, { scope: "all", ruleset: "issue" }).map((f) => ({ id: f.id, of: f.elementIds }))); },
});
const allFindings = async (model: ModelState) => reported(await run(everything, model), "All") as readonly { readonly id: string; readonly of: readonly string[] }[];

let first: ScriptOutput;
let built: ModelState;
beforeAll(async () => {
  first = await run(mistakes, empty);
  built = applied(empty, first);
}, 120_000);

it("finds mistakes of different trades, and the game can be won", () => {
  const finds = findsOf(first);
  expect(finds.map((f) => f.rule).sort()).toEqual(["architecture.door_clearance", "clash-hard", "clearance-intrusion", "own", "own"]);
  // No check looks at the roof's edge, so the example's author says it.
  expect(finds.map((f) => f.says)).toContain("This unit is close to the roof's edge. It needs a guard or fall protection within 10 ft of it.");
  expect(reported(first, "Every right call")).toEqual({ ended: "complete", score: 50 });
  expect(stands(built)).toHaveLength(finds.length + (reported(first, "Stands by things no finding names") as unknown[]).length);
});

it("puts its stands where they cause no finding of their own", async () => {
  const ours = new Set<string>(stands(built).map((p) => p.id));
  expect((await allFindings(built)).filter((f) => f.of.some((id) => ours.has(id)))).toEqual([]);
});

it("changes nothing when nothing has changed", async () => {
  const again = await run(mistakes, built);
  expect(findsOf(again)).toEqual(findsOf(first));
  const after = applied(built, again);
  expect(stands(after).map((p) => [p.id, p.mark, p.position, p.rotationDeg])).toEqual(stands(built).map((p) => [p.id, p.mark, p.position, p.rotationDeg]));
});

it("drops what was fixed, takes in what is new, and keeps the other numbers", async () => {
  const fixed = findsOf(first).find((f) => f.rule === "clearance-intrusion");
  if (!fixed) throw new Error("no clearance find");
  // The crate leaves the panel's working space, and a new one goes in front of the drain.
  const changed = edit(built, [
    { type: "move_elements", ids: ["find-cr-1"], delta: { x: -2200, y: -2500 } },
    { type: "place_part", partId: "late", typeId: "example.find-pump", levelId: "find-level", position: { x: 700, y: 6100 }, mark: "P-3" },
  ]);
  const again = await run(mistakes, changed);
  expect(reported(again, "Fixed since last time")).toEqual([fixed.number]);
  const now = findsOf(again);
  expect(now.map((f) => f.number)).not.toContain(fixed.number);
  for (const f of findsOf(first).filter((x) => x !== fixed)) expect(now).toContainEqual(f);
  const fresh = now.filter((f) => !findsOf(first).some((x) => x.number === f.number));
  expect(fresh.map((f) => f.rule)).toEqual(["clash-hard"]);
  const after = applied(changed, again);
  expect(stands(after).map((p) => p.mark)).not.toContain(String(fixed.number));
});

it("empties the game when everything is fixed", async () => {
  const changed = edit(built, [
    { type: "delete_elements", ids: ["find-p-1", "find-rtu-1"], policy: "cascade" },
    { type: "move_elements", ids: ["find-cr-1"], delta: { x: -2200, y: -2500 } },
    { type: "delete_elements", ids: elementsOfKind(built.elements, "run_segment").filter((r) => r.systemId !== "find-sa").map((r) => r.id), policy: "cascade" },
  ]);
  const again = await run(mistakes, changed);
  expect(findsOf(again)).toEqual([]);
  expect(stands(applied(changed, again))).toEqual([]);
});

it("takes mistakes of the author's own, from where they are seen, and asks about them until the thing is gone", async () => {
  const game = (own: readonly OwnFindSpec[], more: Partial<FindingGameSpec> = {}) => defineScript({
    kind: "layout", notes: { publicNote: "Made a game with finds of its author's own." }, reads: { all: true }, parameters: {},
    run(ctx) { ctx.report("Game", games.fromFindings(ctx, { name: "Own", level: "find-level", decoys: 0, own, ...more })); },
  });
  type Reported = Pick<FindingGame, "gone" | "ownLeftOut"> & { readonly finds: readonly GameFind[] };
  const why = "The pump shows through the window.";
  // Seen from the far side of the room, and one about something that isn't there.
  const own = [{ about: "p-2", at: { x: units.mm(2000), y: units.mm(4800) }, why }, { about: "WH-9", why: "It isn't here." }];
  const out = await run(game(own, { finds: 1 }), built);
  const made = reported(out, "Game") as Reported;
  expect(made.finds.map((f) => [f.says, f.elementIds, f.finding])).toEqual([[why, ["find-p-2"], undefined]]);
  expect(made.ownLeftOut).toEqual([{ index: 1, why: "not_there" }]);
  const after = applied(built, out);
  const stand = after.elements[asElementId(made.finds[0]?.stand ?? "")];
  expect(stand?.kind === "part" && Math.hypot(stand.position.x - 2000, stand.position.y - 4800)).toBeLessThan(1);

  const asked = applied(after, await run(ask, after, { game: "Own" }));
  expect(elementsOfKind(asked.elements, "question").map((q) => q.text)).toEqual([expect.stringContaining(why)]);
  const without = edit(after, [{ type: "delete_elements", ids: ["find-p-2"], policy: "cascade" }]);
  expect(reported(await run(ask, without, { game: "Own" }), "Fixed since")).toEqual([made.finds[0]?.number]);
  expect((reported(await run(game(own, { finds: 1 }), without), "Game") as Reported).gone).toEqual([made.finds[0]?.number]);
  await expect(run(game([{ why }]), built)).rejects.toThrow("needs about");
});

it("means the thing on the game's level when another has the same name", async () => {
  const twice = edit(built, [
    { type: "create_level", levelId: "above", name: "Above", elevationMm: 12_000 },
    { type: "place_part", partId: "P-2", typeId: "example.find-pump", levelId: "above", position: { x: 500, y: 500 }, mark: "P-2" },
  ]);
  const game = defineScript({
    kind: "layout", notes: { publicNote: "Made a game about one of two." }, reads: { all: true }, parameters: {},
    run(ctx) { ctx.report("About", games.fromFindings(ctx, { name: "Two", level: "find-level", decoys: 0, own: [{ about: "P-2", why: "This one." }] }).finds.filter((f) => !f.finding).map((f) => f.elementIds)); },
  });
  expect(reported(await run(game, twice), "About")).toEqual([["find-p-2"]]);
});

it("leads with what is easy to see, the worst first", async () => {
  // One place to look at: the duct overhead is an error too, and the door and the panel are at eye height.
  const rules = async (finds: number, model: ModelState) => reported(await run(defineScript({
    kind: "layout", notes: { publicNote: "Made a small game." }, reads: { all: true }, parameters: {},
    run(ctx) { ctx.report("Rules", games.fromFindings(ctx, { name: "Few", level: "find-level", finds, decoys: 0 }).finds.map((f) => f.finding?.rule)); },
  }), model), "Rules") as readonly string[];
  const [rule] = await rules(1, built);
  expect(rule).not.toBe("clash-hard");
  expect(rule).toBeDefined();
  // Three more clashes of one discipline in plain sight don't crowd out the other kinds.
  const more = edit(built, ([[5500, 8300], [7500, 8300], [10000, -3800]] as const).map(([x, y], i): Command => ({ type: "place_part", partId: `more-${i}`, typeId: "example.find-pump", levelId: "find-level", position: { x, y }, mark: `P-${i + 7}` })));
  expect((await rules(3, more)).slice().sort()).toEqual(["architecture.door_clearance", "clash-hard", "clearance-intrusion"]);
});

it("asks one question for each find that was called, once", async () => {
  const [one] = findsOf(first);
  if (!one) throw new Error("nothing found");
  const out = await run(ask, built, { called: `${one.number}, 99` });
  expect([reported(out, "Asked"), reported(out, "Not a find")]).toEqual([[one.number], [99]]);
  const after = applied(built, out);
  const [question] = elementsOfKind(after.elements, "question");
  expect(question?.text).toContain(one.says);
  expect(reported(await run(ask, after, { called: String(one.number) }), "Asked before")).toEqual([one.number]);
});
