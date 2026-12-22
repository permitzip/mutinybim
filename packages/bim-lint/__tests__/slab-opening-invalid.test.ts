/**
 * @jest-environment node
 *
 * #81: a slab saved before holes were checked on write (or one that arrived
 * another way) can hold openings the writers now refuse. The rule runs the
 * kernel's own `areaRingsProblem` over what is stored and says which opening.
 * The writers cannot make these records, so each case commits a valid slab and
 * then swaps its stored holes, as an old record would hold them.
 */
import { withUpgradePolicy, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import type { BimElement } from "@permitzip/bim-kernel";
import { activeLintRules, type Finding } from "../src";
import type { RuleContext } from "../src/rules/registry";
import { Model, config, engineFor, FT } from "./fixtures";

const RULE = "slab-opening-invalid";
const square = (x: number, y: number, size: number): Vec2[] => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
const OUTER = square(0, 0, 10_000);
const HOLE = square(4000, 4000, 1000);

function slabModel(holes: Vec2[][] = []): Model {
  const m = new Model();
  withUpgradePolicy(
    () => true,
    () => m.ok({ type: "create_element", kind: "slab", elementId: "floor", levelId: "lvl-1", placement: { kind: "area", outline: OUTER, ...(holes.length ? { holes } : {}) }, size: { thicknessMm: 200 } }),
  );
  return m;
}

/** The model as an old record would hold it: the slab's stored holes replaced, whatever they are. */
function withStoredHoles(model: ModelState, holes: unknown): ModelState {
  const slab = model.elements.floor;
  if (slab?.kind !== "slab" || slab.placement?.kind !== "area") throw new Error("expected an area slab");
  const placement = { ...slab.placement, holes } as typeof slab.placement;
  return { ...model, elements: { ...model.elements, floor: { ...slab, placement } } };
}

const hits = (model: ModelState) => engineFor(model).check({ config: config() }).filter((f) => f.rule === RULE);

describe(RULE, () => {
  it("is quiet for a slab with valid openings, with none, and with an empty list", () => {
    expect(hits(slabModel([HOLE, square(1000, 1000, 500)]).head)).toEqual([]);
    expect(hits(slabModel().head)).toEqual([]);
    expect(hits(withStoredHoles(slabModel().head, []))).toEqual([]);
    expect(hits(withStoredHoles(slabModel().head, undefined))).toEqual([]);
  });

  it.each<[string, Vec2[][], RegExp]>([
    ["an opening outside the outline", [square(15_000, 4000, 1000)], /^slab's hole 1 must sit strictly inside the outline/],
    ["an opening on the outline's edge", [square(0, 4000, 1000)], /^slab's hole 1 must sit strictly inside the outline/],
    ["a duplicated opening", [HOLE, HOLE], /^slab's holes 1 and 2 overlap/],
    ["the same opening reversed", [HOLE, [...HOLE].reverse()], /^slab's holes 1 and 2 overlap/],
    ["overlapping openings", [HOLE, square(4500, 4500, 1000)], /^slab's holes 1 and 2 overlap/],
    ["an opening inside another", [square(2000, 2000, 5000), HOLE], /^slab's holes 1 and 2 overlap/],
    ["an opening that crosses itself", [[{ x: 1000, y: 1000 }, { x: 4000, y: 4000 }, { x: 1000, y: 4000 }, { x: 3000, y: 1000 }]], /^slab's hole 1 crosses or touches itself/],
    ["an opening with no area", [[{ x: 1000, y: 1000 }, { x: 2000, y: 1000 }, { x: 3000, y: 1000 }]], /^slab's hole 1 has no area/],
    ["the second of two openings being the bad one", [HOLE, square(15_000, 4000, 1000)], /^slab's hole 2 must sit strictly inside the outline/],
  ])("flags %s, naming the slab and the opening", (_name, holes, message) => {
    const found = hits(withStoredHoles(slabModel().head, holes));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ rule: RULE, severity: "warning", elementIds: ["floor"], at: { level: "Level 1" } });
    expect(found[0]?.message).toMatch(message);
    expect(found[0]?.fix?.hint).toContain("nothing was changed");
  });

  it("puts the finding at the named opening", () => {
    const found = hits(withStoredHoles(slabModel().head, [HOLE, square(15_000, 4000, 1000)]));
    expect(found[0]?.at).toMatchObject({ x_ft: Math.round((15_000 / FT) * 1e5) / 1e5, y_ft: Math.round((4000 / FT) * 1e5) / 1e5 });
  });

  it("reports malformed stored openings the engine index can hold, without throwing", () => {
    const cases: [string, unknown, RegExp][] = [
      ["an entry with two corners", [[{ x: 0, y: 0 }, { x: 1, y: 1 }]], /hole 1 isn't a list of at least three corner points/],
      ["a second entry with two corners", [HOLE, [{ x: 0, y: 0 }, { x: 1, y: 1 }]], /hole 2 isn't a list of at least three corner points/],
    ];
    for (const [, holes, message] of cases) {
      const found = hits(withStoredHoles(slabModel().head, holes));
      expect(found).toHaveLength(1);
      expect(found[0]?.message).toMatch(message);
    }
  });

  // The engine's own index reads `hole.length` while it builds, so a `null` entry stops a whole check before any rule
  // runs (shapes.ts, not this rule). The rule is run by hand for the shapes the index cannot carry.
  describe("the rule on shapes the index cannot carry", () => {
    function runRule(slab: Record<string, unknown>) {
      const emitted: Finding[] = [];
      const ctx = {
        name: () => "slab",
        levelNameOf: () => "Level 1",
        elevationOfLevel: () => 0,
        emit: (f: Finding) => emitted.push(f),
      } as unknown as RuleContext;
      const rule = activeLintRules().find((r) => r.id === RULE);
      if (!rule) throw new Error("rule is not registered");
      rule.run(ctx, { id: "floor", kind: "slab", ...slab } as unknown as BimElement);
      return emitted;
    }
    const area = (extra: Record<string, unknown>) => ({ outline: OUTER, placement: { kind: "area", levelId: "lvl-1", outline: OUTER, offsetMm: 0, vertical: "top", ...extra } });

    it.each<[string, unknown, RegExp]>([
      ["an entry that is null", [null], /hole 1 isn't a list of at least three corner points/],
      ["an entry with a non-number corner", [HOLE, [{ x: "a", y: 1 }, { x: 1, y: 1 }, { x: 2, y: 2 }]], /hole 2 isn't a list of at least three corner points/],
      ["an entry with a non-finite corner", [[{ x: NaN, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 5 }]], /hole 1 isn't a list of at least three corner points/],
      ["openings that are not a list", { not: "a list" }, /openings aren't a list of rings/],
    ])("reports %s", (_name, holes, message) => {
      const found = runRule(area({ holes }));
      expect(found).toHaveLength(1);
      expect(found[0]?.message).toMatch(message);
    });

    it("says so when the outline cannot be read, instead of guessing", () => {
      const found = runRule({ outline: undefined, placement: { kind: "area", outline: "not a ring", holes: [HOLE] } });
      expect(found).toHaveLength(1);
      expect(found[0]?.message).toMatch(/outline isn't a list of corner points, so its openings can't be checked/);
    });

    it("stays quiet for no placement, a line placement, and a non-slab", () => {
      expect(runRule({ outline: OUTER })).toEqual([]);
      expect(runRule({ outline: OUTER, placement: { kind: "line" } })).toEqual([]);
      expect(runRule({ kind: "wall", ...area({ holes: [null] }) })).toEqual([]);
    });
  });

  it("changes nothing and answers the same every time", () => {
    const model = withStoredHoles(slabModel().head, [HOLE, HOLE, square(15_000, 0, 500)]);
    const before = JSON.stringify(model);
    const first = hits(model);
    const second = hits(model);
    expect(JSON.stringify(model)).toBe(before);
    expect(second).toEqual(first);
    expect(first).toHaveLength(1);
  });

  it("is a built-in rule of the default ruleset", () => {
    const rule = activeLintRules().find((r) => r.id === RULE);
    expect(rule).toMatchObject({ pack: "placement", severity: "warning", scope: "element", kinds: ["slab"] });
  });
});
