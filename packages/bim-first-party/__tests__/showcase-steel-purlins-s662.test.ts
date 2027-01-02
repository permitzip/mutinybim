/**
 * @jest-environment node
 *
 * Showcase S-662: Z purlins lapped over frames, others on simple spans, and Z girts on a wall. What reaches the
 * frames is held to a hand count, the lapped lines stay provisional, and a guest gets the steel without its loads.
 */
import { buildSheetSceneFor, playCopy, sheetProof, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { cfsPurlinsOf, cfsPurlinValues, type CfsPurlinSettingsInput } from "@permitzip/bim-pack-structural";
import { blocksOver, GUEST_STUDY, guestStudy } from "../testing/showcase";
import { STEEL_PURLIN_GROUP, STEEL_PURLIN_SETS, STEEL_PURLIN_SHEET, STEEL_PURLINS } from "../src/seed/showcase-steel-purlins";

const model = guestStudy("showcase-s662", STEEL_PURLIN_GROUP);
const el = (m: ModelState, id: string): BimElement => { const e = m.elements[id]; if (!e) throw new Error(`${id} missing`); return e; };
const read = (id: string) => withModelStatePacks(model, () => cfsPurlinsOf(model.elements, el(model, id), "imperial"))!;
const { shed, canopy } = STEEL_PURLINS;

describe("Showcase S-662", () => {
  it("lays out each set. The simple spans pass every check, and the lapped ones stay open at their laps alone", () => {
    for (const [id, lines, spans] of [[shed.purlins, 7, 3], [canopy.purlins, 5, 1], [shed.girts, 3, 3]] as const) {
      const r = read(id);
      const lapped = id !== canopy.purlins;
      expect([id, r.provisional]).toEqual([id, lapped]);
      // Suction off some spans governs the girts, and roof live load the purlins.
      const governs = r.rows.map((x) => x.result!.checks.reduce((a, b) => ((b.ratio ?? 0) > (a.ratio ?? 0) ? b : a)).combination);
      for (const c of governs) expect([id, c]).toEqual([id, id === shed.girts ? expect.stringMatching(/Wu, wind off some spans$/) : "D + Lr"]);
      expect([id, r.complete, r.engineering, r.unresolved.length > 0]).toEqual([id, true, lapped ? "open" : "complete", lapped]);
      for (const x of r.rows) expect(x.result?.checks.filter((c) => c.status !== "ok").map((c) => c.key)).toEqual(lapped ? ["lap_stiffness", "lap_holes"] : []);
      expect(r.lines).toHaveLength(lines); expect(r.lines.every((x) => x.spansMm.length === spans)).toBe(true);
      const worst = Math.max(...r.rows.map((x) => x.result?.worst ?? NaN));
      expect(worst).toBeGreaterThan(0.4); expect(worst).toBeLessThanOrEqual(1);
    }
  });

  it("puts on the frames what a hand count does", () => {
    const sum = (id: string, c: "Lr" | "Wu" | "W") => read(id).supportLoads.reduce((n, s) => n + (s.cases[c] ?? 0), 0);
    // Square to a roof of 1 in 12: live on plan twice through the slope's cosine, suction on the surface. Each roof runs 6 in past its end frames: 76 ft and 21 ft, with a 1 ft eave.
    const cos = 12 / Math.hypot(12, 1);
    expect(sum(shed.purlins, "Lr")).toBeCloseTo(16 * 31 * 76 * cos, -1); expect(sum(shed.purlins, "Wu")).toBeCloseTo(-18 * (31 / cos) * 76, -1);
    expect(sum(canopy.purlins, "Lr")).toBeCloseTo(16 * 21 * 21 * cos, -1); expect(sum(canopy.purlins, "Wu")).toBeCloseTo(-18 * (21 / cos) * 21, -1);
  });

  it("prints cleanly, with the laps, what holds the steel and what is checked elsewhere", () => {
    expect(sheetProof(model, STEEL_PURLIN_SHEET, { projectName: "Showcase" }).findings.map((f) => `${f.kind}: ${f.message}`)).toEqual([]);
    expect(blocksOver(model, STEEL_PURLIN_SHEET)).toEqual([]);
    const drawn = JSON.stringify(withModelStatePacks(model, () => buildSheetSceneFor(model, STEEL_PURLIN_SHEET, { projectName: "Showcase" }))).toUpperCase();
    const words = [...drawn.matchAll(/"TEXT":"([^"]*)"/g)].map((m) => m[1]).join(" ");
    for (const said of ["PROVISIONAL, LAPS NOT PROVEN", "EVERY CHECK WORKED OUT", "PROVISIONAL: HOW STIFF THE LAPS ARE", "BOLT HOLES AT THE LAPS", "WIND OFF SOME SPANS", "CAN'T BE WHILE ITS LAPS ARE PROVISIONAL", "IN EVERY MIX", "LAPPED, 2'-0", "SIMPLE SPANS", "8Z2.75X085", "CHECKED ELSEWHERE", "I6.4.1", "WIND LIFTING", "CUT LIST"]) expect(words).toContain(said);
    // Other buildings' levels have no place in this shed's section.
    expect(words).toContain("LEVEL 1"); expect(words).not.toMatch(/LEVEL 2|L1 CEILING/);
  });

  const mine = new Set<string>(Object.keys(model.elements).filter((k) => k.startsWith("s662-")));
  const few = { ...model, connections: [], elements: Object.fromEntries(Object.entries(model.elements).filter(([k, e]) => mine.has(k) || e.kind === "level" || e.kind === "determination")) } as ModelState;
  const lint = (m: ModelState) => withModelStatePacks(m, () => { const e = new LintEngine(); e.build(m, []); return e.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.elementIds.some((id) => mine.has(id))); });
  const rules = (m: ModelState) => [...new Set(lint(m).filter((f) => f.rule.startsWith("struct.cfs_purlin")).map((f) => `${f.severity} ${f.rule}`))];
  const changed = (id: string, input: Partial<CfsPurlinSettingsInput>): ModelState => {
    const out = cfsPurlinValues({ ...STEEL_PURLIN_SETS[id]!, ...input });
    if ("refused" in out) throw new Error(out.refused);
    return { ...few, elements: { ...few.elements, [id]: { ...el(few, id), values: Object.fromEntries(Object.entries(out.values).filter(([, v]) => v !== null)) } as BimElement } };
  };

  it("raises no error in the model check, and a warning for the lapped sets alone", () => {
    expect(lint(few).filter((f) => f.severity === "error").map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
    const own = lint(few).filter((f) => f.rule.startsWith("struct.cfs_purlin"));
    expect(new Set(own.map((f) => `${f.severity} ${f.rule} ${f.elementIds[0]}`))).toEqual(new Set([shed.purlins, shed.girts].map((id) => `warning struct.cfs_purlin_review ${id}`)));
    for (const f of own) expect(f.message).toMatch(/PROVISIONAL/);
  });

  it("is found when it can't be framed, is over its strength, or is left open", () => {
    const [set, design] = [STEEL_PURLIN_SETS[shed.purlins]!, STEEL_PURLIN_SETS[shed.purlins]!.design!];
    expect(rules(changed(shed.purlins, { layout: { ...set.layout, supports: ["s662-roof-frame-1", "s662-canopy-frame-1"] } }))).toContain("error struct.cfs_purlin_inputs");
    expect(rules(changed(shed.purlins, { design: { ...design, loads: { ...design.loads, roofLivePsf: 60 } } }))).toContain("error struct.cfs_purlin_inputs");
    expect(rules(changed(shed.purlins, { layout: { ...set.layout, joints: { ...(set.layout.joints as { leftFt: number }), leftFt: 0.75 } as never } }))).toContain("warning struct.cfs_purlin_review");
    expect(rules(changed(shed.purlins, { design: { ...design, support: { ...design.support as object, upLb: undefined } as never } }))).toEqual(["warning struct.cfs_purlin_review"]);
  });

  it("gives a guest the drawn steel, and none of the loads, evidence or strengths", () => {
    const hidden = withModelStatePacks(model, () => playCopy(model).model);
    const sets = Object.keys(STEEL_PURLIN_SETS);
    for (const id of sets) expect(hidden.elements[id]).toBeUndefined();
    const guest = withModelStatePacks(model, () => playCopy(model, GUEST_STUDY).model);
    expect(JSON.stringify(sets.map((id) => guest.elements[id] ?? null))).not.toMatch(/Synthetic|[pP]sf|restraint|sidewaysPlf|heldBy|upLb|anchorage|fyKsi|bolt/);
    withModelStatePacks(guest, () => { for (const id of sets) { const r = cfsPurlinsOf(guest.elements, el(guest, id), "imperial")!; expect(r.lines.length).toBeGreaterThan(2); expect(r.rows.flatMap((x) => x.result?.checks ?? [])).toEqual([]); } });
  });
});
