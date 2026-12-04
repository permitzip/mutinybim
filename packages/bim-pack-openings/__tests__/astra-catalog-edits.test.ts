/** @jest-environment node */
import { commandSchema, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, lintEdit } from "@permitzip/bim-lint";
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { HARDWARE_SET_KEY, RULE_IDS } from "../src";
import { saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, wall } from "./helpers/model";

const set = openingsSet();
const wallValues = { values: { "arch.fire_resistance": 1 } };
const findings = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings."));

function saveAndLint(before: ModelState, raw: unknown) {
  return withPackSet(set, () => withUpgradePolicy(() => true, () => {
    const engine = new LintEngine();
    engine.build(before);
    const res = executeCommand(before, commandSchema.parse(raw));
    if (!res.ok) throw new Error(res.error.message);
    const after = { ...res.model, revision: (before.revision + 1) as Revision };
    const changedIds = [...res.changedIds, ...res.removedIds].map(String);
    const block = lintEdit(engine, { before, after, changedIds, options: { config: DEFAULT_LINT_CONFIG } });
    expect(block.status).toBe("ok");
    expect(block.truncated).toBe(false);
    return { after, block };
  }));
}

// Both tests are kept red on purpose: a lint engine gap, not an add-on bug. On the pre-edit pass the engine can't
// tell the kind of a record the edit creates (bim-lint engine.ts:236-246: an id missing from the before-model is
// "newly created", so its kind is unknown and no `reads` rule re-runs there). Rules that read `service_catalog`
// are re-run after the save but not before it, so the edit's new and resolved lists are wrong for every add-on that
// reads catalog records, not only this one. Full checks are right. When the engine passes the created record's
// kind to the pre-edit pass, these pass and `it.failing` reports it: then make them plain `it`.
it.failing("RED on ec7950a4: the first saved rating table must resolve the door's previous not-checked finding", () => {
  const before = apply(set, emptyModel("review-first-table"), [
    level, wall("W", 0, wallValues), door("D", "W", { "arch.fire_rating": "45 min" }),
  ]);
  const previous = findings(before);
  expect(previous.map((f) => f.rule)).toEqual([RULE_IDS.ratingNotChecked]);
  const { after, block } = saveAndLint(before, saveTable());
  expect(findings(after)).toEqual([]);
  expect(block.resolved).toContain(previous[0]!.id);
});

it.failing("RED on ec7950a4: adding an unused set must not reannounce an existing rating mismatch as new", () => {
  const before = apply(set, emptyModel("review-second-set"), [
    level, wall("W", 0, wallValues),
    door("D", "W", { "arch.fire_rating": "20 min", [HARDWARE_SET_KEY]: "HW-1" }),
    saveSet("HW-1"), saveTable(),
  ]);
  const previous = findings(before);
  expect(previous.map((f) => f.rule)).toEqual([RULE_IDS.doorRatingMismatch]);
  const { after, block } = saveAndLint(before, saveSet("HW-2"));
  expect(findings(after)).toEqual(previous);
  expect(block.new.filter((f) => f.rule.startsWith("openings."))).toEqual([]);
});
