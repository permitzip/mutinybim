/**
 * @jest-environment node
 *
 * Showcase S-601 (#1226): a precast bay checked structure against structure.
 * The whole Showcase (its steel frame and the precast bay) reports no member
 * clash and no short seat; the S-202 ramp's spandrels (#1208), whose upper
 * support isn't modeled, warn under struct.beam_end_unsupported that they
 * bear on nothing there. The tees' 4 in. seats are measured: a project
 * minimum of 5 in. reports each of them at 4 in.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, sceneToSvg } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding, type LintConfig } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHOWCASE_PRECAST_BAY_IDS } from "../src/seed/showcase-precast-bearing";

const model = createShowcaseDemoModel("showcase-1226");

/** S-202's ramp (#1208) draws sloped framing only: the load path names its unsupported ends, and so does the free-end check. */
const RAMP_WARNINGS = [
  "SP-N bears on nothing at its end: no seat, no member it frames into, no column under it",
  "SP-S bears on nothing at its end: no seat, no member it frames into, no column under it",
];
const notRamp = (f: Finding) => !f.elementIds.some((id) => id.startsWith("ramp-"));
const STRUCTURE_RULES = new Set(["struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported"]);

function structure(config: Partial<LintConfig> = {}): Finding[] {
  return withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination", ...config } }).filter((f) => STRUCTURE_RULES.has(f.rule));
  });
}

describe("Showcase S-601: precast bearing and member coordination (#1226)", () => {
  it("the whole Showcase reports no structural member clash and no short or missing seat", () => {
    const found = structure();
    expect(found.filter(notRamp).map((f) => f.message)).toEqual([]);
    expect(found.map((f) => f.message).sort()).toEqual(RAMP_WARNINGS);
    // The free ends are warnings under their own rule id; struct.bearing_length (errors only) says nothing.
    expect(found.map((f) => [f.rule, f.severity])).toEqual(RAMP_WARNINGS.map(() => ["struct.beam_end_unsupported", "warning"]));
  });

  it("measures each tee's seat on its girder's ledge: 4 in.", () => {
    const found = structure({ rule_overrides: { "struct.bearing_length": { params: { min_bearing_in: 5 } } } }).filter(notRamp);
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
    expect(svg).toContain("struct.beam_end_unsupported");
    expect(model.elements[SHOWCASE_PRECAST_BAY_IDS.tees[0]]?.kind).toBe("beam");
  });
});
