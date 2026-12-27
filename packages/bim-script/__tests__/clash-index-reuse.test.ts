/**
 * @jest-environment node
 *
 * The check after a save reads the clashes of the model before it and after it. The second index takes over the body
 * of each part the save left alone, which is most of what an index costs. It must answer exactly as an index built from
 * nothing: the same bodies, and the same findings in the same order, whatever the edit was.
 */
import type { TriangleMesh } from "@permitzip/bim-geometry";
import { addImportedBodyFallback, exampleFoldingLeaves, isPartModel3, type PartTypeDefinition, CLASS_POINT, CLASS_SOLIDS_POINT, DEFAULT_SETTINGS, executeCommand, importedBodiesChanged, withUpgradePolicy, type BimElement, type Command, type LinkedSurfaceSource, type ModelState } from "@permitzip/bim-kernel";
import { modelInForce, contribute, definePack, PACK_CONTRACT_VERSION, PackSet, setModelStateBinder, withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { finish, LintEngine } from "@permitzip/bim-lint";
import { landedDiff, verifyLanded, verifyLandedInTurns, type VerifyLandedInput } from "../src";
import { clashSteps, type ClashIndexReuse } from "../src/kit-checks";

/** Enough for the index to pause at least once. */
const PARTS = 40;

/** An add-on whose bracing stands wherever the wall it names stands: its body reads a record its own does not hold. */
const bracing = (reachMm: number) => PackSet.create([definePack({ id: "zzbr", name: "ZZ bracing", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
  contribute(CLASS_POINT, [{ id: "zzbr.brace", label: "Brace (test)", parent: "arch.component", discipline: "structure" }]),
  contribute(CLASS_SOLIDS_POINT, [{
    classId: "zzbr.brace", label: "Brace",
    solids: (_el, ctx) => {
      const wall = ctx.elements["w1"];
      if (wall?.kind !== "wall") return null;
      const { x, y } = wall.start;
      return [{ shape: { form: "prism", role: "structure", category: "structure", outline: [{ x, y }, { x: x + reachMm, y }, { x: x + reachMm, y: y + 200 }, { x, y: y + 200 }], holes: [], baseMm: 0, topMm: 2000 } } as never];
    },
  }]),
])]);
const SHORT = bracing(600);
const LONG = bracing(1500);

const place = (id: string, x: number, y = 0, levelId = "l1") => ({ type: "place_part", partId: id, typeId: "cabinet", levelId, position: { x, y }, mark: id });
const cabinet = {
  familyName: "Cabinet", typeName: "Standard", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], tagFields: ["mark"], connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 600, 600] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
  source: { kind: "builtin", libraryVersion: "test" },
};

function apply(model: ModelState, ...commands: unknown[]): ModelState {
  return commands.reduce<ModelState>((at, command) => {
    const made = withUpgradePolicy(() => true, () => withModelStatePacks(at, () => executeCommand(at, command as Command)));
    if (!made.ok) throw new Error(made.error.message);
    return made.model;
  }, model);
}

/** A model as another session reads it: equal records, none of them the same object. */
const reread = (model: ModelState): ModelState => JSON.parse(JSON.stringify(model)) as ModelState;
type Records = Record<string, BimElement>;
function changed(model: ModelState, change: (records: Record<string, Record<string, unknown>>) => void): ModelState {
  const next = reread(model);
  change(next.elements as never);
  return next;
}

let base: ModelState;
let undoBinder: () => void;
beforeAll(() => {
  // The brace on a wall reaches farther once the model's own record says so, as an add-on switched on or off would do.
  undoBinder = setModelStateBinder((model) => ("long" in model.elements ? LONG : SHORT));
  const empty: ModelState = { modelId: "reuse", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  base = apply(empty,
    { type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 },
    { type: "create_level", levelId: "l2", name: "Level 2", elevationMm: 4000 },
    { type: "create_element", kind: "wall", elementId: "w1", levelId: "l1", placement: { kind: "line", start: { x: 0, y: 5000 }, end: { x: 4000, y: 5000 } }, size: { heightMm: 3000, thicknessMm: 150 } },
    { ...place("p-0", 0), partType: cabinet },
    ...Array.from({ length: PARTS - 1 }, (_, i) => place(`p-${i + 1}`, (i + 1) * 550, 0, i % 4 === 3 ? "l2" : "l1")),
    place("p-by-wall", 1100, 5600),
  );
  const brace = { id: "brace", kind: "component", classId: "zzbr.brace", version: 1, authoredRev: {}, category: "generic", levelId: "l1", position: { x: 300, y: 5100 }, size: { x: 600, y: 200, z: 2000 }, partition: { level: "Level 1", zone: "*", discipline: "structure" } };
  base = { ...base, elements: { ...base.elements, brace: brace as never } };
});
afterAll(() => undoBinder());
afterEach(() => jest.restoreAllMocks());

/** Watches how many parts are read from their type to index `model`: each reads the type's geometry. */
function watchParts(model: ModelState): { readonly model: ModelState; readonly read: () => number } {
  const type = model.elements["cabinet"];
  if (type?.kind !== "part_type") throw new Error("the model has no cabinet type");
  let reads = 0;
  const { geometry } = type.definition;
  const definition = Object.defineProperty({ ...type.definition }, "geometry", { enumerable: true, get: () => (reads++, geometry) });
  return { model: { ...model, elements: { ...model.elements, cabinet: { ...type, definition } } }, read: () => reads };
}

const OPTIONS = { ruleset: "coordination", types: ["hard", "self", "clearance", "dedicated_space", "ceiling"] } as const;
const LINKED: LinkedSurfaceSource[] = [{
  modelId: "ref", label: "Shell", discipline: "architecture",
  elements: Array.from({ length: 6 }, (_, i) => ({ globalId: `g${i}`, name: `W${i}`, ifcClass: "IFCWALL", kind: "wall", box: [i * 2000, -100, 0, i * 2000 + 150, 100, 3000] })),
} as unknown as LinkedSurfaceSource];

function check(model: ModelState, scope: "touched" | "all", ids: readonly string[], linked: LinkedSurfaceSource[] | undefined, reuse: ClashIndexReuse) {
  const findings = withModelStatePacks(model, () => finish(clashSteps(model, { ...OPTIONS, scope }, ids.filter((id) => id in model.elements), undefined, linked, reuse)));
  const engine = reuse.last;
  const bodies = Object.keys(model.elements).flatMap((id) => {
    const body = engine?.localBody(id);
    return body ? [{ id, kind: body.kind, layer: body.layer, box: body.box }] : [];
  });
  return { findings, bodies };
}

const first = (model: ModelState): ModelState => {
  const added = apply(model, place("a-first", 300, 300));
  const { "a-first": made, ...rest } = added.elements as Records;
  return { ...added, elements: { "a-first": made, ...rest } as never };
};
const moveAll = (model: ModelState) => changed(model, (records) => {
  for (const [id, record] of Object.entries(records)) if (record.kind === "part") record.position = { x: Number(id.replace(/\D/g, "") || 9) * 560, y: 40 };
});

/** The edit, and how many parts it leaves alone. */
const EDITS: [name: string, edit: (model: ModelState) => ModelState, kept: number][] = [
  ["a part moved", (m) => apply(m, { type: "move_elements", ids: ["p-3"], delta: { x: 200, y: 0 } }), PARTS],
  ["a part added", (m) => apply(m, place("z-last", 300, 300)), PARTS + 1],
  ["a part added ahead of the others", first, PARTS + 1],
  ["a part deleted", (m) => changed(m, (r) => { delete r["p-3"]; }), PARTS],
  ["a part marked deleted", (m) => changed(m, (r) => { if (r["p-3"]) r["p-3"].deleted = true; }), PARTS],
  ["a type edit that reaches every part", (m) => changed(m, (r) => { (r.cabinet as { definition: { geometry: unknown } }).definition.geometry = [{ kind: "box", center: [0, 0, 300], size: [900, 600, 600] }]; }), 0],
  ["a level raised", (m) => changed(m, (r) => { if (r.l2) r.l2.elevationMm = 200; }), PARTS + 1 - 9],
  ["a part on another level", (m) => changed(m, (r) => { if (r["p-3"]) r["p-3"].levelId = "l2"; }), PARTS],
  ["a view cropped", (m) => apply(m, { type: "create_view", viewId: "v1", name: "Plan", viewType: "floor_plan", crop: { min: { x: 0, y: 0 }, max: { x: 9000, y: 9000 } }, props: { level: "Level 1", scale: 96 } }), PARTS + 1],
  ["a part demolished in a phase", (m) => changed(m, (r) => { if (r["p-3"]) r["p-3"].phaseDemolished = "phase-new"; }), PARTS],
  ["a part given a structural class", (m) => changed(m, (r) => { if (r["p-3"]) r["p-3"].classId = "structure"; }), PARTS],
  ["the wall an add-on's body stands on moved", (m) => changed(m, (r) => { if (r.w1) { r.w1.start = { x: 900, y: 5400 }; r.w1.end = { x: 4900, y: 5400 }; } }), PARTS + 1],
  ["an add-on switched", (m) => changed(m, (r) => { r.long = { ...r.l2, id: "long", name: "Level 3", elevationMm: 8000 }; }), 0],
  ["every part moved, as a merge might", moveAll, 0],
];

describe.each(["touched", "all"] as const)("an index that takes over the parts an edit left alone, scope %s", (scope) => {
  it.each(EDITS)("answers as one built from nothing after %s", (_name, edit, kept) => {
    for (const [from, to] of [[base, edit(base)], [edit(base), base]] as const) {
      for (const linked of [undefined, LINKED]) {
        const [before, after] = [reread(from), reread(to)];
        const diff = landedDiff(before, after);
        const ids = [...diff.created, ...diff.changed, ...diff.deleted, ...diff.stillDeleted];
        const reuse: ClashIndexReuse = { changedIds: new Set(ids) };
        check(before, "all", ids, linked, reuse);
        const again = check(after, scope, ids, linked, reuse);
        // Nothing is left of the save on this side: no check ran, so there is no index to compare.
        if (scope === "touched" && ids.every((id) => !(id in after.elements))) continue;
        const fresh = check(reread(to), scope, ids, linked, { changedIds: new Set() });
        expect(again).toEqual(fresh);
        expect(again.bodies.length).toBeGreaterThanOrEqual(PARTS);
      }
    }
    // The comparison would pass without taking anything over, so count that too.
    const after = reread(edit(base));
    const count = (reuse?: ClashIndexReuse) => {
      const { model, read } = watchParts(after);
      withModelStatePacks(model, () => finish(new LintEngine().buildSteps(model, [], reuse?.last && { engine: reuse.last, changedIds: reuse.changedIds })));
      return read();
    };
    const diff = landedDiff(base, after);
    const reuse: ClashIndexReuse = { changedIds: new Set([...diff.created, ...diff.changed, ...diff.deleted, ...diff.stillDeleted]) };
    check(base, "all", [], undefined, reuse);
    const all = count();
    const parts = Object.values(after.elements).filter((el) => el.kind === "part").length;
    expect(count(reuse)).toBe(all - (all / parts) * kept);
  });
});

it("reads every part again when a shape file loads between the two sides", () => {
  const reuse: ClashIndexReuse = { changedIds: new Set() };
  check(base, "all", [], undefined, reuse);
  const reads = () => {
    const { model, read } = watchParts(base);
    withModelStatePacks(model, () => finish(new LintEngine().buildSteps(model, [], reuse.last && { engine: reuse.last, changedIds: reuse.changedIds })));
    return read();
  };
  const taken = reads();
  importedBodiesChanged();
  expect(reads()).toBeGreaterThan(taken + PARTS);
});

describe("the check after a save", () => {
  function saved(): VerifyLandedInput {
    const after = reread(apply(base, { type: "move_elements", ids: ["p-by-wall"], delta: { x: 0, y: -500 } }));
    return { before: base, after, preview: { base, after, changedIds: ["p-by-wall"] } };
  }

  it("takes over the parts the save left alone, and finds what it introduced", () => {
    const input = saved();
    const { model, read } = watchParts(input.after);
    const after = { ...input, after: model, diff: landedDiff(input.before, input.after) };
    const build = jest.spyOn(LintEngine.prototype, "buildSteps");
    const verified = verifyLanded(after);
    expect(verified.verdict).toBe("verified with new findings");
    expect(verified.findings.note).toBeUndefined();
    expect(build).toHaveBeenCalledTimes(2);
    expect(build.mock.calls[1]?.[2]?.changedIds).toEqual(new Set(["p-by-wall"]));
    expect(read()).toBeGreaterThan(0);
  });

  it("still says so when only the side after the save runs out of time", async () => {
    const real = LintEngine.prototype.buildSteps;
    const now = performance.now.bind(performance);
    let late = 0;
    let builds = 0;
    // From the second index on, a second passes each time anyone looks at the clock.
    jest.spyOn(performance, "now").mockImplementation(() => now() + (builds < 2 ? 0 : (late += 1000)));
    jest.spyOn(LintEngine.prototype, "buildSteps").mockImplementation(function* (this: LintEngine, ...args) {
      builds += 1;
      yield* real.apply(this, args);
    });
    const verified = await verifyLandedInTurns(saved());
    expect(builds).toBe(2);
    expect(verified.findings).toMatchObject({ introduced: [], resolved: 0 });
    expect(verified.findings.note).toContain("The clash check did not finish");
    expect(verified.summary).toContain("saved, not checked for clashes");
  });
});

it("updates a clash box when a vendor body becomes available in this model without a global file event", () => {
  const folding = exampleFoldingLeaves();
  const { model } = folding;
  if (!model || !isPartModel3(model)) throw new Error("folding leaves have bodies");
  const ref = { fileId: "file-1", format: "gltf" as const, contentHash: "sha256:fan", mmPerUnit: 1 };
  const def: PartTypeDefinition = { ...folding, model: { ...model, features: [...model.features, { kind: "imported", id: "fan", name: "Fan", operation: "join", body: ref, at: { x: 9000, y: 0, z: 0 } }], bodies: model.bodies.map((b) => (b.id === "second" ? { ...b, features: [...b.features, "fan"] } : b)) } };
  const fan: TriangleMesh = { positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), triangleCount: 4, bounds: { min: [0, 0, 0], max: [10, 10, 10] } };
  // The file arrives without a word, as a previewed vendor body does, and only one of the two models holds it.
  let loadedFor: string | null = null;
  const release = addImportedBodyFallback({ body: () => (loadedFor !== null && modelInForce() === loadedFor ? fan : null) });
  try {
    const demo = changed(base, (records) => {
      if (records.cabinet) records.cabinet.definition = def;
    });
    const read = (previous?: LintEngine) => withModelStatePacks(demo, () => {
      const engine = new LintEngine();
      finish(engine.buildSteps(demo, [], previous && { engine: previous, changedIds: new Set<string>() }));
      return engine;
    });
    const before = read();
    expect(before.localBody("p-0")?.box.max.x).toBe(2400);
    loadedFor = demo.modelId;
    const expected = read().localBody("p-0")?.box;
    expect(expected?.max.x).toBe(9010);
    const after = read(before);
    expect(after.localBody("p-0")?.box).toEqual(expected);
    // A source can also switch while indexing. Never reuse that type's mixed boxes on the next pass.
    const mixed = new LintEngine();
    const steps = mixed.buildSteps(demo);
    // Force a yield between batches even when the entire index fits in a single real-time burst.
    let clock = performance.now();
    const timer = jest.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    try {
      expect(steps.next().done).toBe(false);
    } finally {
      timer.mockRestore();
    }
    loadedFor = null;
    finish(steps);
    // The first batch saw the vendor part and the last one saw the original body.
    expect(mixed.localBody("p-0")?.box).toEqual(expected);
    expect(mixed.localBody("p-by-wall")?.box).toEqual(before.localBody("p-by-wall")?.box);
    expect(read(mixed).localBody("p-0")?.box).toEqual(before.localBody("p-0")?.box);
    expect(read(after).localBody("p-0")?.box).toEqual(before.localBody("p-0")?.box);
  } finally {
    release();
  }
});
