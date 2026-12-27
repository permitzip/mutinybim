/** @jest-environment node */
// `games.serviceCall`: a job on equipment already in the model, what one person can carry to it, and a list of what stops them.
import { DEFAULT_SETTINGS, ELEMENT_KIND_POINT, executeCommand, simulateWalkGame, withUpgradePolicy, type BimElement, type ElementKindItem, type ModelState, type WalkGame } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { defineScript, equipment, games, runScript, searchReference, sliceModel, units, type ScriptContext, type ScriptOutput, type ServiceCall, type ServiceCallSpec } from "../src";
import example from "../examples/service-call";

const empty: ModelState = { modelId: "yard", revision: 1 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const slice = (model: ModelState) => sliceModel(model, { all: true }, [], Object.values(PROTOCOL_FEATURES), {}, { moveLinkInventoryComplete: true });
function applied(model: ModelState, out: ScriptOutput): ModelState {
  if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
  return withUpgradePolicy(() => true, () => out.batches.flatMap((b) => b.commands).reduce((m, command) => {
    const result = executeCommand(m, command);
    if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
    return { ...result.model, revision: (m.revision + 1) as ModelState["revision"] };
  }, model));
}
const built = async (gap = 14, model = empty) => {
  const out = await runScript(example, { slice: slice(model), values: { gap }, scriptHash: "sha256:call" });
  return { out, model: applied(model, out), says: Object.fromEntries((out.report ?? []).map((r) => [r.label, r.value])) };
};
const gameOf = (model: ModelState, id: string): WalkGame => {
  const view = model.elements[id];
  if (view?.kind !== "view" || !view.props?.walkGame) throw new Error(`no game on ${id}`);
  return view.props.walkGame;
};
const call = async (model: ModelState, spec: Partial<ServiceCallSpec>, packs?: PackSet) => {
  let answer: ServiceCall | undefined;
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, async run(ctx: ScriptContext) {
    answer = await games.serviceCall(ctx, { name: "Again", from: { x: units.ft(-10), y: units.m(97), level: "Service yard" }, ways: [], ...spec });
  } });
  const out = await runScript(script, { slice: slice(model), values: {}, scriptHash: "sha256:again", ...(packs ? { packs } : {}) });
  return { answer, model: packs ? withPackSet(packs, () => applied(model, out)) : applied(model, out) };
};
const partOf = (model: ModelState, mark: string) => Object.values(model.elements).find((el) => el.kind === "part" && el.mark === mark)?.id ?? "";

it("lists what stops them, by how much and by whom, and says nothing of what has room", async () => {
  const { says, model } = await built();
  expect(says["RTU-1 stopped by"]).toEqual([]);
  expect(says["RTU-1 not checked"]).toEqual([]);
  // The ladder takes both hands, so what else goes up is another trip.
  expect(says["RTU-1 ways"]).toEqual([{ label: "On the roof", possible: true, trips: 2 }, { label: "At the control by the back door", possible: true, trips: 0 }]);
  expect(says["RTU-2 ways"]).toEqual([{ label: "On the roof", possible: false, trips: 2 }]);
  expect(says["RTU-2 stopped by"]).toEqual([{ says: "The access panel needs 30 in. to open. There is 14 in. to the screen.", needsMm: 762, hasMm: 356, elementIds: [partOf(model, "the screen")], steps: ["Open RTU-2"] }]);
  expect(gameOf(model, "game-service-rtu-2").stops).toMatchObject([{ id: "stop-1", interaction: "panel", needsMm: 762, objectives: ["way-1-1"] }]);
});

it("is found by playing it, and nothing after it can be done", async () => {
  const { model } = await built();
  const played = simulateWalkGame(gameOf(model, "game-service-rtu-2"), model.elements);
  expect(played).toMatchObject({ phase: "lost", ways: [{ state: "stopped" }], objectives: [{ state: "stopped" }, { state: "stopped" }], stops: [{ foundAtSeconds: expect.any(Number) }] });
  expect(simulateWalkGame(gameOf(model, "game-service-rtu-1"), model.elements)).toMatchObject({ phase: "complete" });
});

it("counts a trip each time they leave the vehicle with something from it", async () => {
  const { model } = await built();
  const game = gameOf(model, "game-service-rtu-1"), [ladder, bag] = (game.items ?? []).map(({ part }) => part);
  const places = Object.keys(game.bindings.places ?? {});
  expect(places).toContain("vehicle");
  const away = "way-1-1" in (game.bindings.places ?? {}) ? "way-1-1" : places.find((p) => p !== "vehicle") ?? "";
  const far = { ...game, objectives: game.objectives?.slice(0, 1) ?? [], ways: [], timeLimitSeconds: 600, bindings: { ...game.bindings, places: { ...game.bindings.places, far: { level: Object.keys(game.bindings.levels ?? {})[0] ?? "", x: 20_000, y: 90_000 } } } } as WalkGame;
  expect(away).toBeDefined();
  const { counters } = simulateWalkGame(far, model.elements, { maxSeconds: 300, people: { mechanic: [
    { kind: "pick", part: ladder ?? "" }, { kind: "drop", place: "far" }, { kind: "patrol", places: ["vehicle"] }, { kind: "pick", part: bag ?? "" }, { kind: "drop", place: "far" }, { kind: "patrol", places: ["vehicle"] }, { kind: "patrol", places: ["far"] },
  ] } });
  // Going back with nothing new to fetch is a walk, not a trip.
  expect(counters.find(({ id }) => id === "trips")?.value).toBe(2);
});

it("isn't finished on the roof without the tool bag there", async () => {
  const { model } = await built();
  const game = gameOf(model, "game-service-rtu-1"), [roof] = game.ways ?? [];
  const own = (game.objectives ?? []).filter(({ id }) => roof?.objectives.includes(id));
  expect(own.map(({ kind }) => kind)).toEqual(["bring", "use", "use"]);
  expect(own[0]).toMatchObject({ kind: "bring", part: game.items?.find(({ name }) => name === "Tool bag")?.part });
  // Nothing on the roof opens before it is there.
  expect(own[1]?.after).toEqual([own[0]?.id]);
});

it("comes up to date when the screen moves, with nothing left behind", async () => {
  const { model } = await built();
  const moved = applied(model, { ...(await runScript(defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) { ctx.edit({ type: "move_elements", ids: [partOf(model, "RTU-2")], delta: { x: 0, y: 700 } }); } }), { slice: slice(model), values: {}, scriptHash: "sha256:move" })) });
  const spec = { name: "Service RTU-2", ways: [{ label: "On the roof", steps: [{ label: "Open RTU-2", open: partOf(model, "RTU-2") }] }] } satisfies Partial<ServiceCallSpec>;
  const { answer, model: after } = await call(moved, spec);
  expect(answer).toMatchObject({ view: "game-service-rtu-2", stops: [], ways: [{ possible: true }] });
  expect(gameOf(after, "game-service-rtu-2").stops).toEqual([]);
  // It asks for no things now, so the ones it had are gone, and the other game's are not.
  const things = (id: string) => Object.keys(after.elements).filter((key) => key.startsWith(`${id}-thing-`)).length;
  expect([things("game-service-rtu-2"), things("game-service-rtu-1")]).toEqual([0, 3]);
});

const bag = { name: "Bag" }, roof = { label: "Roof", steps: [{ label: "Go", go: { x: units.ft(1), y: units.ft(1) } }] };
const edited = async (model: ModelState, change: (ctx: ScriptContext) => void) => applied(model, await runScript(defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run: change }), { slice: slice(model), values: {}, scriptHash: "sha256:edit" }));
const put = (model: ModelState, id: string, more: { readonly name?: string } = {}) => edited(model, (ctx) => { equipment.place(ctx, { id, type: "games.tool-bag", level: "Service yard", at: { x: units.ft(-30), y: units.m(97) }, mark: more.name ?? "Mine" }); });

it("takes away only what it put there itself", async () => {
  const others = ["job-thing-existing", "job-board-of-fame", "job-thing-7"];
  let model = (await built()).model;
  for (const id of others) model = await put(model, id);
  const first = await call(model, { id: "job", ways: [roof] });
  for (const id of others) expect(first.model.elements[id]).toEqual(model.elements[id]);
  // Its own come and go. One it was told to use isn't its own, whatever it is called.
  const mine = await call(first.model, { id: "job", ways: [roof], things: [bag, { name: "Theirs", part: "job-thing-existing" }] });
  expect(mine.model.elements["job-thing-1"]).toBeDefined();
  const last = await call(mine.model, { id: "job", ways: [roof] });
  expect(last.model.elements["job-thing-1"]).toBeUndefined();
  for (const id of others) expect(last.model.elements[id]).toEqual(model.elements[id]);
});

it("won't put its own where someone else's part has that id", async () => {
  const model = await put((await built()).model, "job-thing-1");
  await expect(call(model, { id: "job", ways: [roof], things: [bag] })).rejects.toThrow(/"job-thing-1" is already in the model, and this game didn't put it there/);
});

it("keeps what someone wrote about one of its things", async () => {
  const about = (el: object) => { const id: unknown = Reflect.get(el, "about"); return typeof id === "string" ? id : ""; };
  const remark: ElementKindItem = { kind: "note.remark", label: "Remark", nature: "record", describes: (el) => [about(el)] };
  const packs = PackSet.create([definePack({ id: "note", name: "Remarks (test)", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [contribute(ELEMENT_KIND_POINT, [remark])])]);
  const decide = (says: string, level: string) => [{ label: "Roof", steps: [{ label: "Decide", at: { x: units.ft(-20), y: units.m(97), level }, decide: [{ says, right: true }, { says: "Leave it" }] }] }];
  const { model } = await call((await built()).model, { id: "job", ways: decide("Fix it", "Service yard"), things: [bag] });
  const board = "job-board-way-1-1", notes = [board, "job-thing-1"].map((id, i): object => ({ id: `note-${i}`, version: 0, authoredRev: {}, kind: "note.remark", about: id }));
  const noted: ModelState = { ...model, elements: { ...model.elements, ...Object.fromEntries(notes.map((note, i) => [`note-${i}`, note as BimElement])) } };
    // Other words on the board, on another floor, and no bag.
    const { model: after } = await call(noted, { id: "job", ways: decide("Replace it", "Service roof") }, packs);
    expect(after.elements["job-thing-1"]).toBeUndefined();
    const kept = after.elements[board], was = noted.elements[board];
    expect(kept?.kind === "part" && was?.kind === "part" && kept.typeId !== was.typeId && kept.levelId !== was.levelId).toBe(true);
    expect([after.elements["note-0"], after.elements["note-1"]]).toEqual(notes);
});

it.each([["the blocked way first", false], ["the clear way first", true]])("knows one way of standing there from another, %s", async (_, turned) => {
  const { model } = await built();
  const ways = [
    { label: "By the screen", steps: [{ label: "Open it by the screen", open: partOf(model, "RTU-1"), stand: { x: units.in(80), y: units.mm(100_000 + 38 * 25.4) } }] },
    { label: "In the open", steps: [{ label: "Open it in the open", open: partOf(model, "RTU-1"), stand: { x: units.in(80), y: units.mm(100_000 + 60 * 25.4) } }] },
  ];
  const { answer, model: after } = await call(model, { ways: turned ? [...ways].reverse() : ways });
  expect(answer?.stops.map(({ says, steps }) => [says, steps])).toEqual([["There is no room to stand there and use it: the screen is in the way.", ["Open it by the screen"]]]);
  expect(Object.fromEntries((answer?.ways ?? []).map(({ label, possible }) => [label, possible]))).toEqual({ "By the screen": false, "In the open": true });
  const played = simulateWalkGame(gameOf(after, answer?.view ?? ""), after.elements);
  expect(played.phase).toBe("complete");
  expect(played.ways?.find(({ label }) => label === "In the open")?.state).toBe("done");
});

it("measures the design, not what a game left standing in it", async () => {
  const { model } = await built();
  const spot = { x: units.in(80), y: units.mm(100_000 + 60 * 25.4) }, there = { ...spot, level: "Service roof" };
  const open = [{ label: "In the open", steps: [{ label: "Open RTU-1", open: partOf(model, "RTU-1"), stand: spot }] }];
  // A ladder of its own and one of another game's lie where someone will stand.
  const things = [{ name: "Ladder", ladder: units.ft(6), at: there }];
  const first = await call(model, { id: "job", ways: [roof], things }), second = await call(first.model, { id: "other", name: "Other", ways: [roof], things });
  const once = await call(second.model, { id: "job", ways: open }), twice = await call(once.model, { id: "job", ways: open });
  expect(once.answer?.stops).toEqual([]);
  expect(twice.answer).toEqual(once.answer);
  expect(gameOf(twice.model, "job")).toEqual(gameOf(once.model, "job"));
  // Someone else's part there is in the way, both times.
  const crate = await edited(second.model, (ctx) => { equipment.place(ctx, { id: "job-thing-crate", type: "games.ladder-1829", mount: "on_side", height: units.mm(225), at: spot, level: "Service roof", mark: "the crate" }); });
  for (const from of [crate, (await call(crate, { id: "job", ways: open })).model]) expect((await call(from, { id: "job", ways: open })).answer?.stops).toMatchObject([{ elementIds: ["job-thing-crate"] }]);
});

it("says what is too heavy, too short, or has nobody's room to stand", async () => {
  const { model } = await built();
  const { answer, model: after } = await call(model, {
    things: [{ name: "Compressor", hands: 2, kg: 45 }, { name: "Step ladder", ladder: units.ft(8) }],
    ways: [{ label: "On the roof", steps: [
      { label: "Bring it up", bring: "Compressor", to: { x: units.in(80), y: units.m(103), level: "Service roof" } },
      { label: "Open RTU-1", open: partOf(model, "RTU-1"), stand: { x: units.in(80), y: units.mm(100_000 + 38 * 25.4) } },
    ] }],
  });
  expect(answer?.stops.map(({ says, steps }) => [says, steps])).toEqual([
    ["There is no room to stand there and use it: the screen is in the way.", ["Open RTU-1"]],
    [expect.stringMatching(/^Step ladder reaches 7'-\d.* up\. It has to reach 14'-11/), []],
    ["Compressor weighs 100 lb. You can carry 50 lb.", ["Bring it up"]],
  ]);
  expect(answer?.ways[0]?.possible).toBe(false);
  // Played by the computer, it ends there instead of waiting for someone stronger.
  expect(simulateWalkGame(gameOf(after, answer?.view ?? ""), after.elements)).toMatchObject({ phase: "lost" });
});

it("keeps apart what couldn't be checked", async () => {
  const unknown = sliceModel(empty, { all: true }, [], Object.values(PROTOCOL_FEATURES), {}, {});
  const out = await runScript(example, { slice: unknown, values: { gap: 14 }, scriptHash: "sha256:unknown" });
  const says = Object.fromEntries((out.report ?? []).map((r) => [r.label, r.value]));
  expect(says["RTU-1 stopped by"]).toEqual([]);
  expect(says["RTU-1 not checked"]).toEqual([expect.stringMatching(/^Not checked: The access panel needs 30 in/), expect.stringMatching(/^Not checked: /)]);
  expect(says["RTU-1 ways"]).toMatchObject([{ possible: null }, { possible: null }]);
  // What is in the way is in the way whatever else is attached.
  expect(says["RTU-2 ways"]).toMatchObject([{ possible: false }]);
});

it("stops a script that asks for something it can't mean", async () => {
  const { model } = await built();
  const one = { label: "Roof", steps: [{ label: "Go", go: { x: units.ft(1), y: units.ft(1) } }] };
  for (const [wrong, message] of [
    [{}, /needs ways/], [{ ways: [{ label: "Roof", steps: [{ label: "Fly" }] }] }, /must say one of open, bring, take, go, decide/],
    [{ ways: [{ label: "Roof", steps: [{ label: "Bring", bring: "Rope", to: { x: units.ft(1), y: units.ft(1) } }] }] }, /no "Rope" among the things/],
    [{ ways: [{ label: "Roof", steps: [{ label: "Pick", at: { x: units.ft(1), y: units.ft(1) }, decide: [{ says: "A" }, { says: "B" }] }] }] }, /one of them right/],
    [{ ways: [one], things: [{ name: "A" }, { name: "A" }] }, /same name/], [{ ways: [one], things: [{ name: "A", ladder: units.ft(20), type: "x" }] }, /not two of them/],
  ] as const) await expect(call(model, wrong as unknown as Partial<ServiceCallSpec>)).rejects.toThrow(message);
});

it("paints each answer on the side of the board people decide from", async () => {
  const { model } = await built();
  const board = Object.values(model.elements).find((el) => el.kind === "part_type" && el.definition.familyName === "Decision board");
  if (board?.kind !== "part_type") throw new Error("no board");
  const painted = (board.definition.materials ?? []).filter((m) => m.textures?.paint);
  expect(painted.length).toBeGreaterThan(1);
  // The buttons stand out toward -y, which is the right side of a thing whose front is +x.
  for (const { textures } of painted) expect(textures?.faces).toEqual(["right"]);
});

it("is found by what someone would ask", () => {
  for (const ask of ["service call", "can this equipment be serviced"]) expect(searchReference(ask).map((e) => e.name)).toContain("games.serviceCall");
});
