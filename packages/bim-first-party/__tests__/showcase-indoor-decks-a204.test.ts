/**
 * @jest-environment node
 *
 * Showcase A-204: with its rooms placed, the envelope check reports the attic floor, the roof deck
 * under a canopy and the outside window, and leaves the deck and the doors
 * inside the tall hall alone. The Showcase saves no rooms there, and no
 * building schedule lists the strip.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, executeCommand, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { INDOOR_DECKS_FINDINGS, INDOOR_DECKS_GROUP, INDOOR_DECKS_IDS, INDOOR_DECKS_ROOMS, INDOOR_DECKS_SHEET } from "../src/seed/showcase-indoor-decks";
import { isShowcaseStudyGroup } from "../src/seed/showcase-takeoff";

const model = createShowcaseDemoModel("showcase-a204");
const strip = new Set<string>(Object.values(INDOOR_DECKS_IDS).flat());

describe("Showcase A-204: decks indoors, under an attic and outdoors", () => {
  const withRooms = INDOOR_DECKS_ROOMS.reduce<ModelState>((m, { id, ...room }) => {
    const r = executeCommand(m, { type: "place_space_in_walls", spaceId: id, levelId: "L1", ...room });
    if (!r.ok) throw new Error(r.error.message);
    return r.model;
  }, model);
  const found = withModelStatePacks(withRooms, () => {
    const engine = new LintEngine();
    engine.build(withRooms, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } });
  });

  it("reports the attic floor, the roof deck and the outside window, and nothing else on the strip", () => {
    const onStrip = found.filter((f) => f.rule === "envelope-missing-thermal-data" && f.elementIds.some((id) => strip.has(id)));
    expect(onStrip.map((f) => [f.rule, ...f.elementIds]).sort()).toEqual(INDOOR_DECKS_FINDINGS.map(([id]) => ["envelope-missing-thermal-data", id]).sort());
    for (const [id, says] of INDOOR_DECKS_FINDINGS) expect(onStrip.find((f) => (f.elementIds as readonly string[]).includes(id))?.message).toContain(says);
  });

  it("stays out of the building's schedules, and saves no rooms for its loads to count", () => {
    expect(INDOOR_DECKS_ROOMS.filter(({ id }) => id in model.elements)).toEqual([]);
    expect(isShowcaseStudyGroup(INDOOR_DECKS_GROUP)).toBe(true);
  });

  it("prints the three bays with no overlaps", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, INDOOR_DECKS_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("WHICH SLABS AND DOORS FACE THE OUTDOORS");
    expect(svg).toContain("ATTIC FLOOR AF-1");
    expect(sheetProof(model, INDOOR_DECKS_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0, collision: 0, viewport_overlap: 0, viewport_overhang: 0 });
  });
});
