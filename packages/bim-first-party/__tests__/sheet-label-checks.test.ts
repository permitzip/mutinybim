/**
 * @jest-environment node
 *
 * `withoutSheetLabels` leaves two slow checks out of a test that reads only other rules' findings, or only errors.
 * That is exact only while these hold: if one fails, take the helper out of the tests it no longer suits.
 */
import { commandSchema, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine, type Finding, type RuleDef } from "@permitzip/bim-lint";
import { installFirstPartyAddOns } from "../src/index";
import { SHOWCASE_RULE_SETTINGS } from "../src/seed/showcase";
import { checkAsBuilt, SHEET_LABEL_RULES, withoutSheetLabels } from "../testing/showcase";

installFirstPartyAddOns();
const rules = activeLintRules();
const labelRules = SHEET_LABEL_RULES.map((id) => rules.find((r) => r.id === id));

it("leaves out only checks that stand alone: none settles, softens or is softened by another", () => {
  for (const rule of labelRules) {
    expect(rule).toMatchObject({ scope: "document", kinds: ["sheet"] } satisfies Partial<RuleDef>);
    expect([rule?.settles, rule?.softens, rule?.onUnreadBody, rule?.runOnModel]).toEqual([undefined, undefined, undefined, undefined]);
  }
  expect(rules.filter((r) => r.softens && SHEET_LABEL_RULES.some((id) => id === r.softens))).toEqual([]);
});

it("leaves out only warnings, which the Showcase's own settings don't raise", () => {
  expect(labelRules.map((r) => r?.severity)).toEqual(["warning", "warning"]);
  expect(Object.keys(SHOWCASE_RULE_SETTINGS).filter((id) => SHEET_LABEL_RULES.some((rule) => rule === id))).toEqual([]);
});

it("keeps what a config already left out", () => {
  expect(withoutSheetLabels({ ...DEFAULT_LINT_CONFIG, disabled_rules: ["clash-hard"] }).disabled_rules).toEqual(["clash-hard", ...SHEET_LABEL_RULES]);
});

function sharedEngine(): LintEngine {
  const model: ModelState = { modelId: "label-options", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  globalThis.sharedShowcaseCopies.add(model);
  const engine = new LintEngine();
  engine.build(model, []);
  return engine;
}

it("keeps different printed project names and rulesets apart without republishing the same check", () => {
  const engine = sharedEngine();
  jest.spyOn(engine, "check").mockReturnValue([]);
  const cache = jest.spyOn(globalThis, "oncePerRun").mockReturnValue([]);
  checkAsBuilt(engine, { config: DEFAULT_LINT_CONFIG });
  checkAsBuilt(engine, { config: DEFAULT_LINT_CONFIG, projectName: "Showcase" });
  checkAsBuilt(engine, { config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, projectName: "Showcase" });
  checkAsBuilt(engine, { config: DEFAULT_LINT_CONFIG });
  const keys = cache.mock.calls.map(([key]) => key);
  expect(keys).toHaveLength(4);
  expect(new Set(keys).size).toBe(3);
  expect(keys[3]).toBe(keys[0]);
});

it("never adds the full set of label findings back to a scoped or overridden run", () => {
  const engine = sharedEngine();
  const check = jest.spyOn(engine, "check").mockReturnValue([]);
  const cache = jest.spyOn(globalThis, "oncePerRun").mockReturnValue([]);
  const scoped = { config: DEFAULT_LINT_CONFIG, onlyRules: ["clash-hard"] };
  const disabled = { config: withoutSheetLabels(DEFAULT_LINT_CONFIG) };
  const other = { config: DEFAULT_LINT_CONFIG, projectName: "Another project" };
  const override = { config: { ...DEFAULT_LINT_CONFIG, rule_overrides: { "label-outside-room": { enabled: false } } } };
  checkAsBuilt(engine, scoped);
  checkAsBuilt(engine, disabled);
  checkAsBuilt(engine, other);
  checkAsBuilt(engine, override);
  expect(cache).not.toHaveBeenCalled();
  expect(check.mock.calls).toEqual([[scoped], [disabled], [other], [override]]);
});

it("returns a real collision on both reads, isolates readers and respects disabled labels", () => {
  let model: ModelState = { modelId: "label-fixture", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of [
    { type: "create_sheet", sheetId: "sheet", number: "M-101", name: "Plan" },
    { type: "add_drawing_item", itemId: "note-a", ownerId: "sheet", shape: "text", points: [{ x: 60, y: 60 }], text: "VERIFY IN FIELD" },
    { type: "add_drawing_item", itemId: "note-b", ownerId: "sheet", shape: "text", points: [{ x: 64, y: 61 }], text: "SEE STRUCTURAL" },
  ]) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(command)));
    if (!result.ok) throw new Error(result.error.message);
    model = { ...result.model, revision: (model.revision + 1) as Revision };
  }
  // Keep this fixture out of the real Showcase cache while exercising its file round trip.
  globalThis.sharedShowcaseCopies.add(model);
  const once = globalThis.oncePerRun;
  jest.spyOn(globalThis, "oncePerRun").mockImplementation((key, make) => once(`two-notes-${key}`, make));
  const engine = new LintEngine();
  engine.build(model, []);
  const options = { config: DEFAULT_LINT_CONFIG };
  const collisions = (all: readonly Finding[]) => all.filter((f) => f.rule === "labels-collide-on-sheet");
  const expected = collisions(engine.check(options));
  expect(expected).toHaveLength(1);
  expect(expected[0]?.message).toMatch(/^Sheet M-101: 2 labels in 1 collisions/);
  const calls = jest.spyOn(engine, "check");
  const first = collisions(checkAsBuilt(engine, options));
  expect(first).toEqual(expected);
  expect(Reflect.set(first[0]!, "message", "reader edit")).toBe(true);
  expect(Reflect.set(first[0]!.elementIds, "0", "reader edit")).toBe(true);
  expect(collisions(checkAsBuilt(engine, options))).toEqual(expected);
  expect(calls.mock.calls.filter(([opts]) => opts.onlyRules === SHEET_LABEL_RULES)).toHaveLength(1);
  expect(collisions(checkAsBuilt(engine, { config: withoutSheetLabels(DEFAULT_LINT_CONFIG) }))).toEqual([]);
});

it("never reuses a fixture check on another model at the same revision", () => {
  const engine = sharedEngine();
  const cache = jest.spyOn(globalThis, "oncePerRun").mockReturnValue([]);
  const check = jest.spyOn(engine, "check").mockReturnValue([]);
  const options = { config: DEFAULT_LINT_CONFIG };
  const other = { ...engine.model!, elements: { ...engine.model!.elements } };
  engine.build(other, []);
  checkAsBuilt(engine, options);
  expect(cache).not.toHaveBeenCalled();
  expect(check.mock.calls).toEqual([[options]]);
});
