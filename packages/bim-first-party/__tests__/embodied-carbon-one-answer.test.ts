/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * One model and one set of factors give one embodied carbon figure, whichever
 * read a person looks at: the live metrics strip, the `carbon.embodied` metric
 * with and without a kinds filter, the option comparison, the design value
 * report and the site summary.
 */
import {
  DEFAULT_SETTINGS, designMetricsCarbon, evaluateEmbodiedCarbonDelta, executeCommand, withUpgradePolicy,
  type CarbonDeclaredUnit, type CarbonFactorSourceDef, type Command, type ModelState, type Revision,
} from "@permitzip/bim-kernel";
import { evaluateSiteSummaryCarbon } from "@permitzip/bim-pack-development";
import { compareDesignOptionModels, compareDesignOptions, EMBODIED_CARBON_METRIC_READ } from "@permitzip/bim-pack-thermal";
import { installFirstPartyAddOns } from "../src";

beforeAll(() => installFirstPartyAddOns());

type Factors = Readonly<Record<string, readonly [number, CarbonDeclaredUnit]>>;
const factorSource = (factors: Factors): CarbonFactorSourceDef => ({
  id: "made-up", name: "Made up", version: "1",
  factors: () => Object.entries(factors).map(([materialId, [kgCo2ePerUnit, declaredUnit]]) => ({ id: `f-${materialId}`, materialId, kgCo2ePerUnit, declaredUnit, source: "Made up", sourceVersion: "1" })),
});

function build() {
  let model: ModelState = { modelId: "one-carbon", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = (c: Record<string, unknown>): ModelState => {
    const r = withUpgradePolicy(() => true, () => executeCommand(model, c as unknown as Command));
    if (!r.ok) throw new Error(r.error.message);
    return (model = r.model);
  };
  run({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  for (const [id, densityKgPerM3] of [["board", 700], ["stud", 500], ["conc", 2400], ["air", 1]] as const) {
    run({ type: "save_catalog_entry", entry: { type: "material", id: `project.${id}`, name: id, color: "#999999", densityKgPerM3 } });
  }
  const set = (id: string, layers: readonly Record<string, unknown>[]) => run({ type: "save_catalog_entry", entry: { type: "material_layer_set", id: `project.${id}`, name: id, layers } });
  const board = { materialId: "project.board", thicknessMm: 16, function: "finish" };
  set("partition", [board, { materialId: "project.stud", thicknessMm: 92, function: "structure", studSpace: true }, board]);
  set("solid", [{ materialId: "project.conc", thicknessMm: 200, function: "structure" }]);
  set("sided", [board, { materialId: "project.conc", thicknessMm: 92, function: "structure" }, { materialId: "project.stud", thicknessMm: 16, function: "finish" }]);
  set("cavity", [board, { materialId: "project.air", thicknessMm: 92, function: "air_gap" }, board]);
  return {
    run,
    now: () => model,
    /** 10 x 3 m of wall: 30 m². */
    wall: (layers: string, thicknessMm = 124, id = "W") => run({ type: "create_element", elementId: id, kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 10_000, y: 0 } }, size: { heightMm: 3000, thicknessMm }, values: { "material.layer_set": `project.${layers}` } }),
    /** 100 m² in plan. */
    slab: (values: Record<string, unknown>, rise?: number) => run({
      type: "create_element", elementId: "S", kind: "slab", levelId: "L1",
      placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, { x: 10_000, y: 10_000 }, { x: 0, y: 10_000 }], ...(rise ? { slope: { directionDeg: 0, rise } } : {}) },
      size: { thicknessMm: 200 }, values,
    }),
  };
}

/** What each read says of the same model, and whether it says something was left out. */
function reads(model: ModelState, factors: Factors) {
  const source = factorSource(factors);
  const live = designMetricsCarbon(model, source);
  if (live.state !== "estimated") throw new Error("expected an estimate");
  const options = compareDesignOptions(model, {
    options: [{ scenario: { id: "same", label: "Same", kind: "alternative" }, overrides: [] }], metrics: ["carbon"],
    carbon: { source: { id: "made-up", factors: Object.entries(factors).map(([materialId, [kgCo2ePerUnit, per]]) => ({ materialId, kgCo2ePerUnit, per, source: "Made up" })) } },
  }).baseline.carbon;
  const ids = Object.values(model.elements).filter((el) => el.kind === "wall" || el.kind === "slab" || el.kind === "ceiling" || el.kind === "column" || el.kind === "architecture.railing").map((el) => el.id);
  const ledger = evaluateEmbodiedCarbonDelta({}, model.elements, [], { id: "x", label: "x", factors: [] }).compared
    ? evaluateEmbodiedCarbonDelta(model.elements, model.elements, ids, { id: "made-up", label: "Made up", factors: Object.entries(factors).map(([materialId, [a1a3KgCo2e, declaredUnit]]) => ({ id: materialId, materialId, a1a3KgCo2e, declaredUnit, source: "Made up" })) })
    : null;
  const site = evaluateSiteSummaryCarbon(model, {
    source: "Made up",
    factors: Object.fromEntries(Object.entries(factors).flatMap(([id, [kgCO2ePerUnit, declaredUnit]]) => (declaredUnit === "kg" || declaredUnit === "m2" || declaredUnit === "m3" ? [[id, { kgCO2ePerUnit, declaredUnit }]] : []))),
  });
  const metric = (kinds?: readonly string[]) => EMBODIED_CARBON_METRIC_READ.evaluate(model, { id: "c", read: "carbon.embodied", options: { source: { ...source, factors: source.factors() }, ...(kinds ? { kinds } : {}) } } as never, { id: "c", read: "carbon.embodied", label: "Carbon" });
  return {
    totals: { live: live.totalKgCo2e, options: options?.totalKgCo2e ?? 0, ledger: ledger?.compared ? ledger.toKgCo2e : 0, site: Math.round(site.totalKgCO2e * 1000) / 1000 },
    complete: { live: live.coverage === "complete", options: options?.coverage.status === "complete", ledger: ledger?.compared === true && ledger.coverage === "complete", site: (site.unfactoredMaterials ?? []).length === 0 && (site.notMeasuredElementCount ?? 0) === 0 && site.factoredLineCount === site.totalLineCount },
    live, metric,
  };
}
const all = <T>(v: T) => ({ live: v, options: v, ledger: v, site: v });

describe("one embodied carbon figure from every read", () => {
  it("a flat solid slab, the control", () => {
    const m = build();
    const r = reads(m.slab({ "material.layer_set": "project.solid" }), { "project.conc": [50, "m2"] });
    expect(r.totals).toEqual(all(5_000));
    expect(r.complete).toEqual(all(true));
  });

  it.each([
    // Board: 30 m² x 32 mm x 700 kg/m³ = 672 kg at 0.3.
    ["kg", { "project.board": [0.3, "kg"], "project.stud": [0.5, "kg"] }, 201.6, false],
    // Board: 0.96 m³ at 200.
    ["m3", { "project.board": [200, "m3"], "project.stud": [100, "m3"] }, 192, false],
    // By area the whole face of a framed layer counts: 60 m² at 2 and 30 m² at 3.
    ["m2", { "project.board": [2, "m2"], "project.stud": [3, "m2"] }, 210, true],
  ] as const)("a partition with stud space, factors per %s: the studs are not a solid 92 mm of wood", (_unit, factors, kg, complete) => {
    const r = reads(build().wall("partition"), factors);
    expect(r.totals).toEqual(all(kg));
    expect(r.complete).toEqual(all(complete));
    const [whole, walls] = [r.metric(), r.metric(["wall"])];
    expect([whole.state, walls.state]).toEqual(complete ? ["computed", "computed"] : ["not_available", "not_available"]);
    if (!complete) {
      expect(r.live.state === "estimated" && r.live.notEstimated).toEqual([expect.objectContaining({ what: "stud", elementCount: 1, reason: expect.stringContaining("stud space") })]);
    }
  });

  it("a sloped slab, factor per m2: the surface it covers, not its plan", () => {
    const surface = Math.round(100 * Math.sqrt(1.25) * 50 * 1000) / 1000;
    const layered = reads(build().slab({ "material.layer_set": "project.solid" }, 0.5), { "project.conc": [50, "m2"] });
    for (const kg of Object.values(layered.totals)) expect(kg).toBeCloseTo(surface, 1);
    // The same slab given one plain material.
    const plain = reads(build().slab({ "material.id": "project.conc" }, 0.5), { "project.conc": [50, "m2"] });
    for (const kg of Object.values(plain.totals)) expect(kg).toBeCloseTo(surface, 1);
    expect(plain.complete).toEqual(all(true));
    expect(plain.metric(["slab"])).toMatchObject({ state: "computed" });
  });

  it("layers that don't add up to the wall, and a recess with no stated outside face: no volume is guessed", () => {
    const thick = reads(build().wall("sided", 300), { "project.board": [200, "m3"], "project.conc": [100, "m3"], "project.stud": [100, "m3"] });
    expect(thick.totals).toEqual(all(0));
    expect(thick.complete).toEqual(all(false));
    const m = build();
    m.wall("sided");
    m.run({ type: "set_wall_cut", wallId: "W", cutId: "r", cut: { kind: "recess", face: "left", fromMm: 1000, toMm: 2000, bottomMm: 500, topMm: 1500, depthMm: 20 } });
    const recessed = reads(m.now(), { "project.board": [200, "m3"], "project.conc": [100, "m3"], "project.stud": [100, "m3"] });
    expect(recessed.totals).toEqual(all(0));
    expect(recessed.complete).toEqual(all(false));
  });

  it("a membrane given no thickness counts by its area, and a layer never counts by the piece", () => {
    const m = build();
    m.run({ type: "save_catalog_entry", entry: { type: "material_layer_set", id: "project.wrapped", name: "wrapped", layers: [{ materialId: "project.board", thicknessMm: 0 }, { materialId: "project.conc", thicknessMm: 124 }] } });
    const model = m.wall("wrapped");
    const r = reads(model, { "project.board": [2, "m2"], "project.conc": [100, "m3"] });
    expect(r.totals).toEqual(all(432));
    expect(r.complete).toEqual(all(true));
    const piece = reads(model, { "project.board": [2, "m2"], "project.conc": [100, "ea"] });
    expect(piece.totals).toEqual(all(60));
    expect(piece.complete).toEqual(all(false));
  });

  it.each([
    ["m2", [1, "m2"], 60], // two faces of 30 m²
    ["m3", [100, "m3"], 1_200], // 2 x 30 m² x 0.2 m
    ["kg", [0.5, "kg"], 14_400], // 12 m³ x 2,400 kg/m³
  ] as const)("a layered wall beside one given the same plain material, factor per %s: both count", (_unit, factor, kg) => {
    const m = build();
    m.wall("solid", 200);
    m.run({ type: "create_element", elementId: "P", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 5000 }, end: { x: 10_000, y: 5000 } }, size: { heightMm: 3000, thicknessMm: 200 }, values: { "material.id": "project.conc" } });
    const r = reads(m.now(), { "project.conc": factor });
    expect(r.totals).toEqual(all(kg));
    expect(r.complete).toEqual(all(true));
  });

  it("names a plain material the factors leave out", () => {
    const m = build();
    m.wall("solid", 200);
    m.slab({ "material.id": "project.board" });
    const r = reads(m.now(), { "project.conc": [1, "m2"] });
    expect(r.totals).toEqual(all(30));
    expect(r.complete).toEqual(all(false));
    // A plain material with no density is a gap by weight, not zero.
    m.run({ type: "save_catalog_entry", entry: { type: "material", id: "project.board", name: "board", color: "#999999" } });
    const noDensity = reads(m.now(), { "project.conc": [1, "m2"], "project.board": [1, "kg"] });
    expect(noDensity.totals).toEqual(all(30));
    expect(noDensity.complete).toEqual(all(false));
  });

  it("the layers of a ceiling count too", () => {
    const m = build();
    m.run({ type: "save_catalog_entry", entry: { type: "material_layer_set", id: "project.lid", name: "lid", layers: [{ materialId: "project.board", thicknessMm: 16 }] } });
    m.run({ type: "create_ceiling", ceilings: [{ ceilingId: "C", levelId: "L1", outline: [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, { x: 10_000, y: 10_000 }, { x: 0, y: 10_000 }], heightMm: 2700, form: "flat" }] });
    const model = m.now();
    const ceiling = model.elements.C!;
    const lidded = { ...model, elements: { ...model.elements, C: { ...ceiling, values: { "material.layer_set": "project.lid" } } as typeof ceiling } };
    expect(reads(lidded, { "project.board": [2, "m2"] }).totals).toEqual(all(200));
    const byWeight = reads(lidded, { "project.board": [1, "kg"] });
    expect(byWeight.totals).toEqual(all(1_120)); // 1.6 m³ x 700 kg/m³
    expect(byWeight.complete).toEqual(all(true));
  });

  it("a layer with no thickness has no volume, so a factor per m3 leaves it out by name", () => {
    const m = build();
    m.run({ type: "save_catalog_entry", entry: { type: "material_layer_set", id: "project.wrapped", name: "wrapped", layers: [{ materialId: "project.board", thicknessMm: 0 }, { materialId: "project.conc", thicknessMm: 124 }] } });
    const r = reads(m.wall("wrapped"), { "project.board": [200, "m3"], "project.conc": [100, "m3"] });
    expect(r.totals).toEqual(all(372));
    expect(r.complete).toEqual(all(false));
  });

  it.each([
    ["no material at all", {}],
    ["a layer set that is gone", { "material.layer_set": "project.gone" }],
  ])("a slab with %s leaves every total partial", (_what, values) => {
    const m = build();
    const model = m.wall("solid", 200);
    const conc: Factors = { "project.conc": [1, "m2"] };
    expect(reads(model, conc).complete).toEqual(all(true));
    const slab = m.slab({}).elements.S!;
    const r = reads({ ...model, elements: { ...model.elements, S: { ...slab, values } as typeof slab } }, conc);
    expect(r.totals).toEqual(all(30));
    expect(r.complete).toEqual(all(false));
  });

  it.each([["a", { "material.id": "project.conc" }], ["no", {}]])("names a railing with %s material, which nothing measures", (_, values) => {
    const model = build().wall("solid", 200);
    const railing = { id: "R", kind: "architecture.railing", version: 0, authoredRev: {}, levelId: "L1", values } as unknown as ModelState["elements"][string];
    const r = reads({ ...model, elements: { ...model.elements, R: railing } }, { "project.conc": [1, "m2"] });
    expect(r.totals).toEqual(all(30));
    expect(r.complete).toEqual(all(false));
  });

  it("is complete beside ground and drawing elements, which are not work", () => {
    const model = build().wall("solid", 200);
    const ground = { id: "G", kind: "civil.grading_surface", version: 0, authoredRev: {}, levelId: "L1", values: {} } as unknown as ModelState["elements"][string];
    const grid = { id: "X", kind: "grid", version: 0, authoredRev: {}, values: {} } as unknown as ModelState["elements"][string];
    expect(reads({ ...model, elements: { ...model.elements, G: ground, X: grid } }, { "project.conc": [1, "m2"] }).complete).toEqual(all(true));
  });

  it.each([
    ["parcel_boundary", true], ["setback_line", true], ["easement_line", true], ["swept_path", true], ["breakline", true], ["daylight", true],
    ["site_fence", false], ["curb_top", false], ["parking_striping", false],
  ] as const)("a site line drawn as %s leaves the total complete: %s", (role, complete) => {
    const m = build();
    m.wall("solid", 200);
    const model = m.run({ type: "civil.create_feature_line", id: "FL", name: "Line", role, levelId: "L1", vertices: [{ xMm: 0, yMm: -5000, elevationMm: 0 }, { xMm: 10_000, yMm: -5000, elevationMm: 0 }] });
    const r = reads(model, { "project.conc": [1, "m2"] });
    expect(r.totals).toEqual(all(30));
    expect(r.complete).toMatchObject({ live: complete, options: complete, site: complete });
  });

  it("names the one element of a material that gives no area, beside one that does", () => {
    const m = build();
    m.slab({ "material.id": "project.conc" });
    const model = m.run({ type: "create_element", elementId: "K", kind: "column", levelId: "L1", placement: { kind: "point", position: { x: 2000, y: 2000 } }, size: { widthMm: 400, depthMm: 400, heightMm: 3000 }, values: { "material.id": "project.conc" } });
    const byArea = reads(model, { "project.conc": [1, "m2"] });
    expect(byArea.totals).toEqual(all(100));
    expect(byArea.complete).toEqual(all(false));
    const byVolume = reads(model, { "project.conc": [100, "m3"] });
    expect(byVolume.totals).toEqual(all(2_048)); // 20 m³ and 0.48 m³
    expect(byVolume.complete).toEqual(all(true));
  });

  it("an option that only resizes what no factor covers is not called a tie", () => {
    const m = build();
    m.wall("solid", 200);
    const model = m.slab({ "material.id": "project.board" });
    const thick: ModelState = { ...model, elements: { ...model.elements, S: { ...model.elements.S!, thickness: 400 } as ModelState["elements"][string] } };
    const cmp = compareDesignOptionModels(model, [{ id: "o", label: "O", model: thick, changedIds: ["S"] as never }], {
      metrics: ["carbon"], carbon: { source: { id: "made-up", factors: [{ materialId: "project.conc", kgCo2ePerUnit: 5, per: "m2", source: "Made up" }] } },
    });
    expect(cmp.baseline.carbon).toMatchObject({ totalKgCo2e: 150, coverage: { status: "partial" } });
    expect(cmp.rows[0]?.carbon).toBeUndefined();
    expect(cmp.ties).toEqual({});
  });

  it("an option that changes a plain material changes the figure, and a type factor counts an element once", () => {
    const m = build();
    m.run({ type: "create_element_type", typeId: "st", name: "Slab type", forKinds: ["slab"], values: {} });
    m.run({ type: "create_element", elementId: "S", kind: "slab", levelId: "L1", typeId: "st", placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, { x: 10_000, y: 10_000 }, { x: 0, y: 10_000 }] }, size: { thicknessMm: 200 }, values: { "material.id": "project.conc" } });
    const compare = (extra: readonly Record<string, unknown>[]) => compareDesignOptions(m.now(), {
      options: [{ scenario: { id: "o", label: "O", kind: "alternative" }, overrides: [{ elementId: "S", values: { "material.id": "project.board" } }] }], metrics: ["carbon"],
      carbon: { source: { id: "made-up", factors: [{ materialId: "project.conc", kgCo2ePerUnit: 5, per: "m2", source: "Made up" }, ...extra] as never } },
    });
    expect(compare([{ materialId: "project.board", kgCo2ePerUnit: 2, per: "m2", source: "Made up" }]).rows[0]?.carbon).toMatchObject({ totalKgCo2e: 200, deltaKgCo2e: -300 });
    const unrated = compare([]);
    expect(unrated.rows[0]?.carbon).toBeUndefined();
    expect(unrated.ties).toEqual({});
    const byType = compare([{ typeId: "st", measure: "qto.area", kgCo2ePerUnit: 7, per: "m2", source: "Made up" }]).baseline.carbon;
    expect(byType).toMatchObject({ totalKgCo2e: 700, coverage: { status: "complete" } });
  });

  it("an air gap is not a material, whatever factor its name has", () => {
    const r = reads(build().wall("cavity"), { "project.board": [2, "m2"], "project.air": [9, "m2"] });
    expect(r.totals).toEqual(all(120));
    expect(r.complete).toEqual(all(true));
  });

  it("a framed wall beside a solid one keeps the solid wall's figure, and follows an edit to the framing", () => {
    const m = build();
    m.wall("partition");
    m.slab({ "material.layer_set": "project.solid" });
    const factors: Factors = { "project.board": [0.3, "kg"], "project.stud": [0.5, "kg"], "project.conc": [0.1, "kg"] };
    expect(reads(m.now(), factors).totals).toEqual(all(5_001.6));
    // The live total is carried from edit to edit, so a changed layer set has to reach it: the 92 mm is now solid wood.
    m.run({ type: "save_catalog_entry", entry: { type: "material_layer_set", id: "project.partition", name: "partition", layers: [{ materialId: "project.board", thicknessMm: 16 }, { materialId: "project.stud", thicknessMm: 92, studSpace: false }, { materialId: "project.board", thicknessMm: 16 }] } });
    const r = reads(m.now(), factors);
    expect(r.totals).toEqual(all(5_691.6));
    expect(r.complete).toEqual(all(true));
  });

  it("is partial with a riser, which nothing measures, and with a fitting", () => {
    const model = build().wall("solid", 200);
    const profile = { shape: "round", diameter: 300 };
    for (const extra of [{ id: "V", kind: "riser_segment", riserId: "r1", levelId: "L1", position: { x: 0, y: 0 }, profile }, { id: "V", kind: "run_fitting", levelId: "L1", position: { x: 0, y: 0, z: 0 }, values: {} }]) {
      const r = reads({ ...model, elements: { ...model.elements, V: { version: 0, authoredRev: {}, ...extra } as unknown as ModelState["elements"][string] } }, { "project.conc": [1, "m2"] });
      expect(r.totals).toEqual(all(30));
      expect(r.complete).toEqual({ ...all(false), ledger: true }); // the ledger reads only the elements it is given
      expect(r.live.state === "estimated" && r.live.notEstimated).toEqual([expect.objectContaining({ elementCount: 1 })]);
    }
  });

  it("a layer set of air gaps only holds nothing to count, on a wall or a ceiling", () => {
    const m = build();
    m.run({ type: "save_catalog_entry", entry: { type: "material_layer_set", id: "project.gap", name: "gap", layers: [{ materialId: "project.air", thicknessMm: 124, function: "air_gap" }] } });
    m.slab({ "material.layer_set": "project.solid" });
    m.run({ type: "create_ceiling", ceilings: [{ ceilingId: "C", levelId: "L1", outline: [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, { x: 10_000, y: 10_000 }, { x: 0, y: 10_000 }], heightMm: 2700, form: "flat" }] });
    const model = m.wall("gap");
    const gaps = { ...model, elements: { ...model.elements, C: { ...model.elements.C!, values: { "material.layer_set": "project.gap" } } as ModelState["elements"][string] } };
    const r = reads(gaps, { "project.conc": [50, "m2"] });
    expect(r.totals).toEqual(all(5_000));
    expect(r.complete).toEqual(all(true));
  });

  it("a ceiling takes its material from its type, and follows an edit to the type", () => {
    const m = build();
    m.run({ type: "create_ceiling", ceilings: [{ ceilingId: "C", levelId: "L1", outline: [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, { x: 10_000, y: 10_000 }, { x: 0, y: 10_000 }], heightMm: 2700, form: "flat" }] });
    const model = m.run({ type: "create_element_type", typeId: "ct", name: "Ceiling type", forKinds: ["ceiling"], values: { "material.id": "project.board" } });
    const typed = { ...model, elements: { ...model.elements, C: { ...model.elements.C!, typeId: "ct" } as ModelState["elements"][string] } };
    const factors: Factors = { "project.board": [2, "m2"], "project.conc": [3, "m2"] };
    const r = reads(typed, factors);
    expect(r.totals).toEqual(all(200));
    expect(r.complete).toEqual(all(true));
    const edited = withUpgradePolicy(() => true, () => executeCommand(typed, { type: "set_element_values", elementIds: ["ct"], values: { "material.id": "project.conc" } } as unknown as Command));
    if (!edited.ok) throw new Error(edited.error.message);
    expect(reads(edited.model, factors).totals).toEqual(all(300));
  });
});

describe("material factors beside type factors in an option comparison", () => {
  const conc = { materialId: "project.conc", kgCo2ePerUnit: 100, per: "m3", source: "Made up" };
  const each = { typeId: "wt", measure: "qto.count", kgCo2ePerUnit: 100, per: "ea", source: "Made up" };
  const outline = [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 1000 }, { x: 0, y: 1000 }];

  /** 5 x 1 m and 200 mm thick: 1 m3 of concrete. */
  function body(kind: "wall" | "slab" | "architecture.roof") {
    const m = build();
    m.run({ type: "create_element_type", typeId: "wt", name: "Body type", forKinds: [kind], values: { "material.layer_set": "project.solid" } });
    return {
      m,
      add: (id: string, typed: boolean) => m.run({
        type: "create_element", elementId: id, kind, levelId: "L1", ...(typed ? { typeId: "wt" } : { values: { "material.layer_set": "project.solid" } }),
        ...(kind === "wall"
          ? { placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } }, size: { heightMm: 1000, thicknessMm: 200 } }
          : { placement: { kind: "area", outline }, size: { thicknessMm: 200 } }),
      }),
    };
  }
  const compare = (model: ModelState, factors: readonly Record<string, unknown>[], overrides: readonly Record<string, unknown>[] = []) =>
    compareDesignOptions(model, { options: [{ scenario: { id: "o", label: "O", kind: "alternative" }, overrides: overrides as never }], metrics: ["carbon"], carbon: { source: { id: "made-up", factors: factors as never } } });

  it.each(["wall", "slab", "architecture.roof"] as const)("counts a layered %s once, by its type's factor, touched or not", (kind) => {
    const { add } = body(kind);
    const model = add("A", true);
    expect(compare(model, [conc]).baseline.carbon).toMatchObject({ totalKgCo2e: 100, coverage: { status: "complete" } });
    expect(compare(model, [conc, each]).baseline.carbon).toMatchObject({ totalKgCo2e: 100, coverage: { status: "complete" }, lines: [{ basis: "takeoff" }] });
    const touched = compare(model, [conc, each], [{ elementId: "A", values: { mark: "A1" } }]);
    expect(touched.baseline.carbon).toMatchObject({ totalKgCo2e: 100 });
    expect(touched.rows[0]?.carbon).toMatchObject({ totalKgCo2e: 100, deltaKgCo2e: 0 });
  });

  it("counts the layers where the type factor's unit doesn't apply", () => {
    const model = body("wall").add("A", true);
    const wrongUnit = { ...each, per: "m3" };
    expect(compare(model, [conc, wrongUnit]).baseline.carbon).toMatchObject({ totalKgCo2e: 100, coverage: { status: "complete" }, lines: [{ basis: "layer" }] });
    expect(compare(model, [{ ...conc, materialId: "project.board" }, { ...each, typeId: "wt" }, wrongUnit]).baseline.carbon).toMatchObject({ totalKgCo2e: 100 });
  });

  it("is complete when one wall has a material factor and another has a type factor, and partial when a third has neither", () => {
    const { m, add } = body("wall");
    add("A", true);
    const model = add("B", false);
    expect(compare(model, [conc, each]).baseline.carbon).toMatchObject({ totalKgCo2e: 200, coverage: { status: "complete" }, unfactored: [] });
    const third = m.run({ type: "create_element", elementId: "N", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 9000 }, end: { x: 5000, y: 9000 } }, size: { heightMm: 1000, thicknessMm: 200 } });
    const carbon = compare(third, [conc, each]).baseline.carbon;
    expect(carbon).toMatchObject({ totalKgCo2e: 200, coverage: { status: "partial" } });
    expect(carbon?.unfactored).toEqual([expect.stringMatching(/\(1, no carbon factor\)$/)]);
  });

  it("names a body nothing measures when only type factors are given", () => {
    const model = body("wall").add("A", true);
    expect(compare(model, [each]).baseline.carbon).toMatchObject({ coverage: { status: "complete" } });
    const railing = { id: "R", kind: "architecture.railing", version: 0, authoredRev: {}, levelId: "L1", values: {} } as unknown as ModelState["elements"][string];
    expect(compare({ ...model, elements: { ...model.elements, R: railing } }, [each]).baseline.carbon).toMatchObject({ totalKgCo2e: 100, coverage: { status: "partial" } });
  });

  type El = ModelState["elements"][string];
  const withFields = (model: ModelState, fields: Readonly<Record<string, Record<string, unknown>>>): ModelState => ({
    ...model, elements: { ...model.elements, ...Object.fromEntries(Object.entries(fields).map(([id, f]) => [id, { ...model.elements[id]!, ...f } as unknown as El])) },
  });
  const code = (...systems: readonly string[]) => systems.map((system) => ({ system, code: "C" }));
  const byCode = (system: string, more: Record<string, unknown> = {}) => ({ classification: { system, code: "C" }, measure: "qto.count", kgCo2ePerUnit: 100, per: "ea", source: "Made up", ...more });
  const byArea = { typeId: "wt", measure: "qto.area_net", kgCo2ePerUnit: 20, per: "m2", source: "Made up" };

  it.each([["A", "B"], ["B", "A"]])("gives one figure for two classes under one code, whichever wall comes first (%s, %s)", (...order) => {
    const { add } = body("wall");
    for (const id of order) add(id, false);
    const model = withFields(add("Z", true), { A: { classId: "arch.wall", classification: code("S1") }, B: { classId: "struct.wall", classification: code("S1") } });
    const { Z: _, ...elements } = model.elements;
    const byClass = { classId: "struct.wall", measure: "qto.count", kgCo2ePerUnit: 100, per: "ea", source: "Made up" };
    const mixed = { ...model, elements };
    // A by its concrete, B by its class.
    expect(compare(mixed, [conc, byClass]).baseline.carbon).toMatchObject({ totalKgCo2e: 200, coverage: { status: "complete" }, unfactored: [], lines: [{ basis: "layer", elementCount: 1 }, { basis: "takeoff", elementCount: 1 }] });
    // With the class factor alone, the other wall is named.
    const alone = compare(mixed, [byClass]).baseline.carbon;
    expect(alone).toMatchObject({ totalKgCo2e: 100, coverage: { status: "partial" }, lines: [{ elementCount: 1 }] });
    expect(alone?.unfactored).toEqual(["C (1, no carbon factor)"]);
    // Two class factors each count their own wall.
    expect(compare(mixed, [byClass, { ...byClass, classId: "arch.wall", kgCo2ePerUnit: 7 }]).baseline.carbon).toMatchObject({ totalKgCo2e: 107, coverage: { status: "complete" } });
    // A change to either wall still compares.
    const touched = compare(mixed, [conc, byClass], [{ elementId: "A", values: { mark: "A1" } }, { elementId: "B", values: { mark: "B1" } }]);
    expect(touched.rows[0]?.carbon).toMatchObject({ totalKgCo2e: 200, deltaKgCo2e: 0 });
  });

  it("counts an element once by its most specific factor: a code before a type, a type before a class", () => {
    const model = withFields(body("wall").add("A", true), { A: { classId: "arch.wall", classification: code("S1") } });
    const byClass = { classId: "arch.wall", measure: "qto.area_net", kgCo2ePerUnit: 3, per: "m2", source: "Made up" };
    for (const [factors, kg, target] of [
      [[each, byCode("S1", { kgCo2ePerUnit: 40 })], 40, "S1:C"],
      [[byClass, each], 100, "type:wt"],
      [[byClass, byArea, byCode("S1", { kgCo2ePerUnit: 40 }), conc], 40, "S1:C"],
    ] as const) {
      for (const list of [factors, [...factors].reverse()]) {
        expect(compare(model, list).baseline.carbon).toMatchObject({ totalKgCo2e: kg, coverage: { status: "complete" }, lines: [{ target, elementCount: 1 }] });
      }
    }
    // A specific factor whose unit doesn't apply counts nothing, so the next one does.
    expect(compare(model, [each, byCode("S1", { per: "m3" })]).baseline.carbon).toMatchObject({ totalKgCo2e: 100, coverage: { status: "complete" } });
    expect(compare(model, [{ ...each, per: "m3" }, { ...byClass, measure: "qto.count", per: "ea" }]).baseline.carbon).toMatchObject({ totalKgCo2e: 3, coverage: { status: "complete" } });
  });

  it.each([
    ["codes in two systems", [byCode("S1"), byCode("S2")], "S1:C by qto.count and S2:C by qto.count"],
    ["two measures of one type", [each, byArea], "type:wt by qto.area_net and type:wt by qto.count"],
    ["two factors for one measure", [{ ...each, id: "x" }, { ...each, id: "y", kgCo2ePerUnit: 5 }], "type:wt by qto.count (x) and type:wt by qto.count (y)"],
  ] as const)("does not choose between %s: the element is left out by name", (_what, factors, names) => {
    const { m, add } = body("wall");
    m.run({ type: "create_element_type", typeId: "other", name: "Other type", forKinds: ["wall"], values: {} });
    add("A", true);
    const model = withFields(m.run({ type: "create_element", elementId: "B", kind: "wall", levelId: "L1", typeId: "other", placement: { kind: "line", start: { x: 0, y: 9000 }, end: { x: 5000, y: 9000 } }, size: { heightMm: 1000, thicknessMm: 200 } }), { A: { classification: code("S1", "S2") } });
    const other = { ...each, typeId: "other", kgCo2ePerUnit: 30 };
    for (const list of [factors, [...factors].reverse()]) {
      // The concrete factor doesn't stand in for the choice, and the other wall still counts.
      const cmp = compare(model, [conc, other, ...list], [{ elementId: "A", values: { mark: "A1" } }]);
      expect(cmp.baseline.carbon).toMatchObject({ totalKgCo2e: 30, coverage: { status: "partial" }, missingCount: 1 });
      expect(cmp.baseline.carbon?.unfactored).toEqual([expect.stringContaining(`(1, more than one carbon factor fits equally: ${names})`)]);
      expect(cmp.rows[0]?.carbon).toMatchObject({ totalKgCo2e: 30, deltaKgCo2e: 0, coverage: { status: "partial" } });
      // Nothing else to count: not compared, and it says why.
      const only = compare(model, list).baseline;
      expect(only.carbon).toBeUndefined();
      expect(JSON.stringify(only.notCompared)).toContain("more than one carbon factor fits equally");
    }
    // An option that takes the wall out of the overlap is not compared with one that leaves it in.
    const moved = compareDesignOptionModels(model, [{ id: "o", label: "O", model: withFields(model, { A: { typeId: "other", classification: [] } }), changedIds: ["A"] as never }], { metrics: ["carbon"], carbon: { source: { id: "made-up", factors: [other, ...factors] as never } } });
    expect(moved.rows[0]?.carbon).toBeUndefined();
  });
});

describe("a maintenance change made through a type", () => {
  it("is not compared when only the task nobody priced changes, and names the element it reaches", () => {
    const m = build();
    for (const [typeId, tasks] of [["wt", "Clean | 12"], ["wt2", ""]] as const) m.run({ type: "create_element_type", typeId, name: typeId, forKinds: ["wall"], values: tasks ? { maintenance_tasks: tasks } : {} });
    const wall = (elementId: string, y: number, typeId: string, own?: string) => m.run({
      type: "create_element", elementId, kind: "wall", levelId: "L1", typeId, placement: { kind: "line", start: { x: 0, y }, end: { x: 5000, y } }, size: { heightMm: 1000, thicknessMm: 200 }, ...(own ? { values: { maintenance_tasks: own } } : {}),
    });
    wall("P", 0, "wt");
    wall("Q", 2000, "wt", "Clean | 12");
    wall("R", 4000, "wt", "Clean | 1");
    const model = wall("S", 6000, "wt2");
    const type = model.elements.wt!;
    const after: ModelState = { ...model, elements: { ...model.elements, wt: { ...type, values: { maintenance_tasks: "Clean | 1" } } as typeof type } };
    const compare = (rates: readonly Record<string, unknown>[]) => compareDesignOptionModels(model, [{ id: "o", label: "O", model: after, changedIds: ["wt"] as never }], { metrics: ["maintenance"], maintenance: { currency: "USD", rates: rates as never } });
    const yearly = { typeId: "wt2", annualCostMinor: 10_000, source: "Made up" };
    const unpriced = compare([yearly]);
    expect(unpriced.rows[0]?.maintenance).toBeUndefined();
    expect(unpriced.ties).toEqual({});
    expect(JSON.stringify(unpriced.rows[0])).toContain("1 affected: P");
    // Priced, the same change is a real difference: P goes from 1 visit a year to 12.
    expect(compare([yearly, { task: "Clean", costPerOccurrenceMinor: 100, source: "Made up" }]).rows[0]?.maintenance?.annualCost).toMatchObject({ deltaMinorPerYr: 1_100 });
  });
});
