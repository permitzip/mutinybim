/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
import { PackSet, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { installedFirstPartyPacks, type Finding, type RuleContext } from "@permitzip/bim-pack/runtime";
import { commandSchema, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { ARCHITECTURE_ADDON } from "@permitzip/bim-first-party";
import { OPENINGS_PACK, RATING_RULES, RULE_IDS } from "../src";
import { TEST_RATING_TABLE } from "./fixtures/rating-table";

function build(set: PackSet, raws: readonly unknown[]): ModelState {
  const start: ModelState = { modelId: "openings-rating-bare", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return withPackSet(set, () =>
    withUpgradePolicy(() => true, () =>
      raws.reduce<ModelState>((m, raw) => {
        const res = executeCommand(m, commandSchema.parse(raw));
        if (!res.ok) throw new Error(res.error.message);
        return { ...res.model, revision: (m.revision + 1) as Revision };
      }, start),
    ),
  );
}

const shell = [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "create_element", elementId: "W-1", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, values: { "arch.fire_resistance": 1 } },
  { type: "create_hosted", elementId: "D-1", kind: "opening", openingType: "door", mark: "D-1", hostId: "W-1", s: 1500, side: 1, size: { widthMm: 900, heightMm: 2100 }, values: { "arch.fire_rating": "20 min" } },
];

describe("rating rules on a bare kernel", () => {
  it("runs with no first-party add-ons installed", () => {
    expect(installedFirstPartyPacks()).toEqual([]);
  });

  it("with no fire_resistance kind loaded, every door says its rating isn't checked and nothing else", () => {
    const bare = PackSet.create([]);
    const model = build(bare, shell);
    const out: Array<Omit<Finding, "id" | "elementIds"> & { elementIds: readonly string[] }> = [];
    const ctx = { model, name: (id: string) => id, levelNameOf: () => "Level 1", emit: (f: (typeof out)[number]) => out.push(f) } as unknown as RuleContext;
    withPackSet(bare, () => {
      for (const rule of RATING_RULES) rule.run(ctx, model.elements["D-1"]!);
    });
    expect(out.map((f) => f.rule)).toEqual([RULE_IDS.ratingNotChecked]);
    expect(out[0]?.message).toBe('D-1: fire rating not checked; no "fire_resistance" rating kind is loaded (the Architecture add-on adds it).');
    expect(out[0]?.elementIds).toEqual(["D-1"]);
  });

  it("beside the architecture add-on the same door fails the table", () => {
    const set = PackSet.create([ARCHITECTURE_ADDON, OPENINGS_PACK]);
    const model = build(set, [...shell, { type: "save_catalog_entry", entry: TEST_RATING_TABLE }]);
    const rules = runPackLint(model, set).filter((f) => f.rule.startsWith("openings.")).map((f) => f.rule);
    expect(rules).toEqual([RULE_IDS.doorRatingMismatch]);
  });
});
