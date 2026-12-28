/**
 * @jest-environment node
 *
 * The keys a structural plan prints, and how a column finds its footing.
 */
import type { BimElement, ModelState, PlanGraphic, PlanGraphicsContext } from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, PackSet, withPackSet } from "@permitzip/bim-pack";
import { FOOTING_OUTLINE_KEY, FOOTING_STEPS_KEY, outlineText, stepsText } from "../src/footing-outline";
import { footingCandidates, footingFor } from "../src/foundation-annotation";
import { beamPlanKey, columnPlanKey, foundationPlanKey, slabPlanKey } from "../src/plan-keys";
import { frameSupportsOf } from "../src/frame";
import { FT, twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);

const patch = (m: ModelState, id: string, change: Record<string, unknown>): ModelState => ({ ...m, elements: { ...m.elements, [id]: { ...(m.elements[id] as object), ...change } as unknown as BimElement } });
const withValues = (m: ModelState, id: string, values: Record<string, unknown>): ModelState => {
  const e = m.elements[id] as BimElement;
  return patch(m, id, { values: { ...("values" in e ? e.values : {}), ...values } });
};
const ctxOf = (m: ModelState, over: Record<string, unknown> = {}): PlanGraphicsContext => ({ elements: m.elements, scale: 50, levelId: "L1", detail: "medium", unitSystem: "imperial", discipline: "structure", connectedTo: () => null, ...over }) as unknown as PlanGraphicsContext;
type Key = (el: BimElement, ctx: PlanGraphicsContext) => readonly PlanGraphic[] | null;
const key = (face: Key, m: ModelState, id: string, over?: Record<string, unknown>) => inPack(() => face(m.elements[id] as BimElement, ctxOf(m, over)));
const words = (g: readonly PlanGraphic[] | null) => g && g.flatMap((x) => (x.form === "tag_place" ? [x.text] : []));

describe("column to footing", () => {
  const m0 = twoBayFrame() as ModelState;

  it("finds the one footing under the column by the load path's own test, and says how", () => {
    inPack(() => {
      expect(footingFor(m0, m0.elements["C1A"] as BimElement)).toEqual({ kind: "ok", footingId: "F1A", how: "geometry" });
    });
  });

  it("a column with nothing under it has no footing: none, not a nearby one", () => {
    const m = twoBayFrame({ withoutFooting: "C2B" }) as ModelState;
    inPack(() => expect(footingFor(m, m.elements["C2B"] as BimElement)).toEqual({ kind: "none" }));
  });

  it("checks the actual L footprint", () => {
    const l = [{ x: -FT, y: -FT }, { x: 5 * FT, y: -FT }, { x: 5 * FT, y: FT },
      { x: FT, y: FT }, { x: FT, y: 3 * FT }, { x: -FT, y: 3 * FT }];
    const m = withValues(m0, "F1A", { [FOOTING_OUTLINE_KEY]: outlineText(l), [FOOTING_STEPS_KEY]: stepsText([
      { thicknessMm: FT, outlines: [l] },
      { thicknessMm: 2 * FT, outlines: [[l[0]!, l[1]!, l[2]!, { x: -FT, y: FT }]] },
    ]) });
    inPack(() => {
      const col = m.elements.C1A as BimElement;
      expect(footingFor(m, col)).toMatchObject({ kind: "ok", footingId: "F1A" });
      const notch = patch(m, "C1A", { position: { x: 2 * FT, y: 2 * FT } });
      expect(footingCandidates(notch, "C1A")).toEqual([]);
    });
  });

  it("flags a named component that is no longer a footing", () => {
    const m = withValues(patch(m0, "F1A", { category: "casework", classId: undefined }), "C1A", { "struct.footing": "F1A" });
    inPack(() => expect(footingFor(m, m.elements.C1A as BimElement)).toEqual({ kind: "named_missing", name: "F1A" }));
  });

  it("two footings under a column is ambiguous until the engineer names one", () => {
    const f = m0.elements["F1A"] as BimElement & { position: { x: number; y: number } };
    const extra = { ...(f as object), id: "F1A-2", values: { mark: "F9" } } as unknown as BimElement;
    const m = { ...m0, elements: { ...m0.elements, "F1A-2": extra } } as ModelState;
    inPack(() => {
      expect(footingCandidates(m, "C1A").map((x) => x.id).sort()).toEqual(["F1A", "F1A-2"]);
      expect(footingFor(m, m.elements["C1A"] as BimElement)).toEqual({ kind: "ambiguous", candidateIds: expect.arrayContaining(["F1A", "F1A-2"]) });
      const named = withValues(m, "C1A", { "struct.footing": "F1A-2" });
      expect(footingFor(named, named.elements["C1A"] as BimElement)).toEqual({ kind: "ok", footingId: "F1A-2", how: "named" });
      const gone = withValues(m, "C1A", { "struct.footing": "F-missing" });
      expect(footingFor(gone, gone.elements["C1A"] as BimElement)).toEqual({ kind: "named_missing", name: "F-missing" });
    });
  });
});

describe("column key", () => {
  const m0 = twoBayFrame() as ModelState;

  it("is the section alone, then the base plate with its comment under it; never the column's mark", () => {
    expect(words(key(columnPlanKey, m0, "C1A"))).toEqual(["W8X31"]);
    const m = withValues(m0, "C1A", { "struct.base_plate": "BP9", "struct.base_plate_size": `PL 14"x14"x1"`, "struct.grade_note": "65 KSI" });
    expect(words(key(columnPlanKey, m, "C1A"))).toEqual(["W8X31", "BP9 - 65 KSI"]);
    expect(words(key(columnPlanKey, withValues(m0, "C1A", { "struct.base_plate": "  ", "struct.grade_note": "" }), "C1A"))).toEqual(["W8X31"]);
  });

  it("prints only on the plan where the column starts", () => {
    expect(words(key(columnPlanKey, m0, "C1A", { levelId: "L2" }))).toEqual([]);
  });

  it("a column carrying on from the same section below is not keyed again; a new section is", () => {
    const base = m0.elements.C1A as BimElement;
    const top = inPack(() => frameSupportsOf(m0).columnById.get("C1A")!.topZMm);
    const upper = { ...base, id: "C1A-up", topLevelId: undefined, height: 3000, placement: { ...(base as { placement: object }).placement, offsetMm: top - inPack(() => frameSupportsOf(m0).columnById.get("C1A")!.baseZMm) } } as unknown as BimElement;
    const m = { ...m0, elements: { ...m0.elements, "C1A-up": upper } } as ModelState;
    expect(words(key(columnPlanKey, m, "C1A-up"))).toEqual([]);
    expect(words(key(columnPlanKey, withValues(m, "C1A-up", { "struct.section": "W10X33" }), "C1A-up"))).toEqual(["W10X33"]);
  });
});

describe("footing key", () => {
  const m0 = twoBayFrame() as ModelState;

  it("leads from the footing's edge, not the column, to its mark over its top elevation", () => {
    const g = key(foundationPlanKey, m0, "F1A");
    expect(words(g)?.[1]).toBe(`0'-0"`);
    const f = m0.elements.F1A as Extract<BimElement, { kind: "component" }>;
    const leader = g?.find((x) => x.form === "line");
    if (leader?.form !== "line") throw new Error("no leader");
    expect(leader.a.y).toBeCloseTo(f.position.y + f.size.y / 2, 3);
    expect(leader.b.y).toBeGreaterThan(leader.a.y);
  });
});

describe("beam key", () => {
  const m0 = twoBayFrame() as ModelState;
  const id = Object.values(m0.elements).find((e) => e.kind === "beam")!.id;
  const section = words(key(beamPlanKey, m0, id))![0]!;

  it("drops every part that has no value", () => {
    expect(section).toMatch(/^W\d+X\d+$/);
  });

  it("prints reactions, studs, camber and the grade in their places", () => {
    const m = withValues(m0, id, { "struct.reaction_start": 15 * 4448.2216152605, "struct.reaction_end": 12.5 * 4448.2216152605, "struct.stud_count": 20, "struct.camber": 19.05, "units:struct.camber": "mm", "struct.grade_note": "65 KSI" });
    const w = words(key(beamPlanKey, m, id))!;
    expect(w[0]).toBe(`${section} (20) C=3/4"`);
    expect(w[1]).toContain("[65 KSI]");
    expect(w.slice(2)).toEqual(["15K", "12.5K"]);
  });
});

describe("slab key", () => {
  const slab = (id: string, extra: object) => ({ id, kind: "slab", version: 0, authoredRev: {}, thickness: 203.2, outline: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 9000 }, { x: 0, y: 9000 }], placement: { kind: "area", levelId: "L1", offsetMm: 0, spanDirectionDeg: 90 }, ...extra }) as unknown as BimElement;
  const m0 = twoBayFrame() as ModelState;
  const m = { ...m0, elements: { ...m0.elements, S: slab("S", { values: { "material.id": "architecture.concrete_slab" } }), D: slab("D", { classId: "struct.roof_deck", values: {} }) } } as ModelState;

  it("a slab's top of concrete is over its note, on structural plans only", () => {
    expect(words(key(slabPlanKey, m, "S"))).toEqual([`TOSC EL = 0'-0"`, expect.stringContaining(`8" CONC SLAB`)]);
    expect(key(slabPlanKey, m, "S", { discipline: "architecture" })).toBeNull();
  });

  it("a deck's note points at a circle lined the way it spans, with no arrow or load text", () => {
    const g = key(slabPlanKey, m, "D")!;
    expect(g.filter((x) => x.form === "arc")).toHaveLength(1);
    const lines = g.filter((x) => x.form === "line");
    expect(lines).toHaveLength(10);
    for (const l of lines) if (l.form === "line") expect(l.a.x).toBeCloseTo(l.b.x, 6);
    expect(words(g)?.join(" ")).not.toMatch(/PSF/);
  });
});
