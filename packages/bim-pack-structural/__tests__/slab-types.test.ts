/**
 * @jest-environment node
 *
 * Slab types: one set of slab data read by the direct note, the type key, the
 * legend and the concrete quantities. Thickness and reinforcement belong to
 * the type; the top-of-structural-concrete elevation belongs to each slab;
 * reinforcement is only what was entered; the annotation style never changes
 * a quantity.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { buildRowSet } from "@permitzip/bim-kernel/schedules";
import { PackSet, withModelStatePacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK } from "@permitzip/bim-pack-architecture";
import { STRUCTURAL_PACK } from "../src/pack";
import { evaluateScheduleV2, fieldProviderRegistry, tagLines, type ModelState, type Slab, type TagSpec } from "@permitzip/bim-kernel";
import { Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { slabLegendSchedule, slabNoteText, slabQuantitySchedule, slabReinforcementText, slabToscText, SLAB_TAG_LINES, SLAB_TYPE_KEYS as K } from "../src/slab-types";

installFirstPartyAddOns();

const FT = 304.8;
const IN = 25.4;
const rect = (x: number, y: number, w: number, d: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d }];

function types(m: Log) {
  m.ok({ type: "create_element_type", typeId: "t-s1", name: "S1", forKinds: ["slab"], size: { thicknessMm: 5 * IN }, values: { [K.mark]: "S1", [K.rebarSize]: "#4", [K.rebarSpacingMm]: 12 * IN, [K.rebarDirection]: "EW", [K.rebarLayer]: "top", [K.notes]: "TYPICAL SLAB" } });
  m.ok({ type: "create_element_type", typeId: "t-s2", name: "S2", forKinds: ["slab"], size: { thicknessMm: 8 * IN }, values: { [K.mark]: "S2", [K.rebarSize]: "#5", [K.rebarSpacingMm]: 12 * IN, [K.rebarDirection]: "EW", [K.rebarLayer]: "both", [K.notes]: "ON PREPARED SUBGRADE" } });
}
function slab(m: Log, id: string, outline: ReturnType<typeof rect>, typeId?: string, offsetMm = 0, extra: Record<string, string | number | boolean> = {}) {
  m.ok({ type: "create_element", elementId: id, kind: "slab", levelId: "L1", placement: { kind: "area", outline }, ...(typeId ? { typeId } : { size: { thicknessMm: 6 * IN } }), values: { "material.id": "architecture.concrete_slab", ...extra } });
  // The described face is the top; its height above the level is the slab's own, not its type's.
  m.ok({ type: "set_element_placement", elementId: id, placement: { kind: "area", levelId: "L1", outline, offsetMm, vertical: "top" } });
}
const get = (m: ModelState, id: string): Slab => {
  const el = m.elements[id];
  if (el?.kind !== "slab") throw new Error(`${id} is not a slab`);
  return el;
};
function fixture(): Log {
  const m = twoLevels("slab-types");
  // Level 1 sits at 0; raise it to 100 ft so TOSC reads as in a drawing.
  m.ok({ type: "update_level", levelId: "L1", elevationMm: 100 * FT });
  types(m);
  slab(m, "a", rect(0, 0, 10 * FT, 10 * FT), "t-s1");
  slab(m, "b", rect(20 * FT, 0, 10 * FT, 10 * FT), "t-s1", -6 * IN);
  slab(m, "c", rect(40 * FT, 0, 10 * FT, 20 * FT), "t-s2");
  slab(m, "d", rect(60 * FT, 0, 10 * FT, 10 * FT));
  return m;
}
const note = (m: Log, id: string) => withModelStatePacks(m.head, () => slabNoteText(m.head.elements, get(m.head, id), "imperial"));

describe("slab type text", () => {
  it("writes the direct note the way a structural note reads, from the slab and its type", () => {
    const m = fixture();
    expect(note(m, "c")).toBe('8" CONC SLAB REINF WITH #5 AT 12" OC EW TOP AND BOT ON PREPARED SUBGRADE.');
    expect(slabToscText(m.head.elements, get(m.head, "c"), "imperial")).toBe("TOSC EL = 100'-0\"");
  });

  it("writes the legend's reinforcement with @ and TOP & BOT", () => {
    const m = fixture();
    expect(slabReinforcementText(m.head.elements, get(m.head, "c"), "imperial", "legend")).toBe('#5 @ 12" OC EW TOP & BOT');
    expect(slabReinforcementText(m.head.elements, get(m.head, "a"), "imperial", "legend")).toBe('#4 @ 12" OC EW TOP');
  });

  it("invents no reinforcement: a type with a bar size and no spacing prints none", () => {
    const m = fixture();
    m.ok({ type: "create_element_type", typeId: "t-s3", name: "S3", forKinds: ["slab"], size: { thicknessMm: 6 * IN }, values: { [K.mark]: "S3", [K.rebarSize]: "#4" } });
    slab(m, "e", rect(80 * FT, 0, 5 * FT, 5 * FT), "t-s3");
    expect(slabReinforcementText(m.head.elements, get(m.head, "e"), "imperial", "legend")).toBeNull();
    expect(note(m, "e")).toBe('6" CONC SLAB.');
    expect(note(m, "d")).toBe('6" CONC SLAB.');
  });

  it("two slabs of one type keep their own elevations", () => {
    const m = fixture();
    expect(slabToscText(m.head.elements, get(m.head, "a"), "imperial")).toBe("TOSC EL = 100'-0\"");
    expect(slabToscText(m.head.elements, get(m.head, "b"), "imperial")).toBe("TOSC EL = 99'-6\"");
    expect(Object.values(m.head.elements).filter((e) => e.kind === "element_type")).toHaveLength(2);
  });

  it("reads metric for a metric project and says nothing for a sloped slab's elevation", () => {
    const m = fixture();
    expect(slabNoteText(m.head.elements, get(m.head, "c"), "metric")).toBe("203 mm CONC SLAB REINF WITH #5 AT 305 mm OC EW TOP AND BOT ON PREPARED SUBGRADE.");
    m.ok({ type: "set_element_placement", elementId: "c", placement: { kind: "area", levelId: "L1", outline: rect(40 * FT, 0, 10 * FT, 20 * FT), offsetMm: 0, vertical: "top", slope: { directionDeg: 0, rise: 0.02 } } });
    expect(slabToscText(m.head.elements, get(m.head, "c"), "imperial")).toBeNull();
  });
});

describe("slab tags: one style, two annotation choices", () => {
  const tagOf = (m: Log, id: string): string[] | null => {
    if (!m.head.elements["ts-slab"]) withPackSet(PackSet.create([ARCHITECTURE_PACK, STRUCTURAL_PACK]), () => m.ok({ type: "create_tag_style", styleId: "ts-slab", name: "Slab", lines: [...SLAB_TAG_LINES], leader: true }));
    const spec: TagSpec = { elementId: id, template: "auto", leader: true, styleId: "ts-slab" };
    return withModelStatePacks(m.head, () => tagLines(m.head, spec));
  };

  it("retains fractional depressions and falls back to a direct note if there is no type key", () => {
    const m = fixture();
    m.ok({ type: "set_element_values", elementIds: ["d"], values: { [K.annotation]: "mark" } });
    m.ok({ type: "set_element_placement", elementId: "d", placement: { kind: "area", levelId: "L1", outline: rect(60 * FT, 0, 10 * FT, 10 * FT), offsetMm: -IN / 4, vertical: "top" } });
    expect(tagOf(m, "d")).toEqual(["TOSC EL = 99'-11 3/4\"", '6" CONC SLAB.']);
  });

  it("defaults to the direct note: TOSC line, the sentence, and no type key", () => {
    const m = fixture();
    expect(tagOf(m, "c")).toEqual(["TOSC EL = 100'-0\"", '8" CONC SLAB REINF WITH #5 AT 12" OC EW TOP AND BOT ON PREPARED SUBGRADE.']);
  });

  it("a slab set to the type key shows only its mark, never the note beside it; its neighbour still shows the note", () => {
    const m = fixture();
    m.ok({ type: "set_element_values", elementIds: ["a"], values: { [K.annotation]: "mark" } });
    expect(tagOf(m, "a")).toEqual(["S1"]);
    expect(tagOf(m, "b")?.[0]).toBe("TOSC EL = 99'-6\"");
  });

  it("a type set to the key makes all its slabs show the key, and one slab can override back to the note", () => {
    const m = fixture();
    m.ok({ type: "set_element_values", elementIds: ["t-s1"], values: { [K.annotation]: "mark" } });
    expect(tagOf(m, "a")).toEqual(["S1"]);
    m.ok({ type: "set_element_values", elementIds: ["b"], values: { [K.annotation]: "note" } });
    expect(tagOf(m, "b")?.length).toBeGreaterThan(1);
  });

  it("a custom instruction is added after the model-linked lines and survives a type change", () => {
    const m = fixture();
    m.ok({ type: "set_element_values", elementIds: ["c"], values: { [K.customNote]: "verify at slab depression" } });
    expect(tagOf(m, "c")?.at(-1)).toBe("VERIFY AT SLAB DEPRESSION");
    m.ok({ type: "set_element_type", elementIds: ["c"], typeId: "t-s1" });
    const lines = tagOf(m, "c");
    expect(lines?.[1]).toBe('5" CONC SLAB REINF WITH #4 AT 12" OC EW TOP TYPICAL SLAB.');
    expect(lines?.at(-1)).toBe("VERIFY AT SLAB DEPRESSION");
  });

  it("follows the type: change its reinforcement and the note and the key follow", () => {
    const m = fixture();
    m.ok({ type: "set_element_values", elementIds: ["t-s2"], values: { [K.rebarSize]: "#6" } });
    expect(tagOf(m, "c")?.[1]).toContain("#6 AT 12");
  });
});

describe("slab legend and quantities", () => {
  const rows = (m: Log, def: ReturnType<typeof slabLegendSchedule>) =>
    withModelStatePacks(m.head, () => {
      const set = buildRowSet(m.head, def, { viewId: "v", revision: m.head.revision, registry: fieldProviderRegistry() });
      return { set, result: evaluateScheduleV2(set, def) };
    });
  const col = (r: ReturnType<typeof rows>, id: string) => r.set.values.get(id);

  it("the legend has one row per type, however many slabs, and leaves untyped slabs out", () => {
    const m = fixture();
    const r = rows(m, slabLegendSchedule());
    expect(r.result.elementIds.map((ids) => [...ids].sort())).toEqual([["a", "b"], ["c"]]);
    const marks = col(r, "mark");
    const text = (v: unknown) => JSON.stringify(v);
    expect(text(marks)).toContain("S1");
    expect(text(marks)).toContain("S2");
    expect(text(marks)).not.toContain("NO TYPE");
  });

  it("the legend can be limited to one group of slabs", () => {
    const m = fixture();
    m.ok({ type: "create_group", groupId: "g", name: "Plan", description: "", defaultVisibility: "show" });
    m.ok({ type: "assign_elements_to_group", ids: ["c"], groupId: "g" });
    expect(rows(m, slabLegendSchedule({ groupId: "g" })).result.elementIds).toEqual([["c"]]);
  });

  it("quantities add up per type, keep a NO TYPE row and a project total", () => {
    const m = fixture();
    const r = rows(m, slabQuantitySchedule());
    const sets = r.result.elementIds.map((ids) => [...ids].sort());
    expect(sets.slice(0, 3)).toEqual([["d"], ["a", "b"], ["c"]]);
    const area = col(r, "qto.area");
    if (area?.type !== "quantity") throw new Error("no area column");
    const SQFT_M2 = 0.09290304;
    // A and B are 100 sq ft each, C is 200, D is 100: S1 = 200, S2 = 200, NO TYPE = 100, total 500.
    const sqft = (ids: readonly string[]) => Math.round(ids.reduce((s, id) => s + (area.values[r.set.elementIds.indexOf(id)] ?? 0), 0) / SQFT_M2);
    expect(Object.fromEntries(r.result.elementIds.filter((ids) => ids.length > 0).map((ids) => [[...ids].sort().join("+"), sqft(ids)]))).toEqual({ "a+b": 200, c: 200, d: 100 });
    expect(sqft(r.result.elementIds.flat())).toBe(500);
  });

  it("does not take off timber or a layered assembly as solid concrete", () => {
    const m = fixture();
    m.ok({ type: "set_element_values", elementIds: ["a"], values: { "material.id": "architecture.wood_oak" } });
    m.ok({ type: "set_element_values", elementIds: ["c"], values: { "material.layer_set": "custom-floor" } });
    expect(note(m, "a")).not.toContain("CONC");
    expect(slabToscText(m.head.elements, get(m.head, "a"), "imperial")).toBeNull();
    expect(rows(m, slabQuantitySchedule()).result.elementIds.flat().sort()).toEqual(["b", "d"]);
  });

  it("deducts the opening from both area and volume and formats in the model's units", () => {
    const m = fixture();
    m.ok({ type: "set_element_placement", elementId: "a", placement: { kind: "area", levelId: "L1", outline: rect(0, 0, 10 * FT, 10 * FT), holes: [rect(FT, FT, 2 * FT, 3 * FT)], offsetMm: 0, vertical: "top" } });
    const def = slabQuantitySchedule();
    const r = rows(m, def);
    const area = col(r, "qto.area");
    const volume = col(r, "qto.volume");
    if (area?.type !== "quantity" || volume?.type !== "quantity") throw new Error("Missing slab quantities");
    // The grouped S1 row includes b (100 ft²) and a (100 minus the 6 ft² opening).
    const index = r.set.elementIds.indexOf("a");
    expect(area.values[index]).toBeCloseTo(194 * 0.3048 ** 2, 7);
    expect(volume.values[index]).toBeCloseTo(194 * 0.3048 ** 2 * 0.127, 7);
    expect(def.columns.filter((c) => c.kind === "field" && c.unit !== undefined)).toHaveLength(0);
  });

  it("changing a slab's annotation style does not change one quantity", () => {
    const m = fixture();
    const before = JSON.stringify(rows(m, slabQuantitySchedule()).result);
    m.ok({ type: "set_element_values", elementIds: ["t-s1", "t-s2"], values: { [K.annotation]: "mark" } });
    expect(JSON.stringify(rows(m, slabQuantitySchedule()).result)).toBe(before);
  });
});
