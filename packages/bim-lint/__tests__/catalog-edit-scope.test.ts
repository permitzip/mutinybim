/** @jest-environment node */
import { catalogElementId, catalogEntryOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { blockFinding, DEFAULT_LINT_CONFIG, LintEngine, lintEdit, type RuleDef } from "../src";
import { Model } from "./fixtures";

const TABLE = "Fixture template";
const SUBJECT = "lvl-1";
const MISS = `fixture-catalog-missing:${SUBJECT}`;
const BAD = `fixture-catalog-mismatch:${SUBJECT}`;
const options = { config: DEFAULT_LINT_CONFIG };

/** A synthetic element rule with a distant, non-spatial catalog dependency. */
function readsCatalog(visit?: (id: string) => void): RuleDef {
  return {
    id: "fixture-catalog",
    version: 1,
    pack: "coordination",
    severity: "warning",
    title: "Check a saved template",
    scope: "element",
    kinds: ["level"],
    reads: ["service_catalog"],
    run(ctx, el) {
      visit?.(el.id);
      if (el.id !== SUBJECT) return;
      const table = catalogEntryOf(ctx.model.elements, "circuit_template", TABLE);
      if (table?.description === "ready") return;
      ctx.emit({
        rule: table ? "fixture-catalog-mismatch" : "fixture-catalog-missing",
        severity: "warning",
        elementIds: [el.id],
        at: { level: "Level 1", x_ft: 100, y_ft: 0, z_ft: 0 },
        message: table ? "The template did not match" : "No template was checked",
      });
    },
  };
}

function save(name: string, description: string): Command {
  return { type: "save_catalog_entry", entry: { type: "circuit_template", name, description, rules: [{ room: "bedroom", devices: "receptacles" }] } };
}

function full(model: ModelState) {
  const engine = new LintEngine([readsCatalog()]);
  engine.build(model);
  return engine.check(options);
}

function compare(model: Model, command: Command) {
  const before = model.head;
  const engine = new LintEngine([readsCatalog()]);
  engine.build(before);
  const changedIds = model.ok(command);
  const after = model.head;
  const beforeFull = full(before);
  const afterFull = full(after);
  const beforeIds = new Set(beforeFull.map(f => f.id));
  const afterIds = new Set(afterFull.map(f => f.id));
  const result = lintEdit(engine, { before, after, changedIds, options, budgetMs: Infinity });
  expect(result.status).toBe("ok");
  expect(result.new).toEqual(afterFull.filter(f => !beforeIds.has(f.id)).map(blockFinding));
  expect(result.resolved).toEqual(beforeFull.filter(f => !afterIds.has(f.id)).map(f => f.id));
  expect(engine.revision).toBe(after.revision);
  return { changedIds, result, beforeIds: [...beforeIds], afterIds: [...afterIds] };
}

describe("per-edit lint for catalog readers", () => {
  it("resolves an existing finding when the first matching catalog entry is created", () => {
    const { changedIds, result, beforeIds, afterIds } = compare(new Model(), save(TABLE, "ready"));
    expect(changedIds).toEqual([catalogElementId("circuit_template", TABLE)]);
    expect(beforeIds).toEqual([MISS]);
    expect(afterIds).toEqual([]);
    expect(result.resolved).toEqual([MISS]);
  });

  it("reports the changed finding when the first catalog entry does not match", () => {
    const { result, beforeIds, afterIds } = compare(new Model(), save(TABLE, "incorrect"));
    expect(beforeIds).toEqual([MISS]);
    expect(afterIds).toEqual([BAD]);
    expect(result.new.map(f => f.rule)).toEqual(["fixture-catalog-mismatch"]);
    expect(result.resolved).toEqual([MISS]);
  });

  it("does not reannounce an unchanged mismatch when an unrelated entry is created", () => {
    const model = new Model();
    model.ok(save(TABLE, "incorrect"));
    const { result, beforeIds, afterIds } = compare(model, save("Unrelated template", "ready"));
    expect(beforeIds).toEqual([BAD]);
    expect(afterIds).toEqual([BAD]);
    expect(result.new).toEqual([]);
    expect(result.resolved).toEqual([]);
  });

  it("finds the reader's new warning when the catalog entry is deleted", () => {
    const model = new Model();
    model.ok(save(TABLE, "ready"));
    const { result, beforeIds, afterIds } = compare(model, { type: "delete_catalog_entry", entryType: "circuit_template", name: TABLE });
    expect(beforeIds).toEqual([]);
    expect(afterIds).toEqual([MISS]);
    expect(result.new.map(f => f.rule)).toEqual(["fixture-catalog-missing"]);
  });

  it("does not visit the reader's untouched targets when creating an unrelated kind", () => {
    const model = new Model();
    const visited: string[] = [];
    const engine = new LintEngine([readsCatalog(id => visited.push(id))]);
    const before = model.head;
    engine.build(before);
    const changedIds = model.ok({ type: "create_level", levelId: "lvl-other", name: "Other level", elevationMm: 1_000 });
    const result = lintEdit(engine, { before, after: model.head, changedIds, options, budgetMs: Infinity });
    expect(result.status).toBe("ok");
    expect(visited).toEqual(["lvl-other"]);
  });
});
