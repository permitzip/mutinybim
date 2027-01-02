/**
 * @jest-environment node
 *
 * Asking a clash check for the steel wall rule alone gives the findings that rule has in the
 * whole check, by id, under the same level, type, tolerance and result limits. A filter that
 * can't answer says so.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_PACK_VALUES_FEATURE, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, routes, runScript, sliceModel, structural, units, type ClashReport, type ClashReportSpec, type ScriptContext, type ScriptOutput } from "@permitzip/bim-script";

installFirstPartyAddOns();
const FEATURES: string[] = [ELEMENTS_CREATE_FEATURE, ELEMENTS_CORE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_PACK_VALUES_FEATURE];
const { ft, in: inch } = units;
const RULE = "struct.cfs_wall_clash";
const empty = (): ModelState => ({ modelId: "rule-filter", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const apply = (model: ModelState, cmds: readonly Command[]): ModelState => withUpgradePolicy(() => true, () => cmds.reduce((cur, cmd) => {
  const r = executeCommand(cur, cmd);
  if (!r.ok) throw new Error(`${cmd.type}: ${r.error.message}`);
  return { ...r.model, revision: (cur.revision + 1) as Revision };
}, model));
async function run(model: ModelState, body: (ctx: ScriptContext) => void): Promise<{ output: ScriptOutput; model: ModelState }> {
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run: (ctx) => { body(ctx); ctx.report("ran", true); } });
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:rule-filter" }));
  return { output, model: output.kind === "edits" ? apply(model, output.batches) : model };
}
async function ask<T>(model: ModelState, read: (ctx: ScriptContext) => T): Promise<T> {
  let out: { readonly value: T } | undefined;
  await run(model, (ctx) => { out = { value: read(ctx) }; });
  if (!out) throw new Error("the script did not run");
  return out.value;
}

/** Two floors, each with a steel wall. A duct and a pipe cross the lower wall's studs, a pipe the upper one's. */
async function building2(): Promise<{ readonly model: ModelState; readonly lower: string; readonly upper: string }> {
  let ids = { lower: "", upper: "" };
  const { model } = await run(empty(), (ctx) => {
    const floor = (name: string, z: number): string => {
      const level = building.level(ctx, { name, elevation: ft(z) });
      const wallId = building.wall(ctx, { level, from: { x: ft(0), y: ft(0) }, to: { x: ft(16), y: ft(0) }, thickness: inch(6.125), height: ft(9) });
      structural.steelWall(ctx, { wallId, layout: { stud: "600S162-54", track: "600T125-54", spacingMm: 406.4, bearing: "non_bearing", header: "800S162-54", jacks: 1, kings: 1 } });
      return level;
    };
    ids = { lower: floor("Level 1", 0), upper: floor("Level 2", 12) };
    const cw = { id: "cw", kind: "domestic_cold_water", name: "Cold water" } as const;
    routes.along(ctx, { id: "duct", level: ids.lower, domain: "duct", system: { id: "sa", kind: "supply_air", name: "Supply" }, size: routes.round(inch(5)), points: [{ x: ft(1), y: ft(0) }, { x: ft(7), y: ft(0) }], height: ft(7) });
    routes.along(ctx, { id: "low", level: ids.lower, domain: "pipe", system: cw, size: routes.pipe(inch(0.5), "copper"), points: [{ x: ft(8), y: ft(0) }, { x: ft(14), y: ft(0) }], height: ft(3) });
    routes.along(ctx, { id: "high", level: ids.upper, domain: "pipe", system: cw, size: routes.pipe(inch(0.5), "copper"), points: [{ x: ft(8), y: ft(0) }, { x: ft(14), y: ft(0) }], height: ft(3) });
  });
  return { model, ...ids };
}
let made: ReturnType<typeof building2> | undefined;
const base = () => (made ??= building2());
const report = async (options: ClashReportSpec): Promise<ClashReport> => { const { model } = await base(); return ask(model, (ctx) => checks.clashReport(ctx, { maxFindings: 100, detail: "compact", ...options })); };
const ids = (r: ClashReport, rule = RULE) => (r.findings ?? []).filter((f) => f.rule === rule).map((f) => f.elementIds.join(" + ")).sort();

describe("asking for the steel wall clash rule alone", () => {
  const scopes: readonly (readonly [string, ClashReportSpec, number])[] = [
    ["the whole model", {}, 3],
    ["one level", { scope: "level", level: "Level 1" }, 2],
    ["the other level", { scope: "level", level: "Level 2" }, 1],
    ["hard clashes", { types: ["hard"] }, 3],
    ["hard clashes on one level", { types: ["hard"], scope: "level", level: "Level 1" }, 2],
    ["the structure type on one level", { types: ["structure"], level: "Level 1" }, 2],
    ["one named run", { ids: ["low-s1"], involving: true }, 1],
    ["a wider tolerance", { tolerance: inch(4) }, 1],
    ["errors only", { minSeverity: "error" }, 3],
  ];
  it.each(scopes)("%s: the same findings as the full check", async (_name, options, count) => {
    const full = await report(options);
    const filtered = await report({ ...options, onlyRules: [RULE] });
    expect(ids(full)).toHaveLength(count);
    expect(ids(filtered)).toEqual(ids(full));
    expect([...new Set((filtered.findings ?? []).map((f) => f.rule))]).toEqual([RULE]);
    expect(filtered.total).toBe(count);
  });

  it("a level answers to its name and its id, and a finding gives the name", async () => {
    const { lower } = await base();
    const byName = await report({ level: "Level 1", onlyRules: [RULE] });
    expect(ids(await report({ level: lower, onlyRules: [RULE] }))).toEqual(ids(byName));
    expect((byName.findings ?? []).map((f) => ("level" in f ? f.level : f.at.level))).toEqual(["Level 1", "Level 1"]);
  });

  it("a cap keeps the full count", async () => {
    const capped = await report({ onlyRules: [RULE], maxFindings: 1 });
    expect([capped.total, capped.findings?.length]).toEqual([3, 1]);
  });

  it("the findings of other rules on a level stay as they were", async () => {
    const full = await report({ level: "Level 1" });
    const others = [...new Set((full.findings ?? []).map((f) => f.rule))].filter((r) => r !== RULE);
    expect(others.length).toBeGreaterThan(0);
    for (const rule of others) expect(ids(await report({ level: "Level 1", onlyRules: [rule] }), rule)).toEqual(ids(full, rule));
  });

  it("refuses an unknown rule, a rule named and skipped, and a rule the project turned off", async () => {
    const { model } = await base();
    await expect(report({ onlyRules: ["struct.cfs_wall_clashes"] })).rejects.toThrow(/No check rule is named .*struct\.cfs_wall_clash/);
    await expect(report({ onlyRules: [RULE], skipRules: [RULE] })).rejects.toThrow(/both onlyRules and skipRules/);
    const { model: off } = await run(model, (ctx) => { checks.configureRules(ctx, { rules: { [RULE]: { enabled: false } } }); });
    await expect(ask(off, (ctx) => checks.clashReport(ctx, { onlyRules: [RULE] }))).rejects.toThrow(/disabled in the saved rule settings/);
  });

  it("types that leave the rule out say so with the 0", async () => {
    const none = await report({ types: ["clearance"], onlyRules: [RULE] });
    expect(none.total).toBe(0);
    expect(JSON.stringify(none)).toMatch(/leave it out/);
  });
});
