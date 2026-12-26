/**
 * @jest-environment node
 *
 * Showcase S-622: a garage braced by portal frames beside its door and an alternate panel beside its side door
 * (IRC 2021 R602.10.6). The answer follows the walls: widen the door and the piers stop counting.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { commandSchema, executeCommand, playCopy, sheetProof, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { readWallBracingSettings, WALL_BRACING_PLAN_GRAPHICS, wallBracingOf, wallBracingSheetSpec, wallBracingValues, type PanelConstruction, type WallBracingLine } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { PORTAL_FRAMES_IDS as ids, PORTAL_FRAMES_SHEET } from "../src/seed/showcase-portal-frames";

const model = createShowcaseDemoModel("showcase-s622");
const run = (m: ModelState, ...cmds: Command[]): ModelState => withUpgradePolicy(() => true, () => cmds.reduce((acc, c) => {
  const r = executeCommand(acc, commandSchema.parse(c));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}, m));
const read = (m: ModelState) => withModelStatePacks(m, () => wallBracingOf(m.elements, m.elements[ids.bracing]!)!);
const line = (m: ModelState, id: string) => read(m).lines.find((l) => l.id === id)!;
/** The set again, with its lines changed. */
const restate = (change: (l: WallBracingLine) => WallBracingLine, basis: object = {}, built: (c: PanelConstruction) => PanelConstruction = (c) => c) => {
  const { settings: s } = readWallBracingSettings(model.elements[ids.bracing]!);
  const r = wallBracingValues({ basis: { ...s.basis!, ...basis }, stories: s.stories, lines: s.lines.map(change), constructions: s.constructions.map(built) });
  if ("refused" in r) throw new Error(r.refused);
  return run(model, { type: "set_element_values", elementIds: [ids.bracing], values: r.values } as Command);
};
const codes = (m: ModelState, id: string) => read(m).findings.filter((f) => f.line === id && f.severity === "error").map((f) => f.code);

describe("Showcase S-622: portal frames", () => {
  it("counts each 24 in. pier as 48 in. and each 36 in. alternate panel as 48 in.", () => {
    expect(line(model, "A").panels.map((p) => [Math.round(p.lengthMm / 25.4), Math.round(p.creditMm / 25.4), p.alternate?.leastIn])).toEqual([[24, 48, 16], [24, 48, 16]]);
    expect(line(model, "2").panels.map((p) => [Math.round(p.lengthMm / 25.4), Math.round(p.creditMm / 25.4), p.alternate?.leastIn])).toEqual([[36, 48, 32], [36, 48, 32]]);
    // Needed by hand: 4.5 ft x 0.74 (6 ft ridge) x 0.95 (9 ft story) = 3.16 ft, so the 4 ft least governs; 8 ft provided.
    expect(line(model, "A")).toMatchObject({ requiredFt: 4, governs: "minimum", providedFt: expect.closeTo(8, 6), status: "ok" });
    expect(read(model).findings.filter((f) => f.severity !== "info")).toEqual([]);
  });
  it("as ordinary panels the same piers count for nothing", () => {
    const m = restate((l) => (l.id === "A" ? { ...l, walls: [{ wall: ids.walls.front, method: "WSP" }] } : l));
    expect([line(m, "A").status, line(m, "A").providedFt]).toEqual(["short", 0]);
  });
  it("widening the door past what the strap was read for stops the piers counting, and the model check says so", () => {
    const wide = run(model, { type: "set_opening_size", elementIds: [ids.openings.garage], widthMm: 17 * 304.8 } as Command);
    expect(codes(wide, "A")).toEqual(["alternate-limit", "no-panels", "short"]);
    const found = withModelStatePacks(wide, () => { const e = new LintEngine(); e.build(wide, []); return e.check({ config: DEFAULT_LINT_CONFIG }); }).filter((f) => f.elementIds.includes(ids.bracing));
    expect(found.map((f) => f.message).join()).toMatch(/strap was read for an opening of 16/);
  });
  it("a pier stops counting when an item of its figure is short or not stated, and the model check names the item", () => {
    const shallow = restate((l) => l, {}, (c) => (c.header ? { ...c, header: { ...c.header, depthIn: 9.25 } } : c));
    expect(codes(shallow, "A")).toEqual(["panel-details", "no-panels", "short"]);
    expect(line(shallow, "A").panels.map((p) => [p.counted, p.standing.geometry, p.standing.detailing, p.standing.capacity])).toEqual([[false, "checked", "fails", "checked"], [false, "checked", "fails", "checked"]]);
    const unbolted = restate((l) => l, {}, ({ bolts: _b, ...c }) => c);
    expect([line(unbolted, "A").status, line(unbolted, "2").status, line(unbolted, "2").panels[0]!.standing.detailing]).toEqual(["short", "short", "not_verified"]);
    const found = withModelStatePacks(shallow, () => { const e = new LintEngine(); e.build(shallow, []); return e.check({ config: DEFAULT_LINT_CONFIG }); }).filter((f) => f.elementIds.includes(ids.bracing));
    expect(found.map((f) => f.message).join()).toMatch(/3 x 9.25 in/);
  });
  it("the front elevation draws each panel, its hold-downs, straps and bolt, and drops them when the pier stops counting", () => {
    const drawn = (m: ModelState) => withModelStatePacks(m, () => WALL_BRACING_PLAN_GRAPHICS.sectionGraphics!(m.elements[ids.bracing]!, { elements: m.elements, cutStart: line(m, "A").panels[0]!.a, axis: { x: 1, y: 0 }, look: { x: 0, y: 1 }, depthMm: 1200, detail: "medium" } as never) ?? []);
    const words = drawn(model).flatMap((g) => (g.graphic.form === "text" ? [g.graphic.text] : []));
    expect(words).toEqual(["PFH 2'-0\"", "HEADER 3 x 11.25 IN NET, OVER BOTH LEGS", "0.4375 IN SHEATHING, NAILS AT 3 IN", "STRAP 1500 LB, HOLD-DOWNS 3800 LB", "PFH 2'-0\""]);
    // Each: 4 outline, 2 hold-downs of 2 lines, 2 straps, 1 bolt of 2 lines, and the label. Then the header and its 3 lines of words, once.
    expect(drawn(model)).toHaveLength(2 * 13 + 4);
    expect(drawn(restate((l) => l, {}, ({ bolts: _b, ...c }) => c))).toEqual([]);
  });
  it("counts a length once when a wall is listed for two methods", () => {
    const abw = { holdDown: { needLb: 1900, wallFt: 9, haveLb: 2400, source: "test" } };
    const two = (from: number) => restate((l) => (l.id === "2" ? { ...l, walls: [{ wall: ids.walls.right, method: "ABW", construction: "ALTERNATE", panels: [{ from: 0, to: 3 }], alternate: abw }, { wall: ids.walls.right, method: "WSP", panels: [{ from, to: 22 }] }] } : l));
    expect(codes(two(14), "2")).toEqual([]);
    expect(line(two(14), "2").providedFt).toBeCloseTo(12, 6);
    const over = restate((l) => (l.id === "1" ? { ...l, walls: [{ wall: ids.walls.left, method: "WSP", panels: [{ from: 0, to: 10 }, { from: 8, to: 22 }] }] } : l));
    expect(codes(over, "1")).toEqual(["panel-overlap", "end-distance"]);
    expect(line(over, "1").providedFt).toBeCloseTo(10, 6);
  });
  it("in SDC D a portal frame with hold-downs or an alternate panel may stand back from the corner; continuous sheathing says how its ends are built", () => {
    const d = { seismic: { sdc: "D1", source: "test" }, dead: { wallPsf: 10, roofPsf: 15, source: "test" } };
    const seismic = { ft: 4, lineLengthFt: 22, source: "test" };
    const back = restate((l) => ({ ...l, seismic, ...(l.id === "1" ? { walls: [{ wall: ids.walls.left, method: "ABW", construction: "ALTERNATE", panels: [{ from: 2, to: 5 }, { from: 17, to: 20 }], alternate: { holdDown: { needLb: 1900, wallFt: 9, haveLb: 2400, source: "test" } } }] } : {}) }), d);
    expect(codes(back, "1")).toEqual([]);
    const plain = restate((l) => ({ ...l, seismic, ...(l.id === "1" ? { walls: [{ wall: ids.walls.left, method: "WSP", panels: [{ from: 2, to: 7 }, { from: 15, to: 20 }] }] } : {}) }), d);
    expect(codes(plain, "1")).toEqual(["end-panel", "end-panel"]);
    const cs = restate((l) => (l.id === "A" ? { ...l, walls: [{ ...l.walls[0]!, method: "CS-PF" }] } : l));
    expect(read(cs).findings.filter((f) => f.line === "A" && f.severity === "warning").map((f) => f.code)).toEqual(["continuous-ends"]);
  });
  it("prints clean on its sheet, with needed and stated forces, and a guest's copy keeps none of them", () => {
    const spec = withModelStatePacks(model, () => wallBracingSheetSpec(model, { subjectId: ids.bracing } as never));
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.sections?.find((s) => /R602.10.6/.test(s.title))?.rows[0]).toEqual(["A", "PFH", "2'-0\"", "1'-4\"", "16'-0\"", "8'-0\"", "3500 needed, 3800 stated", "1100 needed, 1500 stated", "4'-0\""]);
    expect(spec.sections?.find((s) => /What is known/.test(s.title))?.rows.map((r) => r.slice(0, 6))).toEqual([["A", "PFH", "2", "checked", "checked", "checked"], ["2", "ABW", "2", "checked", "checked", "checked"]]);
    expect(spec.sections?.find((s) => /construction against/.test(s.title))?.rows.every((r) => r.at(-1) === "OK")).toBe(true);
    const proof = sheetProof(model, PORTAL_FRAMES_SHEET, { projectName: "Showcase" });
    expect(proof.findings.map((f) => f.message)).toEqual([]);
    const guest = playCopy(model).model;
    expect(JSON.stringify(guest)).not.toMatch(/needLb|headerGridIn|8d common/);
  });
});
