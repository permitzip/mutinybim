/**
 * @jest-environment node
 *
 * Showcase S-623: a soffit, a chimney, a chase and a stair's stringers the model doesn't draw, stated and measured
 * against the framing (IRC 2021 R302.11, R1003.18, R1003.19), and the closet under the stair (R302.7).
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, commandSchema, executeCommand, playCopy, sceneToSvg, sheetProof, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { fireBlockingOf } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { CONCEALED_SPACES_IDS as ids, CONCEALED_SPACES_SHEET, concealedSpacesValues } from "../src/seed/showcase-concealed-spaces";

const model = createShowcaseDemoModel("showcase-s623");
const run = (m: ModelState, ...cmds: Command[]): ModelState => withUpgradePolicy(() => true, () => cmds.reduce((acc, c) => {
  const r = executeCommand(acc, commandSchema.parse(c));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}, m));
const read = (m: ModelState) => withModelStatePacks(m, () => fireBlockingOf(m.elements, m.elements[ids.fireBlocking]!)!);
const lint = (m: ModelState) => withModelStatePacks(m, () => { const e = new LintEngine(); e.build(m, []); return e.check({ config: DEFAULT_LINT_CONFIG }); }).filter((f) => f.elementIds.includes(ids.fireBlocking));

describe("Showcase S-623: concealed spaces", () => {
  it("closes every space it states, each with its own kind of closure", () => {
    const r = read(model);
    expect(r.findings.filter((f) => f.severity !== "info").map((f) => f.message)).toEqual([]);
    expect(r.places.filter((p) => p.status === "blocked").map((p) => [p.kind, p.closure, p.spaces]).sort()).toEqual([["chase", "fireblocking", 1], ["chimney", "noncombustible", 1], ["soffit", "fireblocking", 8], ["stairs", "fireblocking", 4]]);
    // 28 in. square opening less a 24 in. square chimney: 208 sq in.
    expect(r.chimneyRings.map((c) => Math.round(c.areaMm2 / 645.16))).toEqual([208]);
    expect(lint(model)).toEqual([]);
  });
  it("lines the closet under its stair on the inside faces, and asks again when nothing is stated or its door goes", () => {
    const u = read(model).underStairs[0]!;
    expect(u).toMatchObject({ stair: ids.stair, applies: true, requiredIn: 0.5 });
    expect(u.faces.map((f) => [f.wall, f.faces, f.access]).sort()).toEqual([[ids.closet.end, "west", []], [ids.closet.side, "north", [ids.closet.door]], ["s623-closet-foot", "east", []], [ids.walls.north, "south", []]].sort());
    expect(u.covers.map((c) => [c.surface, c.problem])).toEqual([["walls", null], ["underside", null]]);
    const bare = run(model, { type: "set_element_values", elementIds: [ids.fireBlocking], values: concealedSpacesValues(24, false) } as Command);
    expect(read(bare).findings.filter((f) => f.severity !== "info").map((f) => f.code)).toEqual(["input-under_stair"]);
    expect(lint(bare).map((f) => f.rule)).toEqual(["struct.fire_blocking_review"]);
    const shut = run(model, { type: "delete_elements", ids: [ids.closet.door], policy: "disconnect" } as Command);
    expect(read(shut).findings.filter((f) => f.severity !== "info").map((f) => f.code)).toEqual(["access-lost"]);
  });
  it("prints areas in the model's own units", () => {
    const metric = run(model, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" } as Command);
    expect(sheetProof(metric, CONCEALED_SPACES_SHEET, { projectName: "T" }).findings.filter((f) => f.kind === "unit_leak" && f.source === "generated")).toEqual([]);
  });
  it("draws the chimney 2 in. larger, and the model check reports the framing inside its clearance", () => {
    const big = run(model, { type: "set_element_values", elementIds: [ids.fireBlocking], values: concealedSpacesValues(26) } as Command);
    expect(read(big).findings.filter((f) => f.severity !== "info").map((f) => f.code)).toEqual(["chimney-clearance"]);
    expect(lint(big).map((f) => [f.rule, f.severity])).toEqual([["struct.fire_blocking_review", "warning"]]);
  });
  it("prints clean on its sheet, and a guest's copy holds no statement", () => {
    expect(sheetProof(model, CONCEALED_SPACES_SHEET, { projectName: "Showcase" }).findings.map((f) => f.message)).toEqual([]);
    // No column is so narrow that its heading breaks inside a word.
    const svg = withModelStatePacks(model, () => sceneToSvg(buildSheetSceneFor(model, CONCEALED_SPACES_SHEET, { projectName: "Showcase" })));
    for (const head of ["PLACE", "SECTION", "CLOSED BY", "STATUS", "SPACES", "SURFACE", "WHERE", "COVERED BY"]) expect(svg).toContain(`>${head}<`);
    const guest = playCopy(model).model;
    expect(JSON.stringify(guest)).not.toMatch(/26 gauge sheet steel|under_stair/);
    // The guest still sees the blocks, and a refreshed copy follows the stair.
    const drawn = (m: ModelState) => JSON.parse(String((m.elements[ids.fireBlocking] as { values?: Record<string, unknown> }).values?.["struct.fire_blocks_drawn"] ?? "[]")) as number[][];
    expect(drawn(guest)).toHaveLength(12);
    const taller = run(model, { type: "set_element_values", elementIds: [ids.stair], values: { "architecture.risers": 20 } } as Command);
    expect(drawn(playCopy(taller).model)).not.toEqual(drawn(guest));
  });
});
