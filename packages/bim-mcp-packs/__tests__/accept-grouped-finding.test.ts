/**
 * @jest-environment node
 *
 * Accepting a grouped finding looks it up by its id. An id of a large group is shortened, so the lookup reads only the
 * elements left in it, and must still find the finding.
 */
import { DEFAULT_SETTINGS, planCommit, type ModelState } from "@permitzip/bim-kernel";
import { ALL_RULES, DEFAULT_LINT_CONFIG, LintEngine, firstOf, type RuleDef } from "@permitzip/bim-lint";
import { findingIdElementIds, lookupCurrentFinding } from "../src/coordination/lint";

const RULE = "custom.levels";
const names = (n: number) => Array.from({ length: n }, (_, i) => `level-number-${String(i).padStart(2, "0")}`);
const grouped: RuleDef = {
  id: RULE, version: 1, pack: "custom_addon", severity: "warning", title: "Levels", scope: "element", kinds: ["level"],
  run: (ctx, el) => {
    const ids = Object.values(ctx.model.elements).filter((e) => e.kind === "level").map((e) => e.id).sort();
    if (el.id !== ids[0]) return;
    ctx.emit({ rule: RULE, severity: "warning", ...firstOf(ids, 8), at: { level: "", x_ft: 0, y_ft: 0, z_ft: 0 }, message: `${ids.length} levels` });
  },
};
function levels(n: number): { model: ModelState; engine: LintEngine } {
  let model: ModelState = { modelId: "grouped", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  names(n).forEach((levelId, i) => {
    const d = planCommit(model, [], { idempotencyKey: `grouped-finding-${i}`, baseRevision: model.revision, actor: { id: "user:reviewer", name: "Reviewer", kind: "human" }, command: { type: "create_level", levelId, name: levelId, elevationMm: i * 3000 } });
    if (!d.ok) throw new Error(d.error.message);
    model = d.model;
  });
  const engine = new LintEngine([...ALL_RULES, grouped]);
  engine.build(model, []);
  return { model, engine };
}

it("finds a group of 40 by its shortened id, and calls a smaller group's id missing", () => {
  const { model, engine } = levels(40);
  const [finding] = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.rule === RULE);
  if (!finding) throw new Error("no finding");
  expect(finding.elementIds).toEqual(names(8));
  expect(finding).not.toHaveProperty("groupIds");
  expect(finding.id.length).toBeLessThanOrEqual(160);
  // Every id read back is a real element: the cut one is dropped.
  expect(names(40)).toEqual(expect.arrayContaining(findingIdElementIds(finding.id)));
  expect(lookupCurrentFinding(engine, model, DEFAULT_LINT_CONFIG, finding.id)).toMatchObject({ status: "found", finding: { id: finding.id } });
  const smaller = levels(39).engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).find((f) => f.rule === RULE);
  expect(lookupCurrentFinding(engine, model, DEFAULT_LINT_CONFIG, smaller?.id ?? "")).toEqual({ status: "missing" });
});
