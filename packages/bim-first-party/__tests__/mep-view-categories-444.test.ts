/**
 * @jest-environment node
 *
 * #444: hiding the pipe, duct and equipment categories left MEP work on the
 * plan. Our own runs obeyed (the first group pins which switch each answers
 * to); a linked file's did not, and now does.
 */
import {
  DEFAULT_SETTINGS,
  activeCategoryRegistry,
  asRevision,
  buildSheetSceneFor,
  buildViewScene,
  commandSchema,
  elementViewCategory,
  executeCommand,
  isViewCategory,
  linkedClassViewCategories,
  linkedPlanDisplay,
  listDisciplines,
  readLinkedViewCategories,
  sceneToSvg,
  withUpgradePolicy,
  type ModelState,
  type ReferencePlan,
  type SheetReference,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "../src";

installFirstPartyAddOns();

function run(model: ModelState, command: { readonly type: string } & Record<string, unknown>): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(command)));
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return r.model;
}
const CROP = { min: { x: -2000, y: -2000 }, max: { x: 14_000, y: 14_000 } };
const FOUR = ["duct", "duct_fitting", "pipe", "equipment"];
/** One plan per trade: each draws its own runs, wherever they are above the cut. */
const PLANS = { v: "mechanical", "v-plumbing": "plumbing", "v-electrical": "electrical" };
const setProps = (m: ModelState, props: Record<string, unknown>) => Object.keys(PLANS).reduce((model, viewId) => run(model, { type: "set_view_properties", viewId, props }), m);
const hide = (m: ModelState, hiddenCategories: readonly string[]) => setProps(m, { hiddenCategories });
function base(): ModelState {
  let m: ModelState = { modelId: "mep-cats", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  for (const [viewId, discipline] of [...Object.entries(PLANS), ["other", "mechanical"]]) m = run(m, { type: "create_view", viewId, name: viewId, viewType: "floor_plan", crop: CROP, props: { level: "L1", discipline } });
  m = run(m, { type: "create_sheet", sheetId: "s", number: "M-1", name: "Plan", discipline: "mechanical" });
  return run(m, { type: "place_viewport", viewportId: "vp", sheetId: "s", viewId: "v", center: { x: 200, y: 200 }, scale: 100 });
}

describe("our own MEP work, by view category", () => {
  let m: ModelState;
  beforeAll(() => {
    const path = (y: number) => [{ x: 0, y }, { x: 5000, y }, { x: 5000, y: y + 2000 }];
    const route = (idPrefix: string, domain: string, size: object, kind: string, y: number) => ({ type: "route_run", idPrefix, levelId: "L1", domain, size, system: { id: `sys-${idPrefix}`, kind }, elevationMm: 2500, points: path(y) });
    m = base();
    m = run(m, route("du", "duct", { shape: "rect", width: 300, height: 200 }, "supply_air", 0));
    m = run(m, route("pi", "pipe", { shape: "pipe", nominalMm: 50.8, material: "copper" }, "domestic_cold_water", 4000));
    m = run(m, route("co", "conduit", { shape: "conduit", tradeSizeMm: 50.8, conduitType: "emt" }, "power", 8000));
    const partType = {
      familyName: "Unit", typeName: "Unit", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
      geometry: [{ kind: "box", center: [0, 0, 600], size: [1500, 900, 1200] }], symbol: [{ kind: "rect", center: [0, 0], size: [1500, 900] }], tagFields: [], source: { kind: "script" },
    };
    m = run(m, { type: "place_part", partId: "ahu-1", typeId: "ahu", partType, levelId: "L1", position: { x: 9000, y: 1000 }, offsetMm: 0, rotationDeg: 0 });
  });
  const drawn = (model: ModelState, views: readonly string[] = Object.keys(PLANS)) => {
    const ids = new Set(views.flatMap((viewId) => buildViewScene(model, viewId, [], { traceSources: true }).scene.primitives.map((p) => p.source?.elementId)));
    return Object.values(model.elements).filter((e) => ids.has(e.id) && ["run_segment", "run_fitting", "part"].includes(e.kind)).map((e) => e.id).sort();
  };
  const ofCategory = (category: string) => Object.values(m.elements).filter((e) => elementViewCategory(m.elements, e) === category).map((e) => e.id);

  it("draws conduit and its elbow under Pipe and fittings, and a duct's elbow under Duct fittings", () => {
    expect(ofCategory("pipe").sort()).toEqual(["co-f1", "co-s1", "co-s2", "pi-f1", "pi-s1", "pi-s2"]);
    expect(ofCategory("duct").sort()).toEqual(["du-s1", "du-s2"]);
    expect(ofCategory("duct_fitting")).toEqual(["du-f1"]);
    expect(ofCategory("equipment")).toEqual(["ahu-1"]);
    expect(drawn(m)).toHaveLength(10);
  });

  it.each(FOUR)("hiding %s hides what it owns, all of it and nothing else, in those views only", (category) => {
    const hidden = hide(m, [category]);
    const own = ofCategory(category);
    expect(drawn(hidden)).toEqual(drawn(m).filter((id) => !own.includes(id)));
    expect(drawn(hidden, ["other"])).toEqual(drawn(m, ["other"]));
    expect(drawn(hide(hidden, []))).toEqual(drawn(m));
    // Drawing only: every run, fitting and connection is still in the model.
    expect(Object.keys(hidden.elements)).toEqual(Object.keys(m.elements));
    expect(hidden.connections).toEqual(m.connections);
  });

  it("hides conduit alone by its own class, and leaves pipe on show", () => {
    const only = setProps(m, { categoryOverrides: { "mep.conduit": { visible: false } } });
    expect(drawn(only)).toEqual(drawn(m).filter((id) => !["co-s1", "co-s2"].includes(id)));
  });
});

const CLASSES: readonly string[] = ["IFCWALL", "IFCDUCTSEGMENT", "IFCDUCTFITTING", "IFCPIPESEGMENT", "IFCPIPEFITTING", "IFCCABLECARRIERSEGMENT", "IFCUNITARYEQUIPMENT", "IFCAIRTERMINAL", "IFCLIGHTFIXTURE", "IFCFLOWSEGMENT", "IFCFLOWFITTING", "IFCFLOWTERMINAL"];
const plan: ReferencePlan = {
  id: "mep", source: { file: "mep.ifc", sha256: "0".repeat(64) }, level: { name: "Level 1", elevationMm: 0 }, cutHeightMm: 1200, bounds: CROP, labels: [],
  // One line per class, each at its own length, so a drawn line says which class it is.
  layers: CLASSES.map((category, i) => ({ id: category, discipline: "mep" as const, kind: "projection" as const, category, segments: [0, i * 900, 2000 + i * 500, i * 900] })),
};
const background: SheetReference = { plan, pen: "medium", tone: "ink" };
const linkedDrawn = (m: ModelState, viewId = "v") => {
  const { scene, frame } = buildViewScene(m, viewId, [background]);
  const lengths = new Set(scene.primitives.flatMap((p) => (p.kind === "line" ? [Math.round((Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) * frame.scale) / 50) * 50] : [])));
  return CLASSES.filter((_, i) => lengths.has(2000 + i * 500));
};
const without = (...gone: string[]) => CLASSES.filter((c) => !gone.includes(c));

describe("a linked file's MEP work follows the same switches", () => {
  it.each([
    [["duct"], ["IFCDUCTSEGMENT"]],
    [["duct_fitting"], ["IFCDUCTFITTING"]],
    [["pipe"], ["IFCPIPESEGMENT", "IFCPIPEFITTING", "IFCCABLECARRIERSEGMENT"]],
    [["equipment"], ["IFCUNITARYEQUIPMENT"]],
    [["air_terminal"], ["IFCAIRTERMINAL"]],
    [["lighting_fixtures"], ["IFCLIGHTFIXTURE"]],
    // The IFC2x3 classes a duct and a pipe share go only when neither switch is on.
    [["duct", "pipe"], ["IFCDUCTSEGMENT", "IFCPIPESEGMENT", "IFCPIPEFITTING", "IFCCABLECARRIERSEGMENT", "IFCFLOWSEGMENT"]],
    [FOUR, ["IFCDUCTSEGMENT", "IFCDUCTFITTING", "IFCPIPESEGMENT", "IFCPIPEFITTING", "IFCCABLECARRIERSEGMENT", "IFCUNITARYEQUIPMENT", "IFCFLOWSEGMENT", "IFCFLOWFITTING"]],
    [["walls", "structure"], []],
  ])("hiding %j leaves out %j", (categories, gone) => {
    const m = hide(base(), categories);
    expect(linkedDrawn(m)).toEqual(without(...gone));
    expect(linkedDrawn(m, "other")).toEqual(CLASSES);
    expect(linkedDrawn(hide(m, []))).toEqual(CLASSES);
  });

  it("leaves them off the sheet too, and lets the link's own setting win", () => {
    const sheet = (m: ModelState, refs: SheetReference[]) => sceneToSvg(buildSheetSceneFor(m, "s", { projectName: "P", backgrounds: { v: refs } }));
    const kept: SheetReference = { ...background, plan: { ...plan, layers: plan.layers.filter((l) => l.category !== "IFCDUCTSEGMENT") } };
    expect(sheet(hide(base(), ["duct"]), [background])).toBe(sheet(base(), [kept]));
    expect(sheet(base(), [background])).not.toBe(sheet(base(), [kept]));
    const m = run(hide(base(), FOUR), { type: "set_view_properties", viewId: "v", props: { references: { mep: { visible: true, halftone: true, categories: { IFCPIPESEGMENT: { visible: true } } } } } });
    expect(linkedDrawn(m)).toContain("IFCPIPESEGMENT");
    expect(linkedDrawn(m)).not.toContain("IFCPIPEFITTING");
  });
});

describe("the table of linked classes", () => {
  it("puts each IFC class under the category our own elements of that class draw under", () => {
    const registry = activeCategoryRegistry();
    let compared = 0;
    for (const cls of registry.classes.listClasses()) {
      const covered = cls.id.startsWith("mep.") && cls.ifc ? linkedClassViewCategories().get(cls.ifc.entity.toUpperCase()) : undefined;
      const own = registry.lineage(cls.id).find((id) => isViewCategory(id));
      if (!covered || !own || covered.length > 1) continue;
      expect([cls.id, covered]).toEqual([cls.id, [own]]);
      compared++;
    }
    expect(compared).toBeGreaterThanOrEqual(8);
  });

  it("names only real view categories, and covers every MEP class a linked plan draws", () => {
    for (const categories of linkedClassViewCategories().values()) for (const category of categories) expect(isViewCategory(category)).toBe(true);
    const drawn = Object.keys(linkedPlanDisplay().rules).filter((c) => /^IFC(FLOW|DUCT|PIPE|AIRTERMINAL|SANITARY|WASTE|VALVE|PUMP|TANK|FAN|DAMPER|BOILER|UNITARY|FIRESUPPRESSION|ENERGYCONVERSION)/.test(c));
    expect(drawn.length).toBeGreaterThan(15);
    expect(drawn.filter((c) => !linkedClassViewCategories().has(c))).toEqual([]);
  });

  it("takes each class from the trade that draws it, and waits for every trade that shares one", () => {
    expect(linkedClassViewCategories().get("IFCDUCTSEGMENT")).toEqual(["duct"]);
    expect([...(linkedClassViewCategories().get("IFCFLOWSEGMENT") ?? [])].sort()).toEqual(["duct", "pipe"]);
    expect(listDisciplines().filter((d) => d.linkedViewCategories).map((d) => d.id).sort()).toEqual(["electrical", "fire_protection", "mechanical", "plumbing"]);
  });

  it("leaves out a list it can't read and says which", () => {
    const read = readLinkedViewCategories({ duct: ["IfcDuctSegment"], ducts: ["IfcDuctFitting"], pipe: ["pipe"], equipment: "IfcFan" });
    expect([...read.classes]).toEqual([["duct", ["IFCDUCTSEGMENT"]]]);
    expect(read.problems).toEqual([
      'linkedViewCategories names "ducts", which is not a view category',
      "linkedViewCategories.pipe needs a list of IFC class names (IfcRailing)",
      "linkedViewCategories.equipment needs a list of IFC class names (IfcRailing)",
    ]);
  });
});
