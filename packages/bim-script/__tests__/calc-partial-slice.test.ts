/**
 * @jest-environment node
 *
 * A calculation run from a script sees the model the script read. A calc that
 * reads the model must have all of it (or all of the kinds it declares): the
 * script names it in `reads.calc`, and a run without that is refused in words
 * instead of answering from part of the model. The run key tells two runs on
 * different model content apart.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet, bindModelPacks } from "@permitzip/bim-pack";
import { CIVIL_PACK, IMPORT_LANDXML_SURFACES } from "@permitzip/bim-pack-civil";
import type { ScriptReads } from "@permitzip/bim-library";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, checkScriptOutput, defineScript, modelSliceSchema, runScript, sliceModel, units, type ScriptContext, type ScriptDefinition } from "../src";

installFirstPartyAddOns();

const EGRESS = "electrical.photometrics_egress";
const KINDS = ["wall", "opening", "room", "space", "architecture.stair", "component"];
const INPUTS = { gridSpacingFt: 2, workplaneHeightIn: 0, battery90MinDerate: 0.6 };
const empty = (modelId: string): ModelState => ({ modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const execute = (model: ModelState, script: ScriptDefinition) => runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sample" });

const LIGHT_TYPE = {
  familyName: "Sample light",
  typeName: "Twin head",
  category: "lighting_fixture",
  typeParams: [{ name: "photometric_profile", label: "Profile", kind: "text" }],
  typeValues: { photometric_profile: "exit_combo_wall_pack" },
  instanceParams: [{ name: "emergency", label: "Emergency", kind: "boolean" }],
  geometry: [{ kind: "box", center: [0, 0, 100], size: [400, 120, 200] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [400, 120] }],
  connectors: [],
  tagFields: [],
  source: { kind: "builtin", libraryVersion: "sample" },
};

/** Places one light of the sample type on the level named "Ground". */
function placeLight(ctx: ScriptContext, partId: string, emergency: boolean): void {
  const level = ctx.model.levels().find((l) => l.kind === "level" && l.name === "Ground");
  if (!level) throw new Error("No Ground level.");
  // The part type rides with the placement; the kernel checks the edit's shape.
  const edit: unknown = { type: "place_part", partId, typeId: "light-type", partType: LIGHT_TYPE, levelId: level.id, position: { x: 6000, y: 2300 }, offsetMm: 2400, values: { emergency } };
  ctx.editSteps(edit);
}

/** One corridor, one exit door, and (unless `light` is false) one emergency light placed as a part. */
async function corridor(modelId: string, light = true): Promise<ModelState> {
  const seed = defineScript({
    kind: "layout",
    reads: { levels: true, kinds: KINDS },
    parameters: {},
    run(ctx) {
      const mm = units.mm;
      const level = building.level(ctx, { name: "Ground", elevation: mm(0) });
      const outline = [[0, 0], [12000, 0], [12000, 2400], [0, 2400]].map(([x, y]) => ({ x: mm(x ?? 0), y: mm(y ?? 0) }));
      const walls = building.walls(ctx, { level, points: outline, closed: true, thickness: mm(200), height: mm(3000), values: { "architecture.is_external": true } });
      building.door(ctx, { wall: walls.element(1), along: mm(11000), width: mm(915), height: mm(2135), external: true, mark: "D1" });
      building.room(ctx, { level, number: "1", name: "Corridor", outline });
      if (light) placeLight(ctx, "light", true);
    },
  });
  let snapshot: ModelState | undefined;
  const base = empty(modelId);
  const checked = checkScriptOutput(base, await execute(base, seed), { features: SERVER_FEATURES, pictures: false, onAfterEdits: (model) => { snapshot = model; } });
  if (!checked.ok || !snapshot) throw new Error("The corridor fixture didn't build.");
  return snapshot;
}

interface Egress {
  readonly fixtures: number;
  readonly paths: number;
  readonly runKey: string;
}

function egressResult(ctx: ScriptContext): Egress {
  const result = ctx.calc({ calc: EGRESS, inputs: INPUTS });
  if (!result.ok) throw new Error(result.reason);
  const detail = result.run.detail as { emergencyFixtureCount: number; paths: readonly unknown[] };
  return { fixtures: detail.emergencyFixtureCount, paths: detail.paths.length, runKey: result.run.runKey };
}

/** A script that runs the egress calc (after `before`, when given) and reports the fixture count and the run key. */
function egressScript(reads: ScriptReads, before?: (ctx: ScriptContext) => void): ScriptDefinition {
  return defineScript({
    kind: "layout",
    reads,
    parameters: {},
    run(ctx) {
      before?.(ctx);
      ctx.report("result", egressResult(ctx));
    },
  });
}

async function egress(model: ModelState, reads: ScriptReads, before?: (ctx: ScriptContext) => void): Promise<Egress> {
  const out = await execute(model, egressScript(reads, before));
  return out.report?.[0]?.value as Egress;
}

describe("ctx.calc on a slice of the model (#225)", () => {
  let model: ModelState;
  beforeAll(async () => {
    model = await corridor("calc-slice");
  });

  it("refuses a calc that reads the model when the script didn't name it in reads.calc, and says what to add", async () => {
    const run = egress(model, { levels: true, kinds: KINDS });
    await expect(run).rejects.toThrow(/electrical\.photometrics_egress/);
    await expect(run).rejects.toThrow(/reads the model/);
    await expect(run).rejects.toThrow(/Add "electrical\.photometrics_egress" to reads\.calc/);
    await expect(run).rejects.toMatchObject({ name: "ScriptReadError" });
  });

  it("takes a slice that already includes the full model", async () => {
    const reads: ScriptReads = { levels: true, kinds: [...KINDS, "part", "part_type"] };
    expect(sliceModel(model, reads).complete).toBe(true);
    const result = await egress(model, reads);
    expect(result.fixtures).toBe(1);
  });

  it("naming the calc in reads.calc brings the elements it needs: the emergency light is counted", async () => {
    const result = await egress(model, { levels: true, kinds: KINDS, calc: [EGRESS] });
    expect(result.fixtures).toBe(1);
    expect(result.paths).toBe(2);
  });

  it("a slice made for a calc that declares no kinds holds the whole model, and says which calcs it covers", () => {
    const slice = sliceModel(model, { calc: [EGRESS] }, [], SERVER_FEATURES);
    expect(Object.keys(slice.elements).sort()).toEqual(Object.keys(model.elements).sort());
    expect(slice.connections).toHaveLength(model.connections.length);
    expect(slice.calcs).toEqual([EGRESS]);
    expect(modelSliceSchema.safeParse(JSON.parse(JSON.stringify(slice))).success).toBe(true);
  });

  it("a slice whose reads name no model-reading calc is as before: no calcs listed, nothing added", () => {
    const narrow = sliceModel(model, { levels: true, kinds: KINDS }, [], SERVER_FEATURES);
    expect(narrow.calcs).toBeUndefined();
    expect(Object.values(narrow.elements).some((e) => e.kind === "part")).toBe(false);
    // A calc that reads no model, and an id no calc has, add nothing either.
    const other = sliceModel(model, { levels: true, kinds: KINDS, calc: ["plumbing.size_drain", "no.such_calc"] }, [], SERVER_FEATURES);
    expect(other.calcs).toBeUndefined();
    expect(Object.keys(other.elements).sort()).toEqual(Object.keys(narrow.elements).sort());
  });

  it("a slice that says nothing about calcs (an older host's) is refused the same way", async () => {
    const script = egressScript({ levels: true, kinds: KINDS, calc: [EGRESS] });
    const older = { ...sliceModel(model, { levels: true, kinds: KINDS }, [], SERVER_FEATURES), reads: script.manifest.reads };
    await expect(runScript(script, { slice: older, values: {}, scriptHash: "sample" })).rejects.toThrow(/reads the model/);
  });

  it("a calc that reads no model runs without being named, and an unknown calc still answers with the reason", async () => {
    const script = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        const drain = ctx.calc({ calc: "plumbing.size_drain", inputs: { role: "building_drain", dfu: 88, slope_in_per_ft: 0.125, serves_water_closet: true }, plumbingEdition: "2021" });
        const none = ctx.calc({ calc: "no.such_calc", inputs: {} });
        ctx.report("result", { drain: drain.ok, none: none.ok ? "" : none.reason });
      },
    });
    const value = (await execute(model, script)).report?.[0]?.value as { drain: boolean; none: string };
    expect(value.drain).toBe(true);
    expect(value.none).toMatch(/No calc "no\.such_calc"/);
  });

  describe("the run key", () => {
    const reads: ScriptReads = { levels: true, calc: [EGRESS] };

    it("is the same for the same model content, whatever else the script reads", async () => {
      const a = await egress(model, reads);
      const b = await egress(model, reads);
      const c = await egress(model, { ...reads, kinds: ["wall", "room"], footprint: true });
      expect(a.runKey).toMatch(/^[0-9a-f]{16}$/);
      expect(b.runKey).toBe(a.runKey);
      expect(c.runKey).toBe(a.runKey);
    });

    it("differs when the model content the calc read differs at the same revision", async () => {
      const bare = await corridor("calc-slice", false);
      // One edit each from the same slice, so both working copies are at the same revision: an emergency light, or the same light not on emergency power.
      const lit = await egress(bare, reads, (ctx) => placeLight(ctx, "light", true));
      const unlit = await egress(bare, reads, (ctx) => placeLight(ctx, "light", false));
      expect(lit.fixtures).toBe(1);
      expect(unlit.fixtures).toBe(0);
      expect(lit.runKey).not.toBe(unlit.runKey);
    });

    it("differs from the key before the script's own edit", async () => {
      const before = await egress(model, reads);
      const after = await egress(model, reads, (ctx) => placeLight(ctx, "light-2", true));
      expect(after.fixtures).toBe(2);
      expect(after.runKey).not.toBe(before.runKey);
    });

    it("reuses keys until a successful edit and matches a first call on the updated state", async () => {
      const script = defineScript({
        kind: "layout",
        reads,
        parameters: {},
        run(ctx) {
          ctx.report("before", egressResult(ctx));
          ctx.report("before again", egressResult(ctx));
          placeLight(ctx, "light-2", true);
          ctx.report("after", egressResult(ctx));
          ctx.report("after again", egressResult(ctx));
        },
      });
      const output = await execute(model, script);
      const firstCallAfterEdit = await egress(model, reads, (ctx) => placeLight(ctx, "light-2", true));
      const [before, beforeAgain, after, afterAgain] = output.report?.map(({ value }) => value as Egress) ?? [];
      expect(before).toMatchObject({ fixtures: 1 });
      expect(beforeAgain).toEqual(before);
      expect(after).toEqual(firstCallAfterEdit);
      expect(after).toMatchObject({ fixtures: 2 });
      expect(after?.runKey).not.toBe(before?.runKey);
      expect(afterAgain).toEqual(after);
    });
  });
});

describe("a calc that declares the kinds it reads (civil.surface_cut_fill)", () => {
  const LANDXML = `<?xml version="1.0"?>
<LandXML version="1.2">
  <Units><Imperial linearUnit="foot"/></Units>
  <Surfaces>
    <Surface name="Existing"><Definition surfType="TIN">
      <Pnts><P id="1">0 0 100</P><P id="2">0 80 100</P><P id="3">50 80 100</P><P id="4">50 0 100</P></Pnts>
      <Faces><F>1 2 3</F><F>1 3 4</F></Faces>
    </Definition></Surface>
    <Surface name="Proposed"><Definition surfType="TIN">
      <Pnts><P id="1">0 0 101.25</P><P id="2">0 80 101.25</P><P id="3">50 80 101.25</P><P id="4">50 0 101.25</P></Pnts>
      <Faces><F>1 2 3</F><F>1 3 4</F></Faces>
    </Definition></Surface>
  </Surfaces>
</LandXML>`;
  const CUT_FILL = "civil.surface_cut_fill";
  const modelId = "calc-slice-civil";
  const packs = PackSet.create([CIVIL_PACK]);
  let site: ModelState;

  const cutFill = (reads: ScriptReads) =>
    defineScript({
      kind: "layout",
      reads,
      parameters: {},
      run(ctx) {
        const result = ctx.calc({ calc: CUT_FILL, inputs: { existingId: "gs-existing", proposedId: "gs-proposed" } });
        ctx.report("result", result.ok ? { fill: result.run.values.find((v) => v.key === "fill_yd3")?.value, issues: result.run.issues.filter((i) => i.severity === "error").length, runKey: result.run.runKey } : { reason: result.reason });
      },
    });
  const run = (script: ScriptDefinition) => runScript(script, { slice: sliceModel(site, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sample", packs });

  beforeAll(async () => {
    bindModelPacks(modelId, packs);
    const seed = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        const level = building.level(ctx, { name: "Site", elevation: units.ft(0) });
        building.walls(ctx, { level, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }], thickness: units.in(8), height: units.ft(10) });
        ctx.edit({ type: IMPORT_LANDXML_SURFACES, landXml: LANDXML, levelId: level });
      },
    });
    const base = empty(modelId);
    let snapshot: ModelState | undefined;
    const out = await runScript(seed, { slice: sliceModel(base, seed.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sample", packs });
    const checked = checkScriptOutput(base, out, { features: SERVER_FEATURES, pictures: false, onAfterEdits: (m) => { snapshot = m; } });
    if (!checked.ok || !snapshot) throw new Error("The site fixture didn't build.");
    site = snapshot;
  });

  it("refuses without the calc or its kinds in the reads, naming both ways to fix it", async () => {
    const refused = run(cutFill({ levels: true }));
    await expect(refused).rejects.toThrow(/Add "civil\.surface_cut_fill" to reads\.calc/);
    await expect(refused).rejects.toThrow(/or "civil\.grading_surface" to reads\.kinds/);
  });

  it("naming the calc brings only the kinds it declares", async () => {
    const script = cutFill({ calc: [CUT_FILL] });
    const slice = sliceModel(site, script.manifest.reads, [], SERVER_FEATURES);
    expect(slice.calcs).toEqual([CUT_FILL]);
    expect([...new Set(Object.values(slice.elements).map((e) => String(e.kind)))]).toEqual(["civil.grading_surface"]);
    const value = (await run(script)).report?.[0]?.value as { fill: number; issues: number };
    expect(value.issues).toBe(0);
    expect(value.fill).toBeGreaterThan(0);
  });

  it("reading its declared kinds by hand is enough, and gives the same run key", async () => {
    const named = (await run(cutFill({ calc: [CUT_FILL] }))).report?.[0]?.value as { runKey: string };
    const byKind = (await run(cutFill({ levels: true, kinds: ["wall", "civil.grading_surface"] }))).report?.[0]?.value as { runKey: string; issues: number };
    expect(byKind.issues).toBe(0);
    expect(byKind.runKey).toBe(named.runKey);
  });
});
