/**
 * @jest-environment node
 *
 * Showcase S-601 (#1226): a precast bay checked structure against structure.
 * The whole Showcase (its steel frame and the precast bay) reports no member
 * clash and no short seat. The tees' 4 in. seats are measured: a project
 * minimum of 5 in. reports each of them at 4 in.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, sceneToSvg } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding, type LintConfig } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHOWCASE_PRECAST_BAY_IDS } from "../src/seed/showcase-precast-bearing";

const model = createShowcaseDemoModel("showcase-1226");

function structure(config: Partial<LintConfig> = {}): Finding[] {
  return withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination", ...config } }).filter((f) => f.rule === "struct.member_clash" || f.rule === "struct.bearing_length");
  });
}

describe("Showcase S-601: precast bearing and member coordination (#1226)", () => {
  it("the whole Showcase reports no structural member clash and no short or missing seat", () => {
    expect(structure().map((f) => f.message)).toEqual([]);
  });

  it("measures each tee's seat on its girder's ledge: 4 in.", () => {
    const found = structure({ rule_overrides: { "struct.bearing_length": { params: { min_bearing_in: 5 } } } });
    expect(found.map((f) => f.message).sort()).toEqual([
      "DT-1 bears 4\" on IT-1 at its start; it needs 5\" (clear span/180, at least 5\")",
      "DT-1 bears 4\" on IT-2 at its end; it needs 5\" (clear span/180, at least 5\")",
      "DT-2 bears 4\" on IT-1 at its start; it needs 5\" (clear span/180, at least 5\")",
      "DT-2 bears 4\" on IT-2 at its end; it needs 5\" (clear span/180, at least 5\")",
    ]);
    for (const f of found) expect(f.elementIds).toEqual(expect.arrayContaining([expect.stringMatching(/^pc-dt-/), expect.stringMatching(/^pc-it-/)]));
  });

  it("prints the bay, its section and the check basis on S-601", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-s601-precast-bearing", { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("STRUCTURE AGAINST STRUCTURE");
    expect(svg).toContain("struct.bearing_length");
    expect(model.elements[SHOWCASE_PRECAST_BAY_IDS.tees[0]]?.kind).toBe("beam");
  });
});
