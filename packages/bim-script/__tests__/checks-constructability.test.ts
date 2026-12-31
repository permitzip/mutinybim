/**
 * @jest-environment node
 *
 * checks.constructability (#2279): the constructability rule set on the
 * working model, counted by category and level. It reads the whole model or
 * refuses; empty and omitted inputs differ; a question can be raised on a
 * finding in the same script.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { building, checks, defineScript, documents, equipment, parts, routes, runScript, sliceModel, units, type ConstructabilityReview, type ScriptContext } from "../src";

installFirstPartyAddOns();
const { ft } = units;
const inch = units.in;

function model() {
  const m = twoLevels("kit-constructability");
  m.ok({ type: "update_level", levelId: "L2", elevationMm: 10 * 304.8 });
  // Something a levels-only read leaves out, so that read is partial.
  m.ok({ type: "create_element", kind: "slab", levelId: "L1", elementId: "pad", size: { thicknessMm: 150 }, placement: { kind: "area", outline: [{ x: -90000, y: -90000 }, { x: -88000, y: -90000 }, { x: -88000, y: -88000 }, { x: -90000, y: -88000 }] } });
  return m;
}

async function run(body: (ctx: ScriptContext) => void, reads: Record<string, unknown> = { all: true }) {
  const script = defineScript({ kind: "layout", reads: reads as never, parameters: {}, run: body });
  const slice = sliceModel(model().head, script.manifest.reads, [], SERVER_FEATURES);
  return runScript(script, { slice, values: {}, scriptHash: "sha256:constructability" });
}

const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
/** A partition 10 ft tall under an 8 in. slab at 10 ft: its top is short of the slab. */
function shortPartition(ctx: ScriptContext) {
  building.floor(ctx, { level: "L2", points: [at(-2, -6), at(22, -6), at(22, 6), at(-2, 6)], thickness: inch(8), mark: "S-2" });
  return building.wall(ctx, { level: "L1", from: at(0, 0), to: at(20, 0), thickness: inch(5), height: ft(9) });
}

it("counts the script's own short partition and raises a question on it", async () => {
  let review: ConstructabilityReview | undefined;
  const out = await run((ctx) => {
    shortPartition(ctx);
    review = checks.constructability(ctx, { levels: ["Level 1"] });
    const first = review.findings[0];
    if (first) documents.addQuestion(ctx, { text: first.message, askOf: "Architect", elementIds: [...first.elementIds] });
  });
  expect(out.kind).toBe("edits");
  expect(review!.byCategory["gap at structure"]).toBe(1);
  expect(review!.findings[0]).toMatchObject({ rule: "wall-top-structure-gap", category: "gap at structure", level: "Level 1" });
  expect(review!.outside).toBe(0);
  expect(review!.rules.map((r) => r.rule)).toEqual(expect.arrayContaining(["architecture.door_clearance", "open-run-end"]));
});

it("refuses a script that does not read the whole model", async () => {
  await expect(run((ctx) => { checks.constructability(ctx); }, { levels: true })).rejects.toThrow(/checks.constructability needs a complete working model/);
});

it("tells an empty list from an omitted one, and refuses unknown levels, categories and options", async () => {
  await expect(run((ctx) => { checks.constructability(ctx, { levels: [] }); })).rejects.toThrow(/checks.constructability: levels is empty/);
  await expect(run((ctx) => { checks.constructability(ctx, { categories: [] }); })).rejects.toThrow(/categories is empty/);
  await expect(run((ctx) => { checks.constructability(ctx, { levels: ["Level 7"] }); })).rejects.toThrow(/No level is named "Level 7". Levels: Level 1, Level 2/);
  await expect(run((ctx) => { checks.constructability(ctx, { categories: ["missing framing" as never] }); })).rejects.toThrow(/is not a category/);
  await expect(run((ctx) => { checks.constructability(ctx, { level: "L1" } as never); })).rejects.toThrow(/level/);
  await expect(run((ctx) => { checks.constructability(ctx, { maxFindings: 1001 }); })).rejects.toThrow(/0 to 1000/);
  // Omitted: every level and category.
  let all: ConstructabilityReview | undefined;
  await run((ctx) => { shortPartition(ctx); all = checks.constructability(ctx); });
  expect(all!.outside).toBeUndefined();
  expect(all!.total).toBe(1);
});

it("lists unsupported-run and ceiling-no-structure-above in checks.rules and tunes them with checks.configureRules", async () => {
  let listed: ReturnType<typeof checks.rules> | undefined;
  let before: ConstructabilityReview | undefined;
  let afterFirm: ConstructabilityReview | undefined;
  let afterProject: ConstructabilityReview | undefined;
  let afterReset: ConstructabilityReview | undefined;
  let singleRuleHits: ReturnType<typeof checks.clashes> | undefined;

  await run((ctx) => {
    listed = checks.rules(ctx, { ruleset: "constructability" });

    // High bay: upper slab at 24 ft, horizontal duct 18 ft long at 9 ft, suspended fixture at 9 ft.
    const high = building.level(ctx, { name: "High roof", elevation: ft(24) });
    building.floor(ctx, { level: high, points: [at(0, 0), at(30, 0), at(30, 20), at(0, 20)], thickness: inch(8), mark: "HIGH-ROOF" });
    routes.along(ctx, {
      level: "L1", domain: "duct", size: routes.rect(inch(14), inch(10)),
      system: { id: "sa-tune", kind: "supply_air", name: "Tune Supply" },
      height: ft(9), points: [at(2, 10), at(20, 10)],
    });
    const pendant = parts.part("Suspended pendant", { type: "4 ft", category: "lighting_fixture", hosting: "suspended" });
    pendant.box({ length: inch(48), width: inch(6), height: inch(4) });
    ctx.edit({ type: "save_part_types", label: "Pendant", types: [{ typeId: "test.pendant", definition: pendant.build() }] });
    equipment.place(ctx, { level: "L1", type: "test.pendant", at: at(10, 15), height: ft(9), mark: "L-1" });

    // Direct single-rule check works without naming ruleset: "constructability" too.
    singleRuleHits = checks.clashes(ctx, { onlyRules: ["unsupported-run"], ruleParams: { "unsupported-run": { max_unsupported_span_mm: 5000 } } });

    before = checks.constructability(ctx, { levels: ["Level 1"], categories: ["unsupported"] });

    // Firm layer: escalate unsupported-run to error, widen ceiling reach to 16 ft (4877 mm).
    checks.configureRules(ctx, {
      layer: "firm",
      rules: {
        "unsupported-run": { severity: "error" },
        "ceiling-no-structure-above": { params: { max_reach_mm: 4877 } },
      },
      note: "Firm high-bay defaults",
    });
    afterFirm = checks.constructability(ctx, { levels: ["Level 1"], categories: ["unsupported"] });

    // Project layer: turn off unsupported-run with a note and tighten ceiling reach back to 10 ft (3048 mm).
    checks.configureRules(ctx, {
      layer: "project",
      rules: {
        "unsupported-run": { enabled: false, note: "Hangers detailed by fabricator" },
        "ceiling-no-structure-above": { params: { max_reach_mm: 3048 } },
      },
      note: "Project standard",
    });
    afterProject = checks.constructability(ctx, { levels: ["Level 1"], categories: ["unsupported"] });

    // Resetting project overrides falls back to the firm layer.
    checks.configureRules(ctx, {
      layer: "project",
      rules: {
        "unsupported-run": null,
        "ceiling-no-structure-above": null,
      },
    });
    afterReset = checks.constructability(ctx, { levels: ["Level 1"], categories: ["unsupported"] });
  });

  const unsupportedRule = listed!.find((r) => r.id === "unsupported-run");
  const ceilingRule = listed!.find((r) => r.id === "ceiling-no-structure-above");
  expect(unsupportedRule).toMatchObject({ pack: "constructability", rulesets: ["constructability"], inRuleset: true, enabled: true });
  expect(unsupportedRule?.parameters).toEqual([expect.objectContaining({ name: "max_unsupported_span_mm", default: 3048, unit: "mm" })]);
  expect(ceilingRule).toMatchObject({ pack: "constructability", rulesets: ["constructability"], inRuleset: true, enabled: true });
  expect(ceilingRule?.parameters).toEqual([expect.objectContaining({ name: "max_reach_mm", default: 3658, unit: "mm" })]);

  expect(singleRuleHits!.map((f) => f.rule)).toEqual(["unsupported-run"]);
  expect(before!.findings.map((f) => f.rule).sort()).toEqual(["ceiling-no-structure-above", "unsupported-run"]);
  expect(afterFirm!.findings).toMatchObject([{ rule: "unsupported-run", severity: "error", severityFrom: "warning", setBy: ["firm"] }]);
  expect(afterProject!.findings.map((f) => f.rule)).toEqual(["ceiling-no-structure-above"]);
  expect(afterProject!.turnedOff).toMatchObject([{ rule: "unsupported-run", setBy: "project", note: "Hangers detailed by fabricator" }]);
  expect(afterProject!.rules.find((r) => r.rule === "unsupported-run")).toMatchObject({ state: "turned off", why: "Turned off by project setting: Hangers detailed by fabricator" });
  expect(afterReset!.findings.map((f) => [f.rule, f.severity])).toEqual([["unsupported-run", "error"]]);
  expect(afterReset!.turnedOff).toEqual([]);
});

it("refuses invalid parameter values on constructability rules and mismatched ruleset in onlyRules", async () => {
  await expect(run((ctx) => {
    checks.configureRules(ctx, { rules: { "unsupported-run": { params: { max_unsupported_span_mm: 50 } } } });
  })).rejects.toThrow(/max_unsupported_span_mm can't be less than 300 mm/);

  await expect(run((ctx) => {
    checks.configureRules(ctx, { rules: { "ceiling-no-structure-above": { params: { max_reach_mm: "12ft" as never } } } });
  })).rejects.toThrow(/max_reach_mm is a number in mm/);

  await expect(run((ctx) => {
    checks.configureRules(ctx, { rules: { "unsupported-run": { params: { bogus_param: 100 } } } });
  })).rejects.toThrow(/has no parameter "bogus_param".*max_unsupported_span_mm/);

  await expect(run((ctx) => {
    checks.clashes(ctx, { ruleset: "documents", onlyRules: ["unsupported-run"] });
  })).rejects.toThrow(/doesn't run "unsupported-run".*constructability/);
});

it("computes areaRisk per 1,000 sf and per 100 m² in checks.constructability and matches checks.riskReport ruleset:constructability", async () => {
  let impReview: ConstructabilityReview | undefined;
  let metReview: ConstructabilityReview | undefined;
  let filteredReview: ConstructabilityReview | undefined;
  let riskRep: ReturnType<typeof checks.riskReport> | undefined;

  await run((ctx) => {
    building.room(ctx, { id: "rm-101", level: "L1", number: "101", name: "Plant", outline: [at(0, 0), at(20, 0), at(20, 20), at(0, 20)] });
    building.room(ctx, { id: "rm-102", level: "L1", number: "102", name: "Storage", outline: [at(20, 0), at(40, 0), at(40, 20), at(20, 20)] });
    // Partition short of L2 slab inside rm-101 (1 gap at structure) + 14 ft duct inside rm-101 (1 unsupported + 2 open ends).
    building.floor(ctx, { level: "L2", points: [at(-2, -2), at(42, -2), at(42, 22), at(-2, 22)], thickness: inch(8), mark: "S-2" });
    building.wall(ctx, { level: "L1", from: at(4, 10), to: at(16, 10), thickness: inch(5), height: ft(9) });
    routes.along(ctx, {
      level: "L1", domain: "duct", size: routes.rect(inch(12), inch(10)),
      system: { id: "sa-101", kind: "supply_air", name: "SA 101" },
      height: ft(8), points: [at(3, 5), at(17, 5)],
    });
    // Short 6 ft duct inside rm-102 (2 open ends).
    routes.along(ctx, {
      level: "L1", domain: "duct", size: routes.rect(inch(12), inch(10)),
      system: { id: "sa-102", kind: "supply_air", name: "SA 102" },
      height: ft(8), points: [at(24, 10), at(30, 10)],
    });

    impReview = checks.constructability(ctx, { units: "imperial" });
    metReview = checks.constructability(ctx, { units: "metric" });
    filteredReview = checks.constructability(ctx, { rooms: ["rm-102"], units: "imperial" });
    riskRep = checks.riskReport(ctx, { sources: ["ruleset:constructability"], bucket: "room", units: "imperial" });
  });

  expect(impReview!.areaRisk).toMatchObject({ units: "imperial", areaUnit: "sf", densityPer: "1,000 sf", unitBasis: "per 1,000 sf" });
  expect(metReview!.areaRisk).toMatchObject({ units: "metric", areaUnit: "m²", densityPer: "100 m²", unitBasis: "per 100 m²" });

  const rm101Imp = impReview!.areaRisk.byRoom.find((b) => b.roomId === "rm-101");
  const rm102Imp = impReview!.areaRisk.byRoom.find((b) => b.roomId === "rm-102");
  expect(rm101Imp).toMatchObject({ area: 400, areaM2: 37.16, total: 3, density: 7.5 });
  expect(rm102Imp).toMatchObject({ area: 400, areaM2: 37.16, total: 1, density: 2.5 });

  // Metric density: 3 / 37.161216 * 100 = 8.07 per 100 m².
  const rm101Met = metReview!.areaRisk.byRoom.find((b) => b.roomId === "rm-101");
  expect(rm101Met).toMatchObject({ area: 37.16, areaM2: 37.16, total: 3, density: 8.07 });

  // Filtered to rm-102 only: level denominator uses ONLY rm-102 (400 sf -> density 2.5, not 800 sf -> 1.25).
  expect(filteredReview!.total).toBe(1);
  expect(filteredReview!.outside).toBe(3);
  expect(filteredReview!.areaRisk.byLevel).toMatchObject([{ key: "level:L1", total: 1, area: 400, density: 2.5 }]);

  // checks.riskReport with sources: ["ruleset:constructability"] agrees identically.
  expect(riskRep!.sources).toEqual(["ruleset:constructability"]);
  expect(riskRep!.buckets.find((b) => b.roomId === "rm-101")).toMatchObject({ area: 400, total: 3, density: { "ruleset:constructability": 7.5, total: 7.5 } });
  expect(riskRep!.buckets.find((b) => b.roomId === "rm-102")).toMatchObject({ area: 400, total: 1, density: { "ruleset:constructability": 2.5, total: 2.5 } });

  // Refuses invalid rooms and units options cleanly.
  await expect(run((ctx) => { checks.constructability(ctx, { rooms: [] }); })).rejects.toThrow(/rooms is empty/);
  await expect(run((ctx) => { checks.constructability(ctx, { rooms: ["rm-missing"] }); })).rejects.toThrow(/No room or space has id "rm-missing"/);
  await expect(run((ctx) => { checks.constructability(ctx, { units: "si" as never }); })).rejects.toThrow(/units is "imperial" or "metric"/);
});
