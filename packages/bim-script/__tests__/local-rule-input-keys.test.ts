/**
 * @jest-environment node
 *
 * MutinyBench CS-01 / CS-02: agents writing a local rule could not tell which
 * input keys its `reads` and `delivered` may name. The "Write and verify a
 * local requirement rule" recipe now lists them. This test keeps that list
 * honest: a rule built from the keys it names gets a value from a room, and a
 * key the model can't answer does not.
 */
import { DEFAULT_SETTINGS, executeCommand, requirementsAt, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { KIT_RECIPES } from "@permitzip/bim-script";

const STEPS = (KIT_RECIPES.find((r) => r.name === "Write and verify a local requirement rule")?.steps ?? []).join("\n");

/** A 6 m by 4 m office with four people and a 2.7 m ceiling (synthetic). */
function room(): ModelState {
  const outline = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
  const els = [
    { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 },
    { id: "S1", version: 1, authoredRev: {}, kind: "space", name: "Office", number: "101", levelId: "L1", bounds: { kind: "outline", outline }, origin: { kind: "drawn" }, use: { libraryId: "test", useId: "office" }, occupants: 4, ceilingHeightMm: 2700 },
  ] as unknown as BimElement[];
  return { modelId: "local-rule-input-keys", revision: 1 as Revision, elements: Object.fromEntries(els.map((e) => [e.id, e])), connections: [], settings: DEFAULT_SETTINGS };
}

function withRule(m: ModelState, produces: readonly Record<string, unknown>[], reads: readonly string[], parameters: Record<string, unknown> = {}): ModelState {
  const rule = {
    type: "add_local_rule",
    rule: {
      ruleId: "test.keys", title: "Input keys", summary: "Reads the room's own quantities (synthetic test rule).", discipline: "architecture",
      citation: { instrument: "Synthetic project brief", edition: "1", section: "1" }, applies: {}, appliesAt: { anchors: [{ kind: "space", id: "S1" }] },
      reads, parameters, produces, verification: { status: "proposed" },
    },
  } as unknown as Command;
  const r = withUpgradePolicy(() => true, () => executeCommand(m, rule));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}

describe("the local-rule recipe names input keys a rule can read", () => {
  it("lists the keys this test reads", () => {
    for (const key of ["`space.area`", "`space.occupants`", "`space.ceiling_height`", "`class.<classId>`", "`determination.<key>`", "`delivered`"]) expect(STEPS).toContain(key);
  });

  it("a rule built from the listed space keys reads the room's area, occupants and ceiling height, in formulas and as delivered", () => {
    const m = withRule(room(), [
      { key: "t.area", anchor: "space", value: "{space.area} / 2", unit: "m2", compare: "at_most", delivered: "space.area" },
      { key: "t.people", anchor: "space", value: "{param.people}", unit: "occ", compare: "at_least", delivered: "space.occupants" },
      { key: "t.ceiling", anchor: "space", value: "{param.ceiling}", unit: "mm", compare: "at_least", delivered: "space.ceiling_height" },
    ], ["space.area", "space.occupants", "space.ceiling_height"], { people: { value: 6, unit: "occ" }, ceiling: { value: 2400, unit: "mm" } });
    const got = Object.fromEntries(requirementsAt(m, { kind: "space", id: "S1" }).map((r) => [r.key, { value: r.value, state: r.fulfilment.state, delivered: r.fulfilment.delivered, problem: r.problem }]));
    // Half the room's 24 m2 is the most it may be, so the room itself is over it.
    expect(got["t.area"]).toEqual({ value: 12, state: "not_met", delivered: 24, problem: undefined });
    // The rule wants room for six; the room holds four.
    expect(got["t.people"]).toEqual({ value: 6, state: "not_met", delivered: 4, problem: undefined });
    expect(got["t.ceiling"]).toEqual({ value: 2400, state: "met", delivered: 2700, problem: undefined });
  });

  it("a key the model can't answer gives no value, and the requirement stays open", () => {
    const m = withRule(room(), [{ key: "t.nothing", anchor: "space", value: "{param.len}", unit: "mm", compare: "at_least", delivered: "space.no_such_parameter" }], [], { len: { value: 1000, unit: "mm" } });
    const r = requirementsAt(m, { kind: "space", id: "S1" }).find((x) => x.key === "t.nothing");
    expect({ value: r?.value, delivered: r?.fulfilment.delivered ?? null, state: r?.fulfilment.state }).toEqual({ value: 1000, delivered: null, state: "open" });
  });
});
