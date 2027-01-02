/**
 * @jest-environment node
 *
 * A slab whose stored outline lost a corner is never sound. The site calculation gives what it gave before and names
 * the slab, so nothing passes. No truck path passes either, and it keeps the conflicts it had. The model is synthetic.
 */
import { DEFAULT_SETTINGS, MEASURE_RULE_POINT, ReadIndex, SURFACE_FACE_POINT, asElementId, commandSchema, draftElements, elementValues, elementsOfKind, executeCommand, fieldProviderRegistry, freezeElements, notingReads, slabClassMeasureRule, structureAboveAt, surfaceFaceKinds, withElementReads, withUpgradePolicy, type BimElement, type Command, type ElementId, type ModelState, type Primitive, type Revision, type Slab, type Vec2, type ViewElement } from "@permitzip/bim-kernel";
import { openSchedule } from "@permitzip/bim-kernel/schedules";
import { PackSet, contribute, definePack, runPackCalc, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { CIVIL_PACK, CIVIL_SITE_GRAPHICS_ROW, CIVIL_SITE_STATISTICS_TEMPLATE, CREATE_FEATURE_LINE, SITE_LAYOUT_CLASS, SITE_LAYOUT_PARAM, evaluateCivilSiteStatisticsForm, evaluateSiteStatistics, solveVehicleSweptPath, DESIGN_VEHICLES } from "../src";
import { buildingSlabs, mayLieWithin } from "../src/building-floors";
import { SITE_LINT_READS, cachedSiteStats } from "../src/site-zoning";
import { CIVIL_FIELD_PROVIDER } from "../src/fields";
import { SITE_EASEMENT_SCHEDULE } from "../src/schedules";

const SET = PackSet.create([CIVIL_PACK]);
type Pt = readonly [number, number];
const box = ([x0, y0]: Pt, [x1, y1]: Pt): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const slab = (elementId: string, min: Pt, max: Pt, more: { readonly offsetMm?: number; readonly levelId?: string; readonly hole?: Vec2[] } = {}): Command => ({
  type: "create_element", elementId, levelId: more.levelId ?? "L1", kind: "slab", size: { thicknessMm: 150 },
  placement: { kind: "area", outline: box(min, max), ...(more.hole ? { holes: [more.hole] } : {}) },
  ...(more.offsetMm ? { baseOffsetMm: more.offsetMm } : {}),
}) as Command;
const wall = (elementId: string, start: Vec2, end: Vec2, heightMm: number, baseOffsetMm = 0): Command =>
  ({ type: "create_element", elementId, levelId: "L1", kind: "wall", placement: { kind: "line", start, end }, size: { heightMm, thicknessMm: 200 }, ...(baseOffsetMm ? { baseOffsetMm } : {}) }) as Command;
const zone = (zoneId: string, purpose: string, min: Pt, max: Pt): Command => ({ type: "create_zone", zoneId, name: zoneId, purpose, outline: { levelId: "L1", outline: box(min, max) } });
const room = (roomId: string, min: Pt, max: Pt): Command =>
  ({ type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [], rooms: [{ roomId, number: roomId, name: roomId, outline: box(min, max) }] });

const run = (model: ModelState, command: Command): ModelState => {
  const next = executeCommand(model, command);
  if (!next.ok) throw new Error(`${command.type}: ${next.error.message}`);
  return next.model;
};
const build = (...commands: Command[]): ModelState => withPackSet(SET, () => withUpgradePolicy(() => true, () => [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 },
  zone("lot", SITE_LAYOUT_CLASS.parcel, [-60_000, -60_000], [60_000, 60_000]),
  ...commands,
].reduce<ModelState>((model, command) => run(model, command as Command), { modelId: "damaged-slab", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS })));

/** The commands refuse a damaged record, so change the stored one the way a bad file does. */
function store(model: ModelState, id: string, change: (el: Slab) => object): ModelState {
  const el = model.elements[id];
  if (el?.kind !== "slab") throw new Error(`no slab ${id}`);
  return { ...model, elements: Object.assign({ ...model.elements }, { [id]: { ...el, ...change(el) } }) };
}
/** A zone or a space with another outline. */
function withBounds(model: ModelState, id: string, outline: Vec2[] | undefined): ModelState {
  const el = model.elements[id];
  if (el?.kind !== "zone" && el?.kind !== "space") throw new Error(`no zone or space ${id}`);
  return { ...model, elements: Object.assign({ ...model.elements }, { [id]: { ...el, bounds: outline === undefined ? { kind: "outline" } : { ...el.bounds, outline } } }) };
}
/** The last corner lost from the outline only, so the placement still has them all. */
const outlineLost = (model: ModelState, id: string) => store(model, id, (el) => ({ outline: [...el.outline.slice(0, 3), {}] }));
const bothStoredAs = (model: ModelState, id: string, outline: unknown) => store(model, id, (el) => ({ outline, placement: { ...el.placement, outline } }));
const bothLost = (model: ModelState, id: string) => store(model, id, (el) => {
  const outline = [...el.outline.slice(0, 3), {}];
  return { outline, placement: { ...el.placement, outline } };
});

const limits = { maxFar: 5, maxImperviousPct: 90, minOpenSpacePct: 0, parkingRatioPer1000Sf: 0, requiredLoadingSpaces: 0 };
const statistics = (model: ModelState) => withPackSet(SET, () => evaluateSiteStatistics(model, limits));
const areas = (model: ModelState) => {
  const s = statistics(model);
  const m2 = (sqFt: number) => Math.round(sqFt * 0.09290304 * 10) / 10;
  return { floor: m2(s.totalGfaSqFt), footprint: m2(s.buildingFootprintSqFt), pass: s.overallPass, unread: (s.unmeasured ?? []).map((o) => o.id) };
};
function floorLabel(model: ModelState): string | undefined {
  const hints = { mode: "site_plan" as const, showLegend: false, showMetesAndBounds: false };
  const view: ViewElement = {
    id: "v" as ElementId, version: 1, authoredRev: {}, kind: "view", name: "Site", viewType: "floor_plan",
    cropMin: { x: -20_000, y: -20_000 }, cropMax: { x: 40_000, y: 20_000 }, props: { level: "L1", discipline: "civil", civilSite: hints },
  };
  const prims: Primitive[] = [];
  withPackSet(SET, () => CIVIL_SITE_GRAPHICS_ROW.draw({ model, view, shown: new Map(), toPaper: (p) => ({ x: 200 + p.x / 200, y: 150 - p.y / 200 }), scale: 200, window: { min: { x: 0, y: 0 }, max: { x: 500, y: 300 } }, prims }, hints));
  return prims.flatMap((p) => (p.kind === "text" && p.text.includes("GFA") ? [p.text] : []))[0];
}
const siteDataForm = (model: ModelState) => JSON.stringify(withPackSet(SET, () => evaluateCivilSiteStatisticsForm(model, { kind: "civil_site_statistics", template: CIVIL_SITE_STATISTICS_TEMPLATE })));
const drawRoute = (model: ModelState, [x0, y0]: Pt, [x1, y1]: Pt): ModelState => {
  const path = commandSchema.parse({ type: CREATE_FEATURE_LINE, id: "drive", name: "Truck", role: "swept_path", closed: false, levelId: "L1", vertices: [[x0, y0], [x1, y1]].map(([xMm, yMm]) => ({ xMm, yMm, elevationMm: 0 })) }) as Command;
  return withPackSet(SET, () => withUpgradePolicy(() => true, () => run(model, path)));
};
const routeFindings = (model: ModelState) => runPackLint(model, SET).filter((f) => f.rule === "civil.swept_path_conflict");
/** A fire truck driven straight from one point to another: the calculation and the model check. A route is new work unless it starts in the existing phase. */
function truck(model: ModelState, from: Pt, to: Pt, phaseCreated?: string) {
  const drawn = drawRoute(model, from, to);
  const withPath: ModelState = phaseCreated ? { ...drawn, elements: Object.assign({ ...drawn.elements }, { drive: { ...drawn.elements["drive"], phaseCreated } }) } : drawn;
  const done = runPackCalc(SET, { calc: "civil.swept_path", inputs: { featureLineId: "drive" }, model: withPath });
  if (!done.ok) throw new Error(done.reason);
  const detail = done.run.detail as { pass: boolean; conflicts: readonly { obstacleId: string; raisedMm?: number }[]; checked: { solids: { unreadIds?: readonly string[]; overhead: number } } };
  return {
    status: done.run.values.find((v) => v.key === "status")?.value, pass: detail.pass,
    hits: detail.conflicts.map((c) => c.obstacleId), raised: detail.conflicts.map((c) => c.raisedMm), unread: detail.checked.solids.unreadIds ?? [], overhead: detail.checked.solids.overhead,
    note: /Not checked: \d+ whose [^"]*?again\./.exec(JSON.stringify(done.run))?.[0],
    // Read on demand: model checks outside Civil stop at an outline stored as null or with an empty slot.
    get findings() { return routeFindings(withPath); },
    get lint() { return this.findings.map((f) => `${f.severity}: ${f.message}`); },
  };
}

const FLOOR = slab("floor", [0, 0], [10_000, 5_000]);
const SHELL = box([0, 0], [10_000, 5_000]).map((p, i, ring) => wall(`w-${i}`, p, ring[(i + 1) % 4] ?? p, 3500));
const PASSED = { status: "PASS", pass: true, hits: [], unread: [], lint: [] };
const notRead = (id: string) => ({ status: "NOT_EVALUATED", pass: false, hits: [], unread: [id], note: `Not checked: 1 whose shape could not be read (${id}). Redraw it and check again.`, lint: [`warning: Vehicle path not cleared: could not read the shape of ${id}.`] });
/** A conflict, and any damaged slabs named beside it. */
const conflict = (id: string, ...unread: string[]) => ({ status: "CONFLICT", pass: false, hits: [id], unread, lint: [expect.stringMatching(/^error: /), ...unread.flatMap((u) => notRead(u).lint)] });
/** The floor with its last corner lost and this placement, which may be out of date. */
const placedAs = (outline: Vec2[]) => store(outlineLost(build(FLOOR), "floor"), "floor", (el) => ({ placement: { ...el.placement, outline } }));
const NOTCHED = [[0, 0], [3_000, 0], [3_000, 3_000], [7_000, 3_000], [7_000, 0], [10_000, 0], [10_000, 5_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
const NO_AREA = [[0, 0], [10_000, 0], [10_000, 5_000], [10_000, 0]].map(([x = 0, y = 0]) => ({ x, y }));
/** The floor's outline with a hole where a corner was, which only a model in memory can have. */
const holed = (index = 2): Vec2[] => {
  const outline = box([0, 0], [10_000, 5_000]);
  delete outline[index];
  return outline;
};

describe("a truck path near a damaged slab", () => {
  const LOST_CORNER = [[-10_000, 4_000], [1_500, 4_000]] as const;
  const BESIDE = [[0, -3_000], [9_144, -3_000]] as const;
  const UNDER = [[8_000, -12_000], [8_000, 12_000]] as const;

  it("passes nothing through a building's lost corner", () => {
    const model = build(FLOOR);
    expect(truck(model, ...LOST_CORNER)).toMatchObject(conflict("floor"));
    for (const damage of [outlineLost, bothLost]) expect(truck(damage(model, "floor"), ...LOST_CORNER)).toMatchObject(notRead("floor"));
  });

  it("passes nothing beside a damaged building, whatever its placement says", () => {
    expect(truck(build(FLOOR), ...BESIDE)).toMatchObject(PASSED);
    for (const model of [outlineLost(build(FLOOR), "floor"), bothLost(build(FLOOR), "floor"), placedAs(NO_AREA), placedAs(box([20_000, 20_000], [21_000, 21_000]))]) {
      expect(truck(model, ...BESIDE)).toMatchObject(notRead("floor"));
    }
    for (const outline of [[], box([0, 0], [10_000, 5_000]).slice(0, 2)]) {
      expect(truck(bothStoredAs(build(FLOOR), "floor", outline), ...BESIDE)).toMatchObject(notRead("floor"));
    }
    expect(truck(bothStoredAs(build(FLOOR), "floor", null), ...BESIDE).status).toBe("NOT_EVALUATED");
  });

  it.each([["is out of date", NOTCHED], ["has no area", NO_AREA]])("keeps the conflict its other corners show when the placement %s", (_, outline) => {
    expect(truck(placedAs(outline), [5_000, -12_000], [5_000, -1_800])).toMatchObject(conflict("floor"));
  });

  it("passes nothing on damaged paving: a post standing on it, a clear drive, and an unreadable opening", () => {
    // The paving is 600 mm down and the post's top is level with the floor: flush unless the paving is found.
    const low = build(slab("site-slab-p", [-20_000, -12_000], [30_000, 0], { offsetMm: -600 }), wall("post", { x: 4_000, y: -3_500 }, { x: 4_000, y: -2_500 }, 600, -600));
    expect(truck(low, ...BESIDE)).toMatchObject(conflict("post"));
    for (const damage of [outlineLost, bothLost]) expect(truck(damage(low, "site-slab-p"), ...BESIDE)).toMatchObject(notRead("site-slab-p"));

    const clear = build(slab("site-slab-p", [-4_000, -8_000], [14_000, -2_000]));
    const over = (m: ModelState) => truck(m, [0, -6_000], [9_144, -6_000]);
    expect(over(clear)).toMatchObject(PASSED);
    const badOpening = store(clear, "site-slab-p", (el) => ({ placement: { ...el.placement, holes: [[{ x: 1_000, y: -4_000 }, { x: 2_000, y: -4_000 }, {}]] } }));
    for (const model of [outlineLost(clear, "site-slab-p"), bothStoredAs(clear, "site-slab-p", []), badOpening]) expect(over(model)).toMatchObject(notRead("site-slab-p"));
  });

  it.each([["on lower paving", [slab("site-slab-low", [-20_000, -12_000], [30_000, 12_000])]], ["with nothing modelled under it", []]])("keeps a curb inside an opening %s", (_, below) => {
    const model = build(slab("site-slab-curb", [3_000, 600], [4_000, 1_100], { offsetMm: 150 }), ...below,
      slab("site-slab-p", [-20_000, -12_000], [30_000, 12_000], { offsetMm: 300, hole: box([-15_000, -6_000], [25_000, 6_000]) }));
    expect(truck(model, [0, 0], [9_144, 0])).toMatchObject({ ...conflict("site-slab-curb"), raised: [150] });
    for (const damage of [outlineLost, bothLost]) {
      expect(truck(damage(model, "site-slab-p"), [0, 0], [9_144, 0])).toMatchObject({ ...conflict("site-slab-curb", "site-slab-p"), raised: [150] });
    }
  });

  it("passes nothing under a damaged upper floor either", () => {
    const upper = build(slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }));
    expect(truck(upper, ...UNDER)).toMatchObject({ ...PASSED, overhead: 1 });
    for (const damage of [outlineLost, bothLost]) expect(truck(damage(upper, "upper"), ...UNDER)).toMatchObject(notRead("upper"));
  });

  it.each([["no placement", () => null], ["no outline and no level in its placement", (el: Slab) => ({ ...el.placement, outline: null, levelId: "gone" })]])("doesn't stop at a slab stored with %s and a level that isn't text", (_, placement) => {
    const model = store(build(FLOOR), "floor", (el) => ({ outline: null, partition: { ...el.partition, level: 2 }, placement: placement(el) }));
    expect(truck(model, ...BESIDE)).toMatchObject({ status: "NOT_EVALUATED", pass: false, unread: ["floor"] });
  });

  it("names two of many damaged slabs in the model check, and says how many more", () => {
    const ids = [1, 2, 3, 4].map((n) => `0b5f3c1e-7a52-4c8e-9d10-00000000000${n}`);
    const model = ids.reduce((m, id) => bothLost(m, id), build(...ids.map((id, i) => slab(id, [0, 10_000 * i], [10_000, 10_000 * i + 5_000]))));
    expect(truck(model, ...BESIDE).lint).toEqual([`warning: Vehicle path not cleared: could not read the shape of ${ids[0]}, ${ids[1]} and 2 more.`]);
  });

  it("keeps the model check short with many damaged slabs or a long id", () => {
    const ids = Array.from({ length: 30 }, (_, n) => `0b5f3c1e-7a52-4c8e-9d10-0000000000${n + 10}`);
    const model = ids.reduce((m, id) => bothLost(m, id), build(...ids.map((id, i) => slab(id, [0, 10_000 * i], [10_000, 10_000 * i + 5_000]))));
    const [finding] = truck(model, ...BESIDE).findings;
    expect(finding?.elementIds).toEqual([...ids.slice(0, 20), "drive"]);
    // The finding's own id counts them all, so accepting it doesn't accept one damaged later.
    expect(finding?.id).toContain("#group:31:");

    const long = `slab-${"x".repeat(119)}`;
    expect(truck(bothLost(build(slab(long, [0, 0], [10_000, 5_000])), long), ...BESIDE).lint).toEqual([`warning: Vehicle path not cleared: could not read the shape of slab-${"x".repeat(34)}….`]);
  });

  it("keeps the error for a route with no length", () => {
    const model = drawRoute(build(FLOOR), [0, -3_000], [0, -3_000]);
    expect(routeFindings(model).map((f) => f.severity)).toEqual(["error"]);
    expect(runPackCalc(SET, { calc: "civil.swept_path", inputs: { featureLineId: "drive" }, model }).ok).toBe(false);
  });

  it("passes nothing where the shape of a part on the way can't be read", () => {
    const box3 = { min: { x: 4_000, y: -200, z: 0 }, max: { x: 4_400, y: 200, z: 1_000 } };
    const model = build(wall("bollard", { x: 20_000, y: 20_000 }, { x: 21_000, y: 20_000 }, 1_000));
    const drive = (pieces: () => never[]) => withPackSet(SET, () => solveVehicleSweptPath([{ x: 0, y: 0 }, { x: 9_144, y: 0 }], DESIGN_VEHICLES.fire_apparatus, { model, solidsNear: () => [{ id: "bollard", box: box3, pieces }] }));
    expect(drive(() => [])).toMatchObject({ pass: true, checked: { solids: { unread: 0 } } });
    expect(drive(() => { throw new Error("no shape"); })).toMatchObject({ pass: false, conflicts: [], checked: { solids: { unread: 1, unreadIds: ["bollard"] } } });
  });

  it("leaves a building demolished before the truck comes as it was", () => {
    const demolished = store(build(FLOOR), "floor", () => ({ phaseCreated: "phase-existing", phaseDemolished: "phase-new" }));
    for (const damage of [outlineLost, bothLost]) {
      expect(truck(damage(demolished, "floor"), ...LOST_CORNER)).toMatchObject(PASSED);
      expect(truck(damage(demolished, "floor"), [5_000, -12_000], [5_000, -1_800])).toMatchObject(conflict("floor"));
    }
  });
});

/**
 * Every pairing of a damaged outline with a placement, driven four ways past a curb, along a route that is there from the existing phase on.
 * `phased`: the slab goes in the new phase, and paving 2.5 m up comes.
 * Every conflict is listed, S for the slab and K for the curb. With none, P: main passed. N: not evaluated.
 */
const CURB = slab("site-slab-curb", [2_600, 1_600], [3_600, 1_800], { offsetMm: 150 });
const OUTLINES = { "one corner lost": [...box([0, 0], [10_000, 5_000]).slice(0, 3), {}], "two corners": box([0, 0], [10_000, 5_000]).slice(0, 2), "an empty list": [] };
const PLACEMENTS = { intact: box([0, 0], [10_000, 5_000]), stale: box([15_000, -2_000], [30_000, 2_000]), "also damaged": [...box([0, 0], [10_000, 5_000]).slice(0, 3), {}], none: null };
const DRIVES: Record<string, readonly [Pt, Pt]> = { across: [[8_000, -12_000], [8_000, 12_000]], "at the lost corner": [[-10_000, 4_000], [1_500, 4_000]], beside: [[0, -3_000], [9_144, -3_000]], "over the curb": [[0, 1_000], [9_144, 1_000]] };
function results(id: string, offsetMm: number, rise: number, phased: boolean): Map<string, string> {
  const base = store(build(slab(id, [0, 0], [10_000, 5_000], { offsetMm }), CURB, ...(phased ? [slab("site-slab-new", [-50_000, -50_000], [50_000, 50_000], { offsetMm: 2_500 })] : [])), "site-slab-curb", () => ({ phaseCreated: "phase-existing" }));
  const model = phased ? store(store(base, "site-slab-new", () => ({ phaseCreated: "phase-new" })), id, () => ({ phaseCreated: "phase-existing", phaseDemolished: "phase-new" })) : base;
  const found = new Map<string, string>();
  for (const [o, outline] of Object.entries(OUTLINES)) for (const [p, placed] of Object.entries(PLACEMENTS)) for (const [d, drive] of Object.entries(DRIVES)) {
    if (!placed && (offsetMm || rise)) continue;
    const damaged = store(model, id, (el) => ({ outline, placement: placed ? { ...el.placement, outline: placed, ...(rise ? { slope: { directionDeg: 0, rise } } : {}) } : undefined }));
    const t = truck(damaged, ...drive, "phase-existing");
    found.set(`${o}, placement ${p}, ${d}`, t.hits.length ? t.hits.map((hit) => (hit === id ? "S" : hit === "site-slab-curb" ? "K" : hit)).sort().join("") : t.status === "NOT_EVALUATED" ? "N" : "P");
  }
  return found;
}

// Outlines from left to right, split by "|"; placements, split by ","; then drives, in the order above. A slab with no placement has no slope and no height, so only the first and fifth rows list one. These are main's results before this rule (11e105d2c).
const BEFORE: readonly (readonly [string, string, number, number, string])[] = [
  ["building slab, on the ground, flat", "floor", 0, 0,
    "S P P KS, S P P KS, S P P KS, S P P KS | P P P K, P P P K, P P P K, P P P K | P P P K, P P P K, P P P K, P P P K"],
  ["building slab, on the ground, sloped", "floor", 0, 0.1,
    "S P P KS, S P P KS, S P P KS | S S P KS, P P P K, P P P K | S S P KS, P P P K, P P P K"],
  ["building slab, overhead, flat", "floor", 4_000, 0,
    "S P P KS, S P P KS, S P P KS | P P P K, P P P K, P P P K | P P P K, P P P K, P P P K"],
  ["building slab, overhead, sloped", "floor", 4_000, 0.1,
    "S P P KS, S P P KS, S P P KS | P P P K, P P P K, P P P K | P P P K, P P P K, P P P K"],
  ["site slab, on the ground, flat", "site-slab-x", 0, 0,
    "P P P K, P P P K, P P P K, P P P K | P P P K, P P P K, P P P K, P P P K | P P P K, P P P K, P P P K, P P P K"],
  ["site slab, on the ground, sloped", "site-slab-x", 0, 0.1,
    "S P P KS, P P P K, S P P KS | S P P KS, P P P K, P P P K | P P P K, P P P K, P P P K"],
  ["site slab, overhead, flat", "site-slab-x", 4_000, 0,
    "S P P KS, S P P KS, S P P KS | S P P KS, P P P K, P P P K | P P P K, P P P K, P P P K"],
  ["site slab, overhead, sloped", "site-slab-x", 4_000, 0.1,
    "S P P KS, S P P KS, S P P KS | S P P KS, P P P K, P P P K | P P P K, P P P K, P P P K"],
];

it.each(BEFORE)("gives exactly main's conflicts near a damaged %s, and never passes without one", (_, id, offsetMm, rise, before) => {
  for (const phased of [false, true]) {
    const found = results(id, offsetMm, rise, phased);
    const now = before.replaceAll("P", "N").split(/[ ,|]+/);
    expect([...found]).toEqual([...found.keys()].map((name, i) => [name, now[i]]));
  }
});

it.each([0, 1, 2, 3])("retains conflicts but measures no area when corner %i is absent", (index) => {
  const alone = bothStoredAs(build(FLOOR), "floor", holed(index));
  expect(areas(alone)).toEqual({ floor: 0, footprint: 0, pass: false, unread: ["floor"] });
  expect(truck(alone, [0, -3_000], [9_144, -3_000])).toMatchObject({ status: "NOT_EVALUATED", pass: false, unread: ["floor"] });
  expect(truck(alone, [5_000, -12_000], [5_000, 12_000])).toMatchObject({ status: "CONFLICT", pass: false, hits: ["floor"] });
  const second = bothStoredAs(build(FLOOR, slab("sound", [12_000, 0], [22_000, 5_000])), "floor", holed(index));
  expect(floorLabel(second)).toContain("GFA (INCOMPLETE)");
  expect(siteDataForm(second)).toContain("INCOMPLETE");
  for (const outline of [holed(index), box([0, 0], [10_000, 5_000]).map((p, i) => (i === index ? null : p))]) {
    const withCurb = store(build(FLOOR, CURB), "floor", () => ({ outline }));
    expect(truck(withCurb, [0, 1_000], [9_144, 1_000], "phase-existing").hits).toEqual(["floor", "site-slab-curb"]);
  }
});

it.each([[], holed(0), box([0, 0], [10_000, 5_000])].map(outline => ({ outline })))("ignores a deleted slab in classification, totals, drawing and route checks ($#)", ({ outline }) => {
  const wing = slab("wing", [12_000, 0], [22_000, 5_000]);
  const intact = build(wing);
  const deleted = store(build(wing, FLOOR), "floor", () => ({ outline, deleted: true }));
  expect(statistics(deleted)).toEqual(statistics(intact));
  expect(siteDataForm(deleted)).toEqual(siteDataForm(intact));
  expect(floorLabel(deleted)).toEqual(floorLabel(intact));
  expect(truck(deleted, [5_000, -12_000], [5_000, 12_000])).toMatchObject({ status: "PASS", pass: true, unread: [], hits: [] });
});

describe("the site's areas with a damaged slab", () => {
  it.each([["a lost corner", (m: ModelState) => bothLost(m, "floor")], ["a corner lost from the outline only", (m: ModelState) => outlineLost(m, "floor")], ["a placement with no area", () => placedAs(NO_AREA)],
    ["no list", (m: ModelState) => bothStoredAs(m, "floor", null)], ["two corners", (m: ModelState) => bothStoredAs(m, "floor", box([0, 0], [10_000, 5_000]).slice(0, 2))],
  ])("leaves out and names a floor stored with %s", (_, damage) => {
    expect(areas(build(FLOOR))).toEqual({ floor: 50, footprint: 50, pass: true, unread: [] });
    expect(areas(damage(build(FLOOR)))).toEqual({ floor: 0, footprint: 0, pass: false, unread: ["floor"] });
  });

  it.each([["standing apart", [20_000, 0], [26_000, 5_000]], ["built against the slab", [10_000, 0], [16_000, 5_000]]] as [string, Pt, Pt][])("keeps a building drawn only as a room, %s, and marks its area incomplete", (_, min, max) => {
    const model = build(FLOOR, room("other", min, max));
    for (const m of [outlineLost(model, "floor"), bothLost(model, "floor")]) {
      expect(truck(m, [max[0] + 6_000, 2_500], [max[0] - 1_000, 2_500])).toMatchObject(conflict("other", "floor"));
      expect(areas(m)).toEqual({ floor: 30, footprint: 30, pass: false, unread: ["floor"] });
      expect(siteDataForm(m)).toContain("INCOMPLETE");
      expect(floorLabel(m)).toBeUndefined(); // no floor slab to label
    }
  });

  it("counts no strip twice where a damaged floor overlaps a sound one by 10 mm", () => {
    const model = outlineLost(build(FLOOR, slab("wing", [9_990, 0], [19_990, 5_000])), "wing");
    expect(areas(model)).toEqual({ floor: 50, footprint: 50, pass: false, unread: ["wing"] });
    expect(floorLabel(model)).toMatch(/^538 .*\(INCOMPLETE\)$/);
  });

  it.each([["L1", 50], ["L2", 100]])("marks the floor area incomplete for a damaged pad on %s, which may be a floor", (levelId, floor) => {
    const upper: Command[] = [slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), { type: "create_space", spaces: [{ spaceId: "S2", number: "S2", name: "Open", levelId: "L2", outline: box([2_000, 1_000], [8_000, 4_000]) }] } as Command];
    const model = build(FLOOR, ...SHELL, ...(levelId === "L2" ? upper : []), slab("pad", [8_000, -2_100], [10_000, -100], { levelId }));
    const damaged = bothLost(model, "pad");
    for (const print of [floorLabel, siteDataForm]) {
      expect(print(model)).not.toContain("INCOMPLETE");
      expect(print(damaged)).toContain("INCOMPLETE");
    }
    expect(areas(damaged)).toMatchObject({ floor, pass: false, unread: ["pad"] });
  });

  it("names a damaged roof that may cover a deck, since a covered deck is a floor", () => {
    const roofed = store(build(FLOOR, ...SHELL, slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), slab("cover", [0, 0], [10_000, 5_000], { levelId: "L2", offsetMm: 4_000 })), "cover", () => ({ role: "roof" }));
    expect(areas(roofed)).toMatchObject({ floor: 100, pass: true, unread: [] });
    expect(areas(bothLost(roofed, "cover"))).toEqual({ floor: 50, footprint: 50, pass: false, unread: ["cover"] });
    expect(floorLabel(bothLost(roofed, "cover"))).toContain("(INCOMPLETE)");
    // A deleted roof covers nothing, whole or damaged.
    for (const model of [roofed, outlineLost(roofed, "cover"), store(roofed, "cover", () => ({ outline: holed() }))]) {
      expect(areas(store(model, "cover", () => ({ deleted: true })))).toEqual({ floor: 50, footprint: 50, pass: true, unread: [] });
    }
  });
});

/** Two storeys, a stoop, an upper landing and a roof, on a lot that breaks every limit, or meets every one. */
function lotWith(breaks: boolean): ModelState {
  const P = SITE_LAYOUT_PARAM;
  const set = (id: string, values: Record<string, string | number>): Command => ({ type: "set_element_values", elementIds: [id], values });
  const limitsSet = { [P.maxFar]: breaks ? 0.1 : 5, [P.maxImperviousPct]: breaks ? 5 : 90, [P.minOpenSpacePct]: breaks ? 98 : 0, [P.parkingRatioPer1000Sf]: breaks ? 50 : 1, [P.requiredLoadingSpaces]: breaks ? 1 : 0 };
  const space: Command = { type: "create_space", spaces: [{ spaceId: "S2", number: "S2", name: "Open", levelId: "L2", outline: box([2_000, 1_000], [8_000, 4_000]) }] } as Command;
  const model = build(FLOOR, ...SHELL, slab("shed", [12_000, 0], [15_000, 5_000]), slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), space,
    slab("stoop", [4_000, -1_100], [5_000, -100]), slab("landing", [8_000, -2_100], [10_000, -100], { levelId: "L2" }), slab("roof", [0, 0], [10_000, 5_000], { levelId: "L2", offsetMm: 4_000 }),
    zone("bay", SITE_LAYOUT_CLASS.parkingBay, [-9_000, -9_000], [9_000, -4_000]), set("bay", { [P.stallCount]: 6, [P.adaStallCount]: breaks ? 0 : 1, [P.adaVanStallCount]: breaks ? 0 : 1 }),
    zone("setback", SITE_LAYOUT_CLASS.setback, breaks ? [2_000, -3_000] : [-20_000, -20_000], [30_000, 30_000]),
    zone("easement", SITE_LAYOUT_CLASS.easement, breaks ? [6_000, -20_000] : [40_000, -20_000], breaks ? [14_000, 20_000] : [45_000, 20_000]));
  const small = breaks ? box([-10_000, -10_000], [20_000, 10_000]) : box([-60_000, -60_000], [60_000, 60_000]);
  const sized = withBounds(model, "lot", small);
  return store(withPackSet(SET, () => withUpgradePolicy(() => true, () => run(sized, set("lot", limitsSet)))), "roof", () => ({ role: "roof" }));
}
const FINDINGS = [["FAR", /^error: Provided FAR/], ["impervious", /^error: Impervious/], ["open space", /^error: Open space/], ["parking", /^error: Provided parking/], ["loading", /^error: Provided loading/], ["ADA", /^error: Provided ADA/],
  ["setback", /^error: .*setback envelope/], ["easement", /^error: .*easements/], ["totals", /^warning: The model totals/], ["unread", /^warning: The areas may leave out/],
  ["check: total", /^check: .*total \d/], ["check: ADA", /^check: .*ADA \d/], ["check: loading", /^check: .*loading \d/], ["check: setback", /^check: .*encroaches/], ["check: easement", /^check: .*overlaps/]] as const;
/** Every error and warning of the site calculation and its three model checks, by name, and the status of each row of the printed form. */
function outcome(model: ModelState, checks = true): { readonly found: string; readonly form: string } {
  const done = runPackCalc(SET, { calc: "civil.site_statistics", inputs: {}, model });
  if (!done.ok) throw new Error(done.reason);
  const lint = !checks ? [] : runPackLint(model, SET).filter((f) => ["civil.parking_ada_compliance", "civil.setback_encroachment", "civil.easement_building_conflict"].includes(f.rule));
  const said = [...done.run.issues.map((i) => `${i.severity}: ${i.message}`), ...lint.map((f) => `check: ${f.message}`)];
  const { rows } = withPackSet(SET, () => evaluateCivilSiteStatisticsForm(model, { kind: "civil_site_statistics", template: CIVIL_SITE_STATISTICS_TEMPLATE })).grid;
  return { found: FINDINGS.flatMap(([name, words]) => (said.some((m) => words.test(m)) ? [name] : [])).join(", "), form: rows.map((row) => row.at(-1)).join(", ") };
}
/** How a damaged file stored a slab's outline. */
const DAMAGE = { "one corner lost": (ring: readonly Vec2[]) => [...ring.slice(0, 3), {}], "two corners": (ring: readonly Vec2[]) => ring.slice(0, 2), "an empty list": () => [] };
/** Everything the site calculation says, in one text. */
const said = (model: ModelState): string => {
  const done = runPackCalc(SET, { calc: "civil.site_statistics", inputs: {}, model });
  if (!done.ok) throw new Error(done.reason);
  return done.run.issues.map((i) => i.message).join("\n");
};
const damagedAs = (model: ModelState, id: string, how: keyof typeof DAMAGE, slope?: object) => store(model, id, (el) => {
  const outline = DAMAGE[how](el.outline);
  return { outline, placement: { ...el.placement, outline, ...(slope ? { slope } : {}) } };
});

const EVERY = "FAR, impervious, open space, parking, loading, ADA, setback, easement, check: total, check: ADA, check: loading, check: setback, check: easement";
const FAILS = "INFO, INFO, FAIL, FAIL, FAIL, FAIL, FAIL, FAIL, INFO";
const PASSES = "INFO, INFO, PASS, PASS, PASS, PASS, PASS, PASS, INFO";
/** Failures provable on the measured buildings alone, and the original status rows on a lot within the limits. */
const MAIN: readonly (readonly [string, readonly (keyof typeof DAMAGE)[], string, string, string, string])[] = [
  ["roof", ["one corner lost", "two corners", "an empty list"], EVERY, FAILS, "", PASSES],
  ["landing", ["one corner lost", "two corners", "an empty list"], EVERY, FAILS, "", PASSES],
  ["stoop", ["two corners", "an empty list"], EVERY, FAILS, "", PASSES],
  ["stoop", ["one corner lost"], EVERY, FAILS, "totals, unread", "INFO, INFO, PASS, CHECK SCOPE, CHECK SCOPE, PASS, PASS, CHECK SCOPE, INFO"],
  ["floor", ["two corners", "an empty list"], EVERY.replace(" setback,", "").replace(" check: setback,", ""), FAILS, "", PASSES],
  ["floor", ["one corner lost"], EVERY, FAILS, "totals, unread", "INFO, INFO, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, PASS, CHECK SCOPE, INFO"],
  ["upper", ["two corners", "an empty list"], EVERY, FAILS, "", PASSES],
  ["upper", ["one corner lost"], EVERY, FAILS, "totals, unread", "INFO, INFO, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, PASS, PASS, INFO"],
];

describe("the site calculation on a lot with a damaged slab", () => {
  const lots = [lotWith(true), lotWith(false)] as const;
  const names = (found: string) => found.split(", ").filter(Boolean).sort();

  it("gives every failure, or none, with no damage", () => {
    expect(lots.map((lot) => outcome(lot))).toEqual([{ found: EVERY, form: FAILS }, { found: "", form: PASSES }]);
  });

  it.each(MAIN)("retains measured failures with a damaged %s stored with %j, and names it", (id, hows, ...main) => {
    for (const how of hows) for (const [i, lot] of lots.entries()) {
      const damaged = damagedAs(lot, id, how), now = outcome(damaged);
      expect(names(now.found)).toEqual([...new Set([...names(main[2 * i] ?? ""), "unread"])].sort());
      // Preserve known failures and the independent accessible-stall check.
      const expected = (main[2 * i + 1] ?? "").split(", ").map((status, index) =>
        index === 1 || (status === "PASS" && index !== 6) ? "INCOMPLETE" : status);
      expect(now.form).toBe(expected.join(", "));
      expect(statistics(damaged).controlBasis.incompleteFloorArea).toBe(true);
      expect(areas(damaged)).toMatchObject({ pass: false, unread: [id] });
    }
  });
});

/** A 450 m2 lot that breaks five limits with one 50 m2 floor. */
function smallLot(...commands: Command[]): ModelState {
  const P = SITE_LAYOUT_PARAM;
  const model = build(...commands, { type: "set_element_values", elementIds: ["lot"], values: { [P.maxFar]: 0.05, [P.maxImperviousPct]: 5, [P.minOpenSpacePct]: 95, [P.parkingRatioPer1000Sf]: 3, [P.requiredLoadingSpaces]: 1 } });
  return withBounds(model, "lot", box([-5_000, -5_000], [25_000, 10_000]));
}
it.each([
  ["a second floor has a hole in its outline", () => store(smallLot(slab("sound", [12_000, 0], [22_000, 5_000]), FLOOR), "floor", (el) => ({ outline: holed(), placement: { ...el.placement, outline: holed() } }))],
  ["a space has an empty outline beside a sound room", () => withBounds(smallLot(room("rm", [0, 0], [10_000, 5_000]), { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box([12_000, 0], [15_000, 3_000]) }] } as Command), "sp", [])],
])("keeps the five errors when %s", (name, make) => {
  expect(outcome(make(), false).found).toBe(`FAR, impervious, open space, parking, loading${name.includes("hole") ? ", unread" : ""}`);
});

it.each(["one corner lost", "two corners", "an empty list"] as const)("does not count a roof as evidence of a zoning failure after %s on the floor below", (how) => {
  const P = SITE_LAYOUT_PARAM;
  const set = (id: string, values: Record<string, number>): Command => ({ type: "set_element_values", elementIds: [id], values });
  const sound = withBounds(build(slab("ground", [0, 0], [5_000, 5_000]), slab("deck", [4_000, 4_000], [14_000, 9_000], { offsetMm: 4_000 }),
    zone("bay", SITE_LAYOUT_CLASS.parkingBay, [-4_000, -4_000], [-1_000, 1_000]), set("bay", { [P.stallCount]: 1, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 }),
    set("lot", { [P.maxFar]: 0.08, [P.maxImperviousPct]: 12, [P.minOpenSpacePct]: 88, [P.parkingRatioPer1000Sf]: 3, [P.requiredLoadingSpaces]: 0 })), "lot", box([-5_000, -5_000], [25_000, 10_000]));
  expect(outcome(sound).form).toBe("INFO, INFO, PASS, PASS, PASS, PASS, PASS, CHECK SCOPE, INFO");
  // Its remaining corners do not reach under the deck, so the measured area doubles.
  const damaged = how === "one corner lost"
    ? bothStoredAs(sound, "ground", box([0, 0], [5_000, 5_000]).map((p, i) => (i === 2 ? null : p)) as Vec2[])
    : damagedAs(sound, "ground", how);
  expect(areas(damaged)).toMatchObject({ floor: 50, pass: false, unread: ["ground"] });
  expect(outcome(damaged, false)).toEqual({ found: "totals, unread", form: "INFO, INCOMPLETE, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, PASS, CHECK SCOPE, INFO" });
});

it("still fails a limit when a slab with too few corners can't turn a counted floor into a roof", () => {
  const lot = smallLot(FLOOR, slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), slab("lost", [12_000, 0], [17_000, 5_000]));
  for (const how of ["two corners", "an empty list"] as const) {
    const damaged = damagedAs(lot, "lost", how);
    expect(outcome(damaged, false).found).toBe("FAR, impervious, open space, parking, loading, unread");
    expect(areas(damaged)).toMatchObject({ floor: 100, pass: false, unread: ["lost"] });
  }
});

it("reads the one sound floor beside damaged records of other kinds", () => {
  const space = { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box([12_000, 0], [15_000, 3_000]) }] } as Command;
  const lot = damagedAs(smallLot(FLOOR, slab("lost", [12_000, 0], [17_000, 5_000]), space), "lost", "an empty list");
  const { sp, lost } = lot.elements;
  const room = { kind: "room", id: "rm", outline: box([0, 0], [10_000, 5_000]), partition: { level: 1 } };
  const damaged = [{ sp: { ...sp, bounds: null } }, { sp: { ...sp, bounds: "none" } }, { sp: { ...sp, bounds: { kind: "outline", outline: null } } }, { rm: room }, { lost: { ...lost, partition: { level: 1 } } }, { lost: { ...lost, size: null, placement: null } }];
  for (const records of damaged) {
    const model = { ...lot, elements: { ...lot.elements, ...records } } as unknown as ModelState;
    expect(buildingSlabs(model).floors.map((s) => s.id)).toEqual(["floor"]);
  }
});

it("still fails a limit on a lone upper floor with a space on it when the slab below has no corners", () => {
  const upper = (at: readonly [Pt, Pt]) => ({ type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L2", outline: box(...at) }] }) as Command;
  const lot = (at: readonly [Pt, Pt]) => damagedAs(smallLot(FLOOR, slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), upper(at)), "floor", "an empty list");
  expect(outcome(lot([[1_000, 1_000], [9_000, 4_000]]), false).found).toContain("FAR");
  // Off the slab, the space doesn't show that anyone uses it. Nothing shows a use of the slab below either, so the upper one is still a floor.
  expect(outcome(lot([[12_000, 0], [15_000, 3_000]]), false).found).toContain("FAR");
});

it("still fails a limit when nothing is in use at the height of a slab with no corners", () => {
  const space = { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L2", outline: box([12_000, 0], [15_000, 3_000]) }] } as Command;
  const lot = smallLot(FLOOR, slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), slab("lost", [0, 0], [10_000, 5_000]), space);
  expect(outcome(damagedAs(lot, "lost", "an empty list"), false).found).toContain("FAR");
});

it("still reports missing loading spaces when a counted floor may be a roof", () => {
  const lot = smallLot(slab("sound", [12_000, 0], [16_000, 5_000]), FLOOR, slab("deck", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }));
  // The sound floor alone needs more stalls than there are.
  expect(outcome(damagedAs(lot, "floor", "an empty list"), false).found).toBe("parking, loading, totals, unread");
});

// Each lot breaks five limits with every slab whole, and the damage can't make a counted floor a roof.
const LOW = slab("low", [0, 0], [5_000, 5_000]), ABOVE = slab("above", [0, 0], [10_000, 5_000], { levelId: "L2" });
it.each<[string, () => ModelState]>([
  ["a wall stands on the upper slab", () => damagedAs(smallLot(FLOOR, slab("above", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }), wall("w", { x: 1_000, y: 2_000 }, { x: 9_000, y: 2_000 }, 3_000, 4_000)), "floor", "two corners")],
  ["the room below isn't at the damaged slab's height", () => damagedAs(smallLot(slab("low", [0, 0], [5_000, 5_000], { offsetMm: -4_000 }), ABOVE, slab("wing", [12_000, 0], [22_000, 5_000]), room("rm", [13_000, 1_000], [21_000, 4_000])), "low", "one corner lost")],
  ["only a slab too small to count may be a roof", () => damagedAs(smallLot(LOW, slab("wing", [12_000, 0], [22_000, 5_000]), slab("bit", [2_000, 1_000], [2_250, 1_250], { offsetMm: 4_000 })), "low", "one corner lost")],
  ["the raised slab is too small to ever be a roof", () => damagedAs(smallLot(FLOOR, slab("bit", [2_000, 1_000], [2_310, 1_310], { offsetMm: 4_000 }), slab("wing", [12_000, 0], [22_000, 5_000])), "floor", "an empty list")],
  ["the damaged slab's level is gone and nothing shows a use", () => store(damagedAs(smallLot(FLOOR, slab("other", [12_000, 0], [22_000, 5_000])), "other", "an empty list"), "other", (el) => ({ partition: undefined, placement: { ...el.placement, levelId: "gone" } }))],
  ["the damaged slab's slope brings it too near the slab above", () => damagedAs(smallLot(FLOOR, slab("above", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }), slab("under", [0, 0], [10_000, 5_000], { offsetMm: 2_900 })), "under", "two corners", { directionDeg: 0, rise: 0.1 })],
  ["a space can't be read and the damaged slab is at the same height", () => withBounds(damagedAs(smallLot(FLOOR, slab("other", [12_000, 0], [22_000, 5_000]), { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box([12_000, 0], [15_000, 3_000]) }] } as Command), "other", "an empty list"), "sp", null as never)],
])("keeps what the floors break when %s", (_, make) => {
  expect(outcome(make(), false).found).toMatch(/^FAR, .*parking, loading, unread$/);
});

const spaceOn = (min: Pt, max: Pt) => ({ type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box(min, max) }] }) as Command;
it("keeps the floor area failure when the only space below is too small to show a use", () => {
  const lot = smallLot(LOW, ABOVE, slab("wing", [12_000, 0], [22_000, 5_000]), spaceOn([0, 0], [310, 310]));
  expect(outcome(damagedAs(lot, "low", "an empty list"), false).found).toMatch(/^FAR, .*parking, loading, unread$/);
});
it("keeps the floor area failure when a wall stands on the only readable slab and a space can't be read", () => {
  const lot = smallLot(LOW, slab("above", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }), wall("w", { x: 1_000, y: 2_000 }, { x: 9_000, y: 2_000 }, 3_000, 4_000), spaceOn([0, 0], [3_000, 3_000]));
  expect(outcome(withBounds(damagedAs(lot, "low", "an empty list"), "sp", null as never), false).found).toMatch(/^FAR, .*parking, loading, unread$/);
});

// Each damaged slab would be too high, or too far down, by the time it lay under the deck and was in use.
const EAST = { directionDeg: 0, rise: 0.1 };
const LONE = [FLOOR, slab("low", [0, 0], [10_000, 5_000], { offsetMm: -4_000 })] as const;
it.each<[string, () => ModelState]>([
  ["its slope lifts it too near a raised deck before it reaches it", () => damagedAs(smallLot(slab("low", [0, 0], [4_000, 4_000], { offsetMm: 2_750 }), slab("deck", [6_000, 0], [16_000, 5_000], { offsetMm: 4_000 })), "low", "two corners", EAST)],
  ["its slope lifts it too high before it reaches the only room", () => damagedAs(smallLot(slab("low", [0, 0], [4_000, 4_000], { offsetMm: 800 }), slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), room("rm", [18_000, 0], [22_000, 4_000])), "low", "two corners", EAST)],
  ["its slope lifts it too high before it reaches the only wall", () => damagedAs(smallLot(slab("low", [0, 0], [4_000, 4_000], { offsetMm: 800 }), slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), wall("w", { x: 18_000, y: 0 }, { x: 22_000, y: 0 }, 3_000)), "low", "two corners", EAST)],
  ["its slope lifts it too near a raised deck before it reaches far enough under it", () => damagedAs(smallLot(slab("low", [0, 0], [4_000, 4_000], { offsetMm: 2_750 }), slab("deck", [4_990, 0], [14_990, 5_000], { offsetMm: 4_000 })), "low", "two corners", EAST)],
  ["it can't cover enough of a narrow diagonal deck before its slope lifts it too near", () => {
    const strip = [[0, 0], [10_000, 8_000], [10_000, 8_150], [0, 150]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(slab("low", [4_000, 1_000], [4_500, 2_500], { offsetMm: 2_980 }), slab("deck", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }), slab("wing", [15_000, 0], [20_500, 4_000]));
    return bothStoredAs(damagedAs(bothStoredAs(lot, "deck", strip), "low", "two corners", { directionDeg: 0, rise: 0.5 }), "low", [{ x: 4_000, y: 1_000 }, { x: 4_000, y: 2_500 }]);
  }],
  ["three walls enclose nothing and its slope lifts it too high to carry one", () => damagedAs(smallLot(slab("low", [0, 0], [4_000, 4_000], { offsetMm: 800 }), slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), wall("w-a", { x: 18_000, y: 0 }, { x: 22_000, y: 0 }, 3_000), wall("w-b", { x: 18_000, y: 3_000 }, { x: 22_000, y: 3_000 }, 3_000), wall("w-c", { x: -4_500, y: 0 }, { x: -2_500, y: 0 }, 3_000)), "low", "two corners", EAST)],
  ["the only space has no outline and is a storey above it", () => withBounds(damagedAs(smallLot(...LONE, spaceOn([0, 0], [10_000, 5_000])), "low", "an empty list"), "sp", null as never)],
  ["the only wall has no line and is a storey above it", () => {
    const lot = damagedAs(smallLot(...LONE, wall("w", { x: 1_000, y: 2_000 }, { x: 9_000, y: 2_000 }, 3_000)), "low", "an empty list");
    return { ...lot, elements: Object.assign({ ...lot.elements }, { w: { ...lot.elements["w"], start: null } }) };
  }],
])("keeps the failures of a deck over a damaged slab when %s", (_, make) => {
  expect(outcome(make(), false).found).toMatch(/^FAR, .*parking, loading, unread$/);
});
it("fails no floor area limit when a sloped slab can just reach far enough under the deck", () => {
  const lot = smallLot(slab("low", [0, 0], [4_000, 4_000], { offsetMm: 2_750 }), slab("deck", [4_970, 0], [14_970, 5_000], { offsetMm: 4_000 }));
  expect(outcome(damagedAs(lot, "low", "two corners", EAST), false).found).not.toContain("FAR");
});
it.each(["one corner lost", "two corners", "an empty list"] as const)("fails no floor area limit when a short ramp in a walled hall has %s", (how) => {
  // The ramp is too narrow to carry a wall at a height where it is in use. The walls round it show its use.
  const hall = box([-4_500, -4_500], [16_000, 9_500]).map((p, i, ring) => wall(`w-${i}`, p, ring[(i + 1) % 4] ?? p, 3_000));
  const sound = store(smallLot(slab("low", [4_000, 1_000], [4_100, 2_500], { offsetMm: 940 }), slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), slab("wing", [20_000, 0], [21_000, 1_000]), ...hall), "low", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 0, rise: 1 } } }));
  expect(outcome(sound, false).found).not.toContain("FAR");
  expect(outcome(damagedAs(sound, "low", how), false).found).not.toContain("FAR");
});
it.each(["one corner lost", "two corners", "an empty list"] as const)("leaves out a divider too high above a ramp with %s when it looks for the walls round it", (how) => {
  const hall = box([-4_500, -4_500], [16_000, 9_500]).map((p, i, ring) => wall(`w-${i}`, p, ring[(i + 1) % 4] ?? p, 3_000));
  const sound = store(smallLot(slab("low", [4_000, 1_000], [4_100, 2_500], { offsetMm: 940 }), slab("deck", [0, 0], [7_000, 5_000], { levelId: "L2", offsetMm: -2_000 }), slab("wing", [20_000, 0], [21_000, 1_000]), ...hall, wall("divider", { x: 8_000, y: -4_500 }, { x: 8_000, y: 9_500 }, 3_000, 2_000)), "low", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 0, rise: 1 } } }));
  expect(outcome(sound, false).found).not.toContain("FAR");
  expect(outcome(damagedAs(sound, "low", how), false).found).not.toContain("FAR");
});
it.each(["one corner lost", "two corners", "an empty list"] as const)("fails no floor area limit when the slab below has %s and the space on it is damaged too", (how) => {
  const lot = smallLot(slab("low", [0, 0], [4_000, 4_000]), spaceOn([500, 500], [3_500, 3_500]), slab("deck", [3_000, 3_000], [13_000, 8_000], { levelId: "L2" }), slab("wing", [15_000, 0], [16_000, 1_000]));
  for (const outline of [box([500, 500], [3_500, 3_500]).slice(0, 2), [], undefined]) expect(outcome(withBounds(damagedAs(lot, "low", how), "sp", outline), false).found).not.toContain("FAR");
});

it.each(["one corner lost", "two corners", "an empty list"] as const)("fails no floor area limit when the slab below slopes, is in use and has %s", (how) => {
  const sound = store(smallLot(slab("low", [0, 0], [5_000, 5_000], { offsetMm: -1_100 }), room("rm", [500, 500], [4_500, 4_500]), slab("deck", [4_000, 4_000], [14_000, 9_000], { levelId: "L2" }), slab("wing", [15_000, 0], [16_000, 1_000])), "low", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 0, rise: 0.1 } } }));
  const { lot: parcel } = sound.elements;
  if (parcel?.kind !== "zone") throw new Error("Missing parcel");
  const roomy: ModelState = { ...sound, elements: { ...sound.elements, lot: { ...parcel, values: { ...parcel.values, [SITE_LAYOUT_PARAM.maxFar]: 0.07 } } } };
  expect(areas(roomy).floor).toBe(26);
  expect(outcome(roomy, false).found).not.toContain("FAR");
  const damaged = how === "one corner lost" ? bothStoredAs(roomy, "low", box([0, 0], [5_000, 5_000]).map((p, i) => (i === 2 ? null : p))) : damagedAs(roomy, "low", how);
  expect(areas(damaged).floor).toBe(51);
  expect(outcome(damaged, false).found).not.toContain("FAR");
});

describe("a deck or a pad that only a damaged record turns into a floor", () => {
  const BUFFER = zone("line", SITE_LAYOUT_CLASS.setback, [-1_000, -1_000], [6_000, 6_000]), UTILITY = zone("ease", SITE_LAYOUT_CLASS.easement, [7_000, 0], [8_000, 5_000]);
  const HOME = [LOW, room("rm", [500, 500], [4_500, 4_500])] as const;
  const DECK = slab("deck", [4_000, 0], [9_000, 5_000], { offsetMm: 4_000 }), STOOP = slab("stoop", [5_000, 0], [8_000, 2_000]);
  const roomy = (model: ModelState, maxFar = 5, pct = 90): ModelState => {
    const P = SITE_LAYOUT_PARAM;
    const { lot: parcel } = model.elements;
    if (parcel?.kind !== "zone") throw new Error("Missing parcel");
    const values = { ...parcel.values, [P.maxFar]: maxFar, [P.maxImperviousPct]: pct, [P.minOpenSpacePct]: 100 - pct, [P.parkingRatioPer1000Sf]: 0, [P.requiredLoadingSpaces]: 0 };
    return { ...model, elements: { ...model.elements, lot: { ...parcel, values } } };
  };
  const every = Object.keys(DAMAGE) as (keyof typeof DAMAGE)[];

  it.each([["a raised deck", DECK], ["a door pad", STOOP]] as const)("breaks no setback or easement with %s beside a damaged slab", (_, part) => {
    const sound = roomy(smallLot(...HOME, part, BUFFER, UTILITY));
    expect(outcome(sound)).toMatchObject({ found: "", form: expect.stringMatching(/PASS, INFO$/) });
    for (const how of every) {
      const damaged = damagedAs(sound, "low", how);
      expect(outcome(damaged)).toMatchObject({ found: "totals, unread", form: expect.stringMatching(/CHECK SCOPE, INFO$/) });
      expect(withPackSet(SET, () => evaluateSiteStatistics(damaged)).overallPass).toBe(false);
    }
  });
  it("still breaks them with a slab on its own, or with the damaged slab itself", () => {
    const apart = smallLot(...HOME, slab("shed", [7_000, 0], [9_500, 2_000]), BUFFER, UTILITY);
    for (const how of every) expect(outcome(damagedAs(roomy(apart), "low", how)).found).toMatch(/^setback, easement, (totals, )?unread, check: setback, check: easement$/);
    const across = smallLot(slab("low", [0, 0], [9_000, 5_000]), room("rm", [500, 500], [4_500, 4_500]), slab("stoop", [-900, 0], [-100, 2_000]), BUFFER, UTILITY);
    expect(outcome(damagedAs(roomy(across), "low", "one corner lost")).found).toContain("setback, easement");
  });
  it("names only the slab that is certainly across a setback", () => {
    const lot = damagedAs(roomy(smallLot(...HOME, STOOP, slab("shed", [12_000, 0], [14_000, 2_000]), BUFFER, UTILITY)), "low", "two corners");
    const found = runPackLint(lot, SET).filter((f) => f.rule === "civil.setback_encroachment");
    expect(found.map((f) => f.elementIds)).toEqual([["line", "shed"]]);
    expect(statistics(lot).setbacks.encroachments.map((e) => [e.buildingId, e.inDoubt])).toEqual([["stoop", true], ["shed", undefined]]);
  });
  it("names the damaged space that hides one encroachment or conflict when another is certain", () => {
    const shed = slab("shed", [12_000, 0], [14_000, 2_000]);
    for (const limit of [BUFFER, zone("ease", SITE_LAYOUT_CLASS.easement, [7_000, 0], [13_000, 5_000])]) {
      const sound = roomy(smallLot(LOW, spaceOn([500, 500], [4_500, 4_500]), STOOP, shed, limit));
      expect(statistics(withBounds(sound, "sp", [])).doubtCauses).toMatchObject([{ id: "sp", kind: "space" }]);
      expect(statistics(sound).doubtCauses).toBeUndefined();
    }
  });

  it.each([["one corner left", [{ x: 500, y: 500 }, {}, {}, {}]], ["two corners", [{ x: 500, y: 500 }, { x: 4_500, y: 500 }]], ["an empty list", []], ["no outline", undefined]])("counts no roof or pad as proof when only the space below has %s, and names the space", (_, outline) => {
    const below = [LOW, spaceOn([500, 500], [4_500, 4_500])];
    const decked = roomy(smallLot(...below, ABOVE), 0.06), stoop = roomy(smallLot(...below, slab("stoop", [5_000, 0], [7_000, 2_500]), BUFFER), 0.06);
    for (const sound of [decked, stoop]) {
      expect(outcome(sound).found).toBe("");
      const damaged = withBounds(sound, "sp", outline as Vec2[] | undefined);
      expect(outcome(damaged, outline !== undefined).found).toBe("totals");
      expect(withPackSet(SET, () => evaluateSiteStatistics(damaged))).toMatchObject({ overallPass: false, doubtCauses: [{ id: "sp", kind: "space" }] });
      // The measured area can only be too large, so it still shows that a looser limit is met.
      expect(outcome(withBounds(roomy(decked), "sp", outline as Vec2[] | undefined), false)).toEqual(outcome(roomy(decked), false));
    }
  });
  it.each(["two corners", "an empty list"] as const)("counts no deck over a massing study's slab as proof when that slab has %s, and names the slab", (how) => {
    const P = SITE_LAYOUT_PARAM;
    const option = zone("study", SITE_LAYOUT_CLASS.parcel, [40_000, 40_000], [50_000, 50_000]);
    const put = (id: string): Command => ({ type: "set_element_values", elementIds: [id], values: { [P.massingStudy]: "study" } });
    const sound = roomy(smallLot(LOW, slab("deck", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }), slab("wing", [12_000, 0], [13_000, 1_000]), option, put("study"), put("low")), 0.06, 8);
    expect(outcome(sound, false).found).toBe("");
    const damaged = damagedAs(sound, "low", how);
    expect(outcome(damaged, false).found).toBe("totals");
    expect(withPackSet(SET, () => evaluateSiteStatistics(damaged))).toMatchObject({ overallPass: false, doubtCauses: [{ id: "low", kind: "slab" }] });
  });
  it("still fails when a damaged space can't be what the slab below is used for", () => {
    const upstairs = { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L2", outline: box([12_000, 0], [15_000, 3_000]) }] } as Command;
    expect(outcome(withBounds(roomy(smallLot(LOW, ABOVE, upstairs), 0.06), "sp", []), false).found).toBe("FAR");
  });
  /** A room with other stored values, which the commands refuse. */
  const roomStored = (model: ModelState, id: string, change: object): ModelState => ({ ...model, elements: Object.assign({ ...model.elements }, { [id]: { ...model.elements[id], ...change } }) });
  it.each([["null", null], ["missing", undefined]])("counts no roof as proof when the room below has a %s outline", (_, outline) => {
    const sound = roomy(smallLot(...HOME, ABOVE), 0.06);
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(roomStored(sound, "rm", { outline }), false).found).toBe("totals");
  });
  it("counts no landing in a recessed corner as proof when the room beside it lost that corner", () => {
    const ell = [[0, 0], [8_000, 0], [8_000, 4_000], [4_000, 4_000], [4_000, 8_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(slab("low", [0, 0], [8_000, 8_000]), room("rm", [0, 0], [8_000, 8_000]), slab("landing", [4_100, 4_100], [6_100, 6_100]), zone("ease", SITE_LAYOUT_CLASS.easement, [4_500, 4_500], [5_500, 5_500]));
    const sound = roomy(roomStored(bothStoredAs(lot, "low", ell), "rm", { outline: ell, areaSqM: 48 }), 0.11);
    expect(outcome(sound).found).toBe("");
    expect(outcome(roomStored(sound, "rm", { outline: ell.map((p, i) => (i === 3 ? {} : p)) })).found).toBe("totals");
  });
  it.each([["a room with four sides", box([1_000, 1_000], [9_000, 4_000])], ["an L-shaped room", [[1_000, 500], [9_000, 500], [9_000, 2_500], [5_000, 2_500], [5_000, 4_500], [1_000, 4_500]].map(([x = 0, y = 0]) => ({ x, y }))],
    ["a U-shaped room", [[1_000, 500], [9_000, 500], [9_000, 4_500], [7_000, 4_500], [7_000, 2_000], [3_000, 2_000], [3_000, 4_500], [1_000, 4_500]].map(([x = 0, y = 0]) => ({ x, y }))]])("still fails for an upper floor in use when %s on it lost a corner", (_, outline) => {
    const space = { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L2", outline }] } as Command;
    const lot = roomy(smallLot(...HOME, ABOVE, space), 0.06);
    expect(outcome(lot, false).found).toBe("FAR");
    outline.forEach((_corner, at) => expect(outcome(withBounds(lot, "sp", outline.map((p, i) => (i === at ? {} : p)) as Vec2[]), false).found).toBe("FAR"));
  });
  it("counts no landing in an angled recess as proof when the room behind it lost that corner", () => {
    const recessed = [[0, 0], [10_000, 0], [10_000, 8_000], [5_000, 3_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(slab("low", [0, 0], [10_000, 8_000]), room("rm", [0, 0], [10_000, 8_000]), slab("landing", [3_500, 4_600], [6_500, 6_600]), zone("ease", SITE_LAYOUT_CLASS.easement, [4_500, 5_000], [5_500, 6_000]));
    const sound = roomy(roomStored(bothStoredAs(lot, "low", recessed), "rm", { outline: recessed, areaSqM: 55 }), 0.13);
    expect(outcome(sound).found).toBe("");
    expect(outcome(roomStored(sound, "rm", { outline: recessed.map((p, i) => (i === 3 ? {} : p)) })).found).toBe("totals");
  });
  it("counts no landing in a narrow angled recess of a long building as proof either", () => {
    const recessed = [[0, 0], [40_000, 0], [40_000, 8_000], [15_000, 8_000], [13_000, 1_200], [11_000, 8_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(slab("low", [0, 0], [40_000, 8_000]), room("rm", [0, 0], [40_000, 8_000]), slab("landing", [12_200, 4_000], [13_800, 6_000]), zone("ease", SITE_LAYOUT_CLASS.easement, [12_500, 4_500], [13_500, 5_500]));
    const sound = withBounds(roomy(roomStored(bothStoredAs(lot, "low", recessed), "rm", { outline: recessed, areaSqM: 306 }), 0.41), "lot", box([-5_000, -5_000], [45_000, 10_000]));
    expect(outcome(sound).found).toBe("");
    expect(outcome(roomStored(sound, "rm", { outline: recessed.map((p, i) => (i === 4 ? {} : p)) })).found).toBe("totals");
  });
  it.each([0, 10, 30])("counts no landing in a deep recess as proof when it also reaches %i mm under the room", (under) => {
    const recessed = [[0, 0], [8_000, 0], [8_000, 8_000], [7_000, 8_000], [7_000, 2_000], [3_000, 2_000], [3_000, 8_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(slab("low", [0, 0], [8_000, 8_000]), room("rm", [0, 0], [8_000, 8_000]), slab("landing", [4_000, 5_000], [7_000 + under, 8_000], { offsetMm: -150 }), zone("ease", SITE_LAYOUT_CLASS.easement, [5_000, 6_000], [6_000, 7_000]));
    const sound = roomy(roomStored(bothStoredAs(lot, "low", recessed), "rm", { outline: recessed, areaSqM: 40 }), 0.1);
    expect(outcome(sound).found).toBe("");
    for (const lost of [0, 1, 4, 5]) expect(outcome(roomStored(sound, "rm", { outline: recessed.map((p, i) => (i === lost ? {} : p)) })).found).toBe("totals");
  });
  it.each([2_000, 1_900, 2_100])("counts no landing in a courtyard %i mm deep as proof when the U-shaped room round it lost a corner", (depth) => {
    const court = [[0, 0], [12_000, 0], [12_000, 8_000], [10_000, 8_000], [10_000, depth], [2_000, depth], [2_000, 8_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(slab("low", [0, 0], [12_000, 8_000]), room("rm", [0, 0], [12_000, 8_000]), slab("landing", [2_100, 2_100], [4_100, 4_100]), zone("ease", SITE_LAYOUT_CLASS.easement, [2_400, 2_400], [3_400, 3_400]));
    const sound = roomy(roomStored(bothStoredAs(lot, "low", court), "rm", { outline: court, areaSqM: 48 }), 0.11);
    expect(outcome(sound).found).toBe("");
    for (const lost of [0, 1]) expect(outcome(roomStored(sound, "rm", { outline: court.map((p, i) => (i === lost ? {} : p)) })).found).toBe("totals");
  });
  it("counts no landing in a courtyard as proof when what is left of the room round it only touches itself", () => {
    const court = [[0, 0], [12_000, 0], [12_000, 8_000], [9_000, 8_000], [9_000, 2_000], [3_000, 2_000], [3_000, 6_000], [8_000, 6_000], [8_000, 8_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(slab("low", [0, 0], [12_000, 8_000]), room("rm", [0, 0], [12_000, 8_000]), slab("landing", [3_100, 3_100], [5_100, 4_100]), zone("ease", SITE_LAYOUT_CLASS.easement, [3_500, 3_300], [4_500, 3_800]));
    const sound = roomy(roomStored(bothStoredAs(lot, "low", court), "rm", { outline: court, areaSqM: 70 }), 0.158);
    expect(outcome(sound).found).toBe("");
    expect(outcome(roomStored(sound, "rm", { outline: court.map((p, i) => (i === 0 ? {} : p)) })).found).toBe("totals");
  });
  it.each([0, 0.02])("still fails for a deck under what is left of an L-shaped roof with a slope of %d", (rise) => {
    const ell = [[0, 0], [10_000, 0], [10_000, 9_000], [7_000, 9_000], [7_000, 3_000], [0, 3_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const sound = store(roomy(smallLot(...HOME, slab("deck", [0, 0], [6_000, 3_000], { levelId: "L2" }), slab("top", [0, 0], [10_000, 9_000], { levelId: "L2", offsetMm: 3_000 })), 0.06), "top", (el) => ({ role: "roof", outline: ell, placement: { ...el.placement, outline: ell, ...(rise ? { slope: { directionDeg: 0, rise } } : {}) } }));
    expect(outcome(sound, false).found).toBe("FAR");
    expect(outcome(store(sound, "top", () => ({ outline: ell.map((p, i) => (i === 2 ? {} : p)) })), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it.each([0, 500_000_000])("counts no deck as proof over a slab and a space that both lost a corner, %d mm from the origin", (x0) => {
    const at = (x: number, y: number): Pt => [x0 + x, y], ring = (a: Pt, b: Pt) => box(a, b).map((p, i) => (i === 2 ? {} : p));
    const lot = withBounds(smallLot(slab("low", at(0, 0), at(5_000, 5_000)), spaceOn(at(3_000, 3_000), at(4_500, 4_500)), slab("deck", at(-500, -500), at(5_500, 5_500), { levelId: "L2" }), slab("shed", at(15_000, 0), at(18_000, 3_000))), "lot", box(at(-5_000, -5_000), at(25_000, 10_000)));
    const sound = roomy(lot, 0.08);
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(withBounds(bothStoredAs(sound, "low", ring(at(0, 0), at(5_000, 5_000))), "sp", ring(at(3_000, 3_000), at(4_500, 4_500)) as Vec2[]), false).found).toBe("totals, unread");
  });
  it("still fails for a platform when a damaged space on it can't use the floor without using the platform", () => {
    const space = (min: Pt) => roomy(smallLot(slab("low", [0, 0], [10_000, 5_000]), slab("platform", [8_000, 3_000], [10_000, 5_000], { offsetMm: 400 }), spaceOn(min, [10_000, 5_000])), 0.115);
    const without = (min: Pt) => withBounds(space(min), "sp", box(min, [10_000, 5_000]).map((p, i) => (i === 2 ? {} : p)) as Vec2[]);
    expect(outcome(space([9_400, 4_700]), false).found).toBe("FAR");
    expect(outcome(without([9_400, 4_700]), false).found).toBe("FAR");
  });
  it("counts no raised deck as proof over a slab with four sides and an inside corner that lost the corner under it", () => {
    const wing = [[0, 0], [10_000, 0], [4_000, 4_000], [0, 9_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const sound = roomy(bothStoredAs(smallLot(slab("low", [0, 0], [5_000, 5_000]), slab("deck", [8_000, 0], [20_000, 5_000], { offsetMm: 4_000 })), "low", wing), 0.1, 10);
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(bothStoredAs(sound, "low", wing.map((p, i) => (i === 1 ? {} : p))), false).found).toBe("totals, unread");
  });
  it.each(["low", "rm"])("counts no landing in an angled recess as proof when %s lost the corner across from it", (id) => {
    const arrow = [[5_600, -300], [2_200, 7_900], [7_000, 6_200], [13_500, 9_300]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(LOW, room("rm", [0, 0], [5_000, 5_000]), slab("landing", [6_750, 7_500], [8_950, 9_700]), zone("ease", SITE_LAYOUT_CLASS.easement, [7_200, 8_100], [8_500, 9_000]));
    const sound = roomy(roomStored(bothStoredAs(lot, "low", arrow), "rm", { outline: arrow, areaSqM: 40 }));
    expect(outcome(sound).found).toBe("");
    const lost = arrow.map((p, i) => (i === 0 ? {} : p));
    const damaged = id === "low" ? bothStoredAs(sound, "low", lost) : roomStored(sound, "rm", { outline: lost });
    expect(statistics(damaged).easements[0]?.conflictIdsInDoubt).toEqual(["landing"]);
    // What is left of the slab itself still crosses the easement.
    expect(outcome(damaged).found).toBe(id === "low" ? "easement, totals, unread, check: easement" : "totals");
  });
  it("counts no deck as proof under a narrow notch of a damaged roof slab whose placement is out of date", () => {
    const notched = [[0, 0], [10_000, 0], [10_000, 9_000], [6_000, 9_000], [5_000, 300], [4_000, 9_000], [0, 9_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = (ring: unknown) => store(roomy(smallLot(slab("low", [2_500, 0], [7_500, 4_000]), room("rm", [2_700, 200], [7_300, 3_800]), slab("deck", [2_500, -1_000], [7_500, 2_000], { levelId: "L2" }), slab("top", [0, 0], [10_000, 9_000], { levelId: "L2", offsetMm: 3_000 })), 0.06), "top", () => ({ role: "roof", outline: ring }));
    expect(outcome(lot(notched), false).found).toBe("");
    expect(outcome(lot(notched.map((p, i) => (i === 4 ? {} : p))), false).found).toBe("totals, unread");
  });
  it("still fails when the only wall is in line with the side a damaged slab lost, but past its end", () => {
    const gable = [[0, 0], [5_000, 0], [5_000, 5_000], [2_500, 6_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const sound = roomy(bothStoredAs(smallLot(LOW, ABOVE, slab("wing", [15_000, 0], [17_000, 2_000]), wall("w", { x: 6_000, y: 5_000 }, { x: 9_000, y: 5_000 }, 3_000)), "low", gable), 0.1);
    expect(outcome(sound, false).found).toBe("FAR");
    expect(outcome(bothStoredAs(sound, "low", gable.map((p, i) => (i === 3 ? {} : p))), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it.each([["starts at the floor of the deck", 0], ["starts above it", 3_000]])("still fails for a deck under a damaged ramp that %s", (_, offsetMm) => {
    const ramp = store(roomy(smallLot(slab("low", [14_000, 0], [19_000, 4_000]), room("rm", [14_500, 500], [18_500, 3_500]), slab("deck", [14_000, 0], [19_000, 4_000], { levelId: "L2" }), slab("ramp", [0, 0], [24_000, 5_000], { levelId: "L2", offsetMm })), 0.05), "ramp", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 0, rise: 0.125 } } }));
    expect(outcome(ramp, false).found).toBe("FAR");
    expect(outcome(outlineLost(ramp, "ramp"), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it.each([0.02, 0.03])("still fails for a deck under a damaged topping with a slope of %d", (rise) => {
    const lot = store(roomy(smallLot(slab("low", [0, 0], [4_000, 4_000]), room("rm", [0, 0], [4_000, 4_000]), slab("deck", [0, 0], [4_000, 4_000], { levelId: "L2" }), slab("topping", [0, 0], [10_000, 6_000], { levelId: "L2", offsetMm: 150 })), 0.05), "topping", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 0, rise } } }));
    expect(outcome(lot, false).found).toBe("FAR");
    expect(outcome(store(lot, "topping", (el) => ({ outline: el.outline.map((p, i) => (i === 2 ? {} : p)) })), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it("counts no deck or landing as proof beside a slab that only the walls round it show in use, when it lost a corner", () => {
    const bay = [[0, 0], [5_000, 0], [5_000, 5_000], [2_700, 5_000], [2_700, 6_000], [2_300, 6_000], [2_300, 5_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const walls = box([0, 0], [5_000, 5_000]).map((p, i, ring) => wall(`w-${i}`, p, ring[(i + 1) % 4] ?? p, 3_500));
    const lot = (...more: Command[]) => bothStoredAs(roomy(smallLot(LOW, ...more), 0.1), "low", bay);
    const without = (model: ModelState) => bothStoredAs(model, "low", bay.map((p, i) => (i === 4 ? {} : p)));
    const deck = [slab("deck", [0, 5_500], [10_000, 9_500], { levelId: "L2" }), slab("wing", [15_000, 0], [19_000, 4_000])];
    const landing = [slab("landing", [3_500, 6_200], [5_500, 8_200]), zone("ease", SITE_LAYOUT_CLASS.easement, [4_000, 7_500], [5_000, 8_000])];
    for (const more of [deck, landing]) {
      expect(outcome(lot(...walls, ...more)).found).toBe("");
      expect(outcome(without(lot(...walls, ...more))).found).toBe("totals, unread");
      // With no walls nothing is in use, so each is a building of its own.
      expect(outcome(without(lot(...more))).found).toMatch(more === deck ? /^FAR/ : /^easement/);
    }
  });
  it.each([999, 1_000])("counts no deck as proof over a slab in walls that start %i mm above and below it, when it lost a corner", (step) => {
    const cut = [[0, 0], [5_000, 0], [5_000, 4_600], [5_000, 5_000], [4_600, 5_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const walls = box([0, 0], [5_000, 5_000]).map((p, i, ring) => wall(`w-${i}`, p, ring[(i + 1) % 4] ?? p, 3_500, [0, step, 0, -step][i]));
    const sound = bothStoredAs(roomy(smallLot(LOW, ...walls, slab("deck", [4_600, 4_600], [14_600, 8_600], { levelId: "L2" }), slab("wing", [15_000, 0], [19_000, 4_000])), 0.1), "low", cut);
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(bothStoredAs(sound, "low", cut.map((p, i) => (i === 3 ? {} : p))), false).found).toBe("totals, unread");
  });
  it("still fails for a platform over a pit in a recess, when the damaged room beside it can't reach one without the other", () => {
    const ell = [[0, 0], [8_000, 0], [8_000, 4_000], [4_000, 4_000], [4_000, 8_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = (pit: Pt) => roomy(roomStored(bothStoredAs(smallLot(slab("low", [0, 0], [8_000, 8_000]), room("rm", [0, 0], [8_000, 8_000]), slab("pit", pit, [7_800, 7_800], { offsetMm: -800 }), slab("platform", [4_100, 4_100], [7_900, 7_900], { offsetMm: 800 }), zone("ease", SITE_LAYOUT_CLASS.easement, [7_850, 4_500], [9_850, 8_500])), "low", ell), "rm", { outline: ell, areaSqM: 48 }), 0.15);
    const without = (model: ModelState) => roomStored(model, "rm", { outline: ell.map((p, i) => (i === 3 ? {} : p)) });
    expect(outcome(lot([4_200, 4_200])).found).toBe("FAR, easement, check: easement");
    expect(outcome(without(lot([4_200, 4_200]))).found).toMatch(/^FAR, easement, (totals, )?check: easement$/);
  });
  // A corridor with a return wing.
  const hall = [[0, 0], [18_000, 0], [18_000, -2_000], [0, -2_000], [0, -3_200], [19_200, -3_200], [19_200, 1_200], [1_200, 1_200], [1_200, 6_000], [0, 6_000]].map(([x = 0, y = 0]) => ({ x, y }));
  it("breaks no limit or easement with a landing beside a corridor room that lost an outside corner", () => {
    const lot = (x: number) => roomy(roomStored(bothStoredAs(smallLot(slab("low", [0, 0], [5_000, 5_000]), room("rm", [0, 0], [5_000, 5_000]), slab("landing", [x, x], [x + 1_500, x + 1_500]), zone("ease", SITE_LAYOUT_CLASS.easement, [1_500, 1_500], [2_500, 2_500])), "low", hall), "rm", { outline: hall, areaSqM: 52 }), 0.123);
    const without = (model: ModelState) => roomStored(model, "rm", { outline: hall.map((p, i) => (i === 0 ? {} : p)) });
    expect(outcome(lot(1_220)).found).toBe("");
    expect(outcome(without(lot(1_220))).found).toBe("totals");
    // A landing that the room reaches with every corner in place is in use.
    expect(outcome(lot(1_000)).found).toBe("FAR, easement, check: easement");
    expect(outcome(without(lot(1_000))).found).toMatch(/^FAR, easement, (totals, )?check: easement$/);
  });
  it("counts no deck as proof under a corridor roof that lost an outside corner, when its placement is out of date", () => {
    const lot = (ring: unknown) => store(roomy(smallLot(...HOME, slab("deck", [700, 700], [1_900, 1_900], { levelId: "L2" }), slab("top", [0, 0], [10_000, 5_000], { levelId: "L2", offsetMm: 3_000 })), 0.057), "top", () => ({ role: "roof", outline: ring }));
    expect(outcome(lot(hall), false).found).toBe("");
    expect(outcome(lot(hall.map((p, i) => (i === 0 ? {} : p))), false).found).toBe("totals, unread");
    // A roof with that corner and no recess covers the deck, so the deck is a floor.
    expect(outcome(lot(box([0, 0], [10_000, 5_000])), false).found).toBe("FAR");
  });
  it("breaks no coverage limit by rounding alone when a damaged room turns a landing into part of the building", () => {
    const at = (corners: number[][]) => corners.map(([x = 0, y = 0]) => ({ x, y }));
    const house = at([[0, 0], [6_000, 0], [6_000, 3_500], [4_000, 3_500], [4_000, 7_000], [0, 7_000]]), inside = at([[100, 100], [5_900, 100], [5_900, 3_400], [3_900, 3_400], [3_900, 6_900], [100, 6_900]]);
    // 376.7 and 53.8 sq ft apart, 430.6 together, on a lot of 861.1.
    const lot = (pct: number, ring: unknown = inside) => roomy(roomStored(withBounds(bothStoredAs(smallLot(slab("low", [0, 0], [6_000, 7_000]), room("rm", [0, 0], [6_000, 7_000]), slab("landing", [4_000, 3_500], [6_000, 6_000])), "low", house), "lot", box([-500, -1_500], [7_500, 8_500])), "rm", { outline: ring, areaSqM: 30 }), 5, pct);
    const lost = inside.map((p, i) => (i === 3 ? {} : p));
    expect(outcome(lot(50)).found).toBe("");
    expect(outcome(lot(50, lost)).found).toBe("totals");
    expect(withPackSet(SET, () => evaluateSiteStatistics(lot(50, lost))).doubtCauses).toEqual([expect.objectContaining({ id: "rm" })]);
    for (const ring of [inside, lost]) expect(outcome(lot(49.9, ring)).found).toMatch(/^impervious, open space(, totals)?$/);
  });
  it("breaks no coverage limit by rounding alone beside a damaged slab that is half a level up", () => {
    // 376.7 and 53.8 sq ft apart, 430.6 together, on a lot of 1,076.4. The raised slab is no part of the ground cover.
    const level = { type: "create_level", levelId: "L1b", name: "Level 1b", elevationMm: 600 } as Command;
    const lot = (pct: number) => roomy(withBounds(smallLot(level, slab("low", [0, 0], [5_000, 7_000]), slab("landing", [5_000, 0], [6_000, 5_000]), slab("raised", [6_000, 0], [10_000, 5_000], { levelId: "L1b" }), room("rm", [6_100, 100], [9_900, 4_900])), "lot", box([0, 0], [10_000, 10_000])), 5, pct);
    expect(outcome(lot(40)).found).toBe("");
    expect(outcome(damagedAs(lot(40), "raised", "one corner lost")).found).toBe("totals, unread");
    for (const model of [lot(39.9), damagedAs(lot(39.9), "raised", "one corner lost")]) expect(outcome(model).found).toMatch(/^impervious, open space(, totals, unread)?$/);
  });
  it("breaks no coverage limit by rounding alone when a damaged room turns a small floor into a pad", () => {
    // 473.6 sq ft together, 430.6 and 43.1 apart, on a lot of 4,843.8.
    const lot = (pct: number) => roomy(smallLot(slab("low", [0, 0], [8_000, 5_000]), room("rm", [0, 0], [8_000, 5_000]), slab("porch", [8_000, 0], [10_000, 2_000]), room("hall", [8_000, 0], [10_000, 2_000])), 5, pct);
    const without = (model: ModelState) => roomStored(model, "hall", { outline: box([8_000, 0], [10_000, 2_000]).slice(0, 2) });
    expect(outcome(lot(9.778)).found).toBe("");
    expect(outcome(without(lot(9.778))).found).toBe("totals");
    expect(withPackSet(SET, () => evaluateSiteStatistics(without(lot(9.778)))).doubtCauses).toEqual([expect.objectContaining({ id: "hall" })]);
    for (const model of [lot(9.77), without(lot(9.77))]) expect(outcome(model).found).toMatch(/^impervious, open space(, totals)?$/);
  });
  it.each([0, 1, 3_048, 500_000_000])("counts no deck as proof over a damaged ramp that is just low enough for the room on it, %i mm from the origin", (x) => {
    const ramp = box([x, 0], [x + 20_000, 3_000]);
    const sound = (rise: number) => {
      const lot = store(smallLot(slab("low", [x, 0], [x + 20_000, 3_000]), room("rm", [x + 100, 1_000], [x + 3_100, 2_900]), slab("deck", [x, 0], [x + 20_000, 6_000], { levelId: "L2" }), slab("wing", [x, 5_000], [x + 4_000, 9_000])), "low", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 0, rise } } }));
      return roomy(withBounds(lot, "lot", box([x - 8_000, -5_000], [x + 22_000, 10_000])), 0.2);
    };
    // At 10% its middle is 1,000 mm up, as far from the room's floor as a slab in use can be.
    for (const [rise, found] of [[0.1, "totals, unread"], [0.102, "FAR, totals, unread"]] as const) {
      expect(outcome(bothStoredAs(sound(rise), "low", ramp.map((p, i) => (i === 3 ? {} : p))), false).found).toBe(found);
    }
    expect(outcome(sound(0.1), false).found).toBe("");
  });
  it.each(["with a core in the middle", "with no core"])("breaks no easement with a landing outside a walled hall %s whose slab lost a corner", (kind) => {
    const round = (id: string, min: Pt, max: Pt) => box(min, max).map((p, i, ring) => wall(`${id}-${i}`, p, ring[(i + 1) % 4] ?? p, 3_200));
    const core = kind === "with no core" ? [] : round("core", [4_200, 4_200], [5_800, 5_800]);
    const floor = [[0, 0], [350, 0], [4_000, 0], [4_000, 4_000], [0, 4_000], [0, 350]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = (...walls: Command[]) => bothStoredAs(roomy(smallLot(slab("low", [0, 0], [4_000, 4_000]), slab("landing", [1_000, -2_000], [3_000, 0]), zone("ease", SITE_LAYOUT_CLASS.easement, [1_300, -1_800], [2_700, -500]), ...walls)), "low", floor);
    const hall = lot(...round("w", [0, 0], [10_000, 10_000]), ...core);
    expect(outcome(hall).found).toBe("");
    const lost = floor.map((p, i) => (i === 0 ? {} : p));
    expect(outcome(bothStoredAs(hall, "low", lost)).found).toBe("totals, unread");
    // With only the core standing, no wall goes round the floor.
    if (core.length > 0) expect(outcome(bothStoredAs(lot(...core), "low", lost)).found).toMatch(/^easement/);
  });
  it("names a damaged room by its id when its stored name isn't text", () => {
    const lot = roomy(smallLot(...HOME, ABOVE), 0.06);
    const damaged = roomStored(lot, "rm", { outline: [{}, {}], name: { toString: null } });
    expect(outcome(damaged, false).found).toBe("totals");
    expect(withPackSet(SET, () => evaluateSiteStatistics(damaged)).doubtCauses).toEqual([{ id: "rm", name: "rm", kind: "room" }]);
  });
  it("counts no deck as proof over a slab with a diagonal wall on it, when only two opposite corners are left", () => {
    const lot = roomy(smallLot(slab("low", [0, 0], [5_000, 5_000]), wall("partition", { x: 500, y: 500 }, { x: 4_500, y: 4_500 }, 3_000), ABOVE), 0.08);
    const left = [{ x: 0, y: 0 }, { x: 5_000, y: 5_000 }];
    expect(outcome(lot, false).found).toBe("");
    for (const outline of [left, [left[0], {}, left[1], {}]]) expect(outcome(bothStoredAs(lot, "low", outline), false).found).toBe("totals, unread");
  });
  it("counts no deck as proof over a damaged ramp that is read as flat because its height is missing", () => {
    const lot = (offsetMm?: number) => store(roomy(smallLot(slab("low", [0, 0], [20_000, 3_000], { offsetMm: -300 }), slab("wing", [0, 7_000], [5_000, 9_000]), room("rm", [100, 1_000], [3_100, 2_900]), slab("deck", [0, 0], [20_000, 6_000], { levelId: "L2" })), 0.2), "low", (el) => ({ placement: { ...el.placement, offsetMm, slope: { directionDeg: 0, rise: 0.12 } } }));
    for (const model of [lot(-300), lot()]) {
      expect(outcome(model, false).found).toBe("");
      expect(outcome(bothLost(model, "low"), false).found).toBe("totals, unread");
    }
  });
  it("breaks no coverage limit by rounding alone when a damaged slab half a level up turns a floor into a pad", () => {
    const level = { type: "create_level", levelId: "L1b", name: "Level 1b", elevationMm: 600 } as Command;
    const raised = [[0, 0], [14_000, 0], [14_000, 3_000], [4_000, 3_000], [4_000, 10_000], [0, 10_000]].map(([x = 0, y = 0]) => ({ x, y }));
    // 430.6 and 43.1 sq ft apart, 473.6 together, on a lot of 4,736.1. Without its inside corner the raised slab comes up to the porch.
    const lot = (pct: number, ring: unknown = raised) => bothStoredAs(roomy(withBounds(smallLot(level, slab("ground", [11_000, 5_000], [19_000, 10_000]), room("office", [11_500, 5_500], [18_500, 9_500]), slab("porch", [6_000, 5_000], [8_000, 7_000]), slab("raised", [0, 0], [14_000, 10_000], { levelId: "L1b" }), room("hall", [500, 500], [3_000, 2_500])), "lot", box([0, 0], [20_000, 22_000])), 5, pct), "raised", ring);
    const lost = raised.map((p, i) => (i === 3 ? {} : p));
    expect(outcome(lot(10)).found).toBe("");
    expect(outcome(lot(10, lost)).found).toBe("totals, unread");
    for (const ring of [raised, lost]) expect(outcome(lot(9.9, ring)).found).toMatch(/^impervious, open space(, totals, unread)?$/);
  });
  it("breaks no coverage limit by rounding alone when a damaged room turns two pads into floors at once", () => {
    // 418.7 and 118.7 sq ft with the pads apart, 518.8 and 18.8 with two of them in the building. The limit is 537.48.
    const lot = (pct: number) => roomy(withBounds(smallLot(slab("a", [0, 0], [3_048, 2_286]), room("r1", [100, 100], [2_900, 2_100]), slab("e", [4_200, 0], [12_582, 3_810]), room("r2", [4_300, 100], [12_400, 3_700]),
      slab("b", [0, 2_286], [1_524, 3_429]), slab("c", [4_200, 3_810], [7_502, 6_096]), slab("d", [9_000, 3_810], [10_524, 4_953])), "lot", box([0, 0], [13_106, 7_620])), 5, pct);
    const lost = (pct: number) => roomStored(lot(pct), "r2", { outline: box([4_300, 100], [12_400, 3_700]).slice(0, 2) });
    expect(outcome(lot(50)).found).toBe("");
    expect(outcome(lost(50)).found).toBe("totals");
    for (const model of [lot(49.98), lost(49.98)]) expect(outcome(model).found).toMatch(/^impervious, open space(, totals)?$/);
  });
  it("breaks no coverage limit with a base too small to count as a floor, when a damaged room turns it into a pad", () => {
    const ell = [[0, 0], [8_000, 0], [8_000, 4_000], [4_000, 4_000], [4_000, 8_000], [0, 8_000]].map(([x = 0, y = 0]) => ({ x, y }));
    // The base is 1 sq ft less a little. It adds 1.0 as a pad: 535.9 instead of 534.9, on a lot of 1,076.4.
    const lot = (pct: number, ring: unknown = ell) => roomy(roomStored(bothStoredAs(withBounds(smallLot(slab("main", [0, 0], [8_000, 8_000]), room("rm", [0, 0], [8_000, 8_000]), slab("court", [5_100, 5_100], [6_400, 6_400]), slab("base", [6_400, 5_500], [6_700, 5_800])), "lot", box([0, 0], [10_000, 10_000])), "main", ell), "rm", { outline: ring, areaSqM: 48 }), 5, pct);
    const lost = ell.map((p, i) => (i === 3 ? {} : p));
    expect(outcome(lot(49.7)).found).toBe("");
    expect(outcome(lot(49.7, lost)).found).toBe("totals");
    for (const ring of [ell, lost]) expect(outcome(lot(49.6, ring)).found).toMatch(/^impervious, open space(, totals)?$/);
  });
  it("gives an easement the status the check gives it when a damaged room hides whether a landing crosses it", () => {
    const ease = (id: string, x: number) => zone(id, SITE_LAYOUT_CLASS.easement, [x, 0], [x + 500, 2_000]);
    const lot = roomy(smallLot(slab("low", [0, 0], [5_000, 5_000]), room("rm", [500, 500], [4_500, 4_500]), slab("stoop", [5_000, 0], [8_000, 2_000]), ease("far", 7_000), ease("under", 4_000), ease("clear", 9_000)));
    const status = (model: ModelState) => ["far", "under", "clear"].map((id) => { const el = model.elements[id]; return el && CIVIL_FIELD_PROVIDER.fields?.find((f) => f.path === "civil.easement_status")?.read?.(el, { elements: model.elements }); });
    const damaged = roomStored(lot, "rm", { outline: box([500, 500], [4_500, 4_500]).slice(0, 2) });
    expect(withPackSet(SET, () => [status(lot), status(damaged)])).toEqual([["CLEAR", "CONFLICT (1)", "CLEAR"], ["CHECK SCOPE", "CONFLICT (1)", "CLEAR"]]);
  });
  it("doesn't say a check is left open when drawn open space is too small whatever the building is", () => {
    const base = roomy(smallLot(slab("low", [0, 0], [5_000, 5_000], { offsetMm: -2_000 }), room("rm", [500, 500], [4_500, 4_500]), slab("deck", [0, 0], [9_000, 5_000]), zone("open", SITE_LAYOUT_CLASS.openSpace, [12_000, 0], [13_000, 3_000])));
    const lot = (outline: unknown) => roomStored(base, "rm", { outline, placement: { ...Object(base.elements["rm"]).placement, kind: "area", offsetMm: -2_000 } });
    const ring = box([500, 500], [4_500, 4_500]);
    for (const outline of [ring, ring.slice(0, 2)]) expect(outcome(lot(outline), false).found).toBe("open space");
    expect(buildingSlabs(lot(ring.slice(0, 2))).inDoubt?.map((d) => d.slab.id)).toEqual(["deck"]);
    expect(withPackSet(SET, () => evaluateSiteStatistics(lot(ring.slice(0, 2)))).doubtCauses).toBeUndefined();
  });
  it("reads a damaged slab whose stored level isn't text", () => {
    const lot = roomy(smallLot(slab("low", [0, 0], [5_000, 5_000]), room("rm", [500, 500], [4_500, 4_500]), slab("stoop", [5_000, 0], [8_000, 2_000]), zone("ease", SITE_LAYOUT_CLASS.easement, [7_000, 0], [8_000, 5_000])));
    expect(outcome(store(damagedAs(lot, "low", "an empty list"), "low", () => ({ partition: { level: 1 } })), false).found).toBe("totals, unread");
  });
  // Each slab lost a corner. Where the corner can have been, its slope takes it too high for the use.
  const WING = slab("wing", [19_000, 0], [21_000, 2_000]), EAST_SLOPE = { rise: 0.1, directionDeg: 0 };
  it("still breaks an easement with a raised shed too large for a sloping apron at the height of the room on it", () => {
    const lot = (shed: number) => store(roomy(smallLot(slab("apron", [0, 0], [4_000, 4_000]), room("rm", [500, 500], [3_500, 3_500]), slab("shed", [4_100, 0], [4_100 + shed, shed], { offsetMm: 500 }), zone("ease", SITE_LAYOUT_CLASS.easement, [4_500, 1_000], [6_000, 1_500]))), "apron", (el) => ({ placement: { ...el.placement, slope: { rise: 0.1, directionDeg: 45 } } }));
    const without = (shed: number) => outcome(bothStoredAs(lot(shed), "apron", box([0, 0], [4_000, 4_000]).map((p, i) => (i === 2 ? {} : p)))).found;
    expect(without(4_000)).toContain("check: easement");
    expect(without(3_700)).not.toContain("easement");
  });
  it.each([["wall", 0], ["wall", 400], ["room", 0], ["room", 400]] as const)("still fails for a deck over a ramp that only reaches the %s beside it %i mm too high", (kind, lower) => {
    // The ramp can only have gone on to the north or east. The use begins 8 m east, where its top is at least 400 mm up on average.
    const use = kind === "wall" ? wall("w", { x: 0, y: -4_000 }, { x: 12_000, y: 2_000 }, 3_000) : room("rm", [9_000, -3_000], [12_000, 1_000]);
    const lot = store(roomy(smallLot(slab("low", [0, 0], [4_000, 4_000], { offsetMm: 700 - lower }), use, slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), WING), 0.05), "low", (el) => ({ placement: { ...el.placement, slope: EAST_SLOPE } }));
    const damaged = bothStoredAs(lot, "low", box([0, 0], [4_000, 4_000]).map((p, i) => (i === 2 ? {} : p)));
    expect(outcome(damaged, false).found).toMatch(lower === 0 ? /^FAR, (totals, )?unread$/ : /^totals, unread$/);
  });
  it.each([["under a wall of a hall", 0, true], ["clear of it", -200, false]] as const)("counts a deck over a narrow strip %s that lost a corner as proof only when the walls don't show its use", (_, by, isUsed) => {
    const lot = bothStoredAs(roomy(smallLot(...SHELL, slab("low", [1_000, -180 + by], [9_000, by]), slab("deck", [-4_500, -4_700], [3_000, -50], { levelId: "L2" }), WING), 0.05), "low", box([1_000, -180 + by], [9_000, by]));
    expect(outcome(lot, false).found).toBe(isUsed ? "" : "FAR");
    expect(outcome(bothStoredAs(lot, "low", box([1_000, -180 + by], [9_000, by]).map((p, i) => (i === 0 ? {} : p))), false).found).toMatch(isUsed ? /^totals, unread$/ : /^FAR, (totals, )?unread$/);
  });
  it("still fails for a floor under an equal roof, whichever corner the roof lost", () => {
    const plan = box([0, 0], [4_000, 4_000]);
    const sound = roomy(smallLot(slab("low", [0, 0], [4_000, 4_000]), room("rm", [100, 100], [3_900, 3_900]), slab("upper", [0, 0], [4_000, 4_000], { levelId: "L2" }), slab("top", [0, 0], [4_000, 4_000], { levelId: "L2", offsetMm: 3_000 })), 0.05);
    for (const at of [0, 1, 2, 3]) expect(outcome(store(sound, "top", () => ({ role: "roof", outline: plan.map((p, i) => (i === at ? {} : p)) })), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it.each([[0, 0], [4_000_000_072, 4_000_000_015], [-8_230_000_000, 4_970_000_078]])("breaks no easement with a pad of just a quarter of a damaged ramp, %i and %i mm from the origin", (east, north) => {
    const moved = (ring: readonly Vec2[]) => ring.map((p) => ({ x: p.x + east, y: p.y + north }));
    const plan = { low: box([0, 0], [6_000, 6_000]), pad: box([6_000, 0], [9_000, 3_000]) };
    const near = roomy(smallLot(slab("low", [0, 0], [6_000, 6_000], { offsetMm: 400 }), room("rm", [100, 100], [5_900, 5_900]), slab("pad", [6_000, 0], [9_000, 3_000]), zone("ease", SITE_LAYOUT_CLASS.easement, [7_000, 500], [8_000, 2_500])));
    const far = [["lot", box([-5_000, -5_000], [25_000, 10_000])], ["ease", box([7_000, 500], [8_000, 2_500])]].reduce((m, [id, ring]) => withBounds(m, String(id), moved(ring as Vec2[])), Object.entries(plan).reduce((m, [id, ring]) => bothStoredAs(m, id, moved(ring)), roomStored(near, "rm", { outline: moved(box([100, 100], [5_900, 5_900])) })));
    const sloped = (ring: unknown) => store(far, "low", (el) => ({ outline: ring, placement: { ...el.placement, outline: ring, slope: { directionDeg: 45, rise: Math.SQRT2 * 0.1 } } }));
    expect(outcome(sloped(moved(plan.low).map((p, i) => (i === 2 ? {} : p)))).found).not.toContain("easement");
  });
  it("counts no deck as proof over a strip under the pointed corner where two walls meet", () => {
    const ring = [{ x: 0, y: -4_000 }, { x: 10_000, y: 0 }, { x: 0, y: 4_000 }], low = box([10_300, -750], [10_700, 750]);
    const walls = ring.map((p, i) => ({ ...wall(`w-${i}`, p, ring[(i + 1) % 3] ?? p, 3_500, -1_500), size: { heightMm: 3_500, thicknessMm: 400 } }) as Command);
    // The corner runs on to x = 10,538, past the plain end of each wall.
    const lot = roomy(smallLot(...walls, slab("low", [10_300, -750], [10_700, 750], { offsetMm: -1_500 }), slab("deck", [3_000, -2_000], [11_000, 3_000]), WING), 0.05);
    expect(outcome(lot, false).found).toBe("");
    expect(outcome(bothStoredAs(lot, "low", low.map((p, i) => (i === 2 ? {} : p))), false).found).toBe("totals, unread");
  });
  it("still fails for a deck over a damaged slab that could only have met a screen wall running on from a building", () => {
    const hall = box([0, 0], [10_000, 5_000]), walls = hall.map((p, i) => wall(`w-${i}`, p, hall[(i + 1) % 4] ?? p, 3_000));
    const lot = roomy(smallLot(...walls, wall("screen", { x: 10_000, y: 0 }, { x: 18_000, y: 0 }, 3_000), slab("low", [12_000, 50], [16_000, 3_050]), slab("deck", [14_500, 2_000], [23_000, 6_000], { levelId: "L2" }), slab("wing", [0, -4_000], [2_000, -2_000])), 0.05);
    expect(outcome(bothStoredAs(lot, "low", box([12_000, 50], [16_000, 3_050]).map((p, i) => (i === 2 ? {} : p))), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it("prints only the encroachments that are certain as found", () => {
    const P = SITE_LAYOUT_CLASS, lot = roomy(smallLot(LOW, room("rm", [500, 500], [4_500, 4_500]), slab("landing", [5_000, 0], [8_000, 2_000]), slab("shed", [12_000, 0], [14_000, 2_000]), zone("yard", P.setback, [-1_000, -1_000], [7_000, 6_000]), zone("ease", P.easement, [6_500, 0], [7_500, 1_500])));
    const found = (model: ModelState) => withPackSet(SET, () => evaluateCivilSiteStatisticsForm(model, { kind: "civil_site_statistics", template: CIVIL_SITE_STATISTICS_TEMPLATE })).grid.rows.find((row) => String(row[0]).startsWith("Setbacks"));
    expect(found(lot)).toEqual(expect.arrayContaining(["1 setback, 0 easement", "FAIL"]));
    expect(found(roomStored(lot, "rm", { outline: box([500, 500], [4_500, 4_500]).slice(0, 2) }))).toEqual(expect.arrayContaining(["1 setback, 0 easement, 2 not certain", "FAIL"]));
  });
  it("counts no deck as proof over a narrow strip under a wall of a shaft too small for a room", () => {
    for (const depth of [300, 320]) {
      const shaft = box([0, 0], [1_000, depth]), walls = shaft.map((p, i) => wall(`w-${i}`, p, shaft[(i + 1) % 4] ?? p, 3_000));
      const lot = roomy(smallLot(...walls, slab("low", [0, -180], [1_000, 0]), slab("deck", [300, -4_810], [10_300, -10], { levelId: "L2" }), WING), 0.05);
      expect(outcome(lot, false).found).toBe("");
      expect(outcome(bothStoredAs(lot, "low", box([0, -180], [1_000, 0]).map((p, i) => (i === 0 ? {} : p))), false).found).toBe("totals, unread");
    }
  });
  it("still fails for a deck over a damaged slab when the wall on its edge only runs on from a walled room beside it", () => {
    const shed = box([-4_000, -3_000], [-2_000, 0]), walls = shed.map((p, i) => wall(`w-${i}`, p, shed[(i + 1) % 4] ?? p, 3_000));
    const lot = (...more: Command[]) => bothStoredAs(roomy(smallLot(...walls, ...more, LOW, ABOVE, WING), 0.05), "low", box([0, 0], [4_000, 4_000]).map((p, i) => (i === 2 ? {} : p)));
    const on = (x: number, y: number) => wall("on", { x: -2_000, y: 0 }, { x, y }, 3_000);
    expect(outcome(lot(), false).found).toMatch(/^FAR, (totals, )?unread$/);
    expect(outcome(lot(on(4_000, 0)), false).found).toMatch(/^FAR, (totals, )?unread$/);
    expect(outcome(lot(on(4_000, 2_000)), false).found).toBe("totals, unread");
  });
  it("counts no deck as proof over a slab in a narrow walled shaft that lost a corner", () => {
    const ring = [[0, 0], [510, 0], [510, 400], [510, 510], [400, 510], [0, 510]].map(([x = 0, y = 0]) => ({ x, y }));
    const shaft = box([0, 0], [510, 510]), walls = shaft.map((p, i) => wall(`w-${i}`, p, shaft[(i + 1) % 4] ?? p, 3_000));
    const lot = bothStoredAs(roomy(smallLot(...walls, slab("low", [0, 0], [510, 510]), slab("deck", [310, 0], [10_310, 5_000], { levelId: "L2" }), WING), 0.05), "low", ring);
    expect(outcome(lot, false).found).toBe("");
    expect(outcome(bothStoredAs(lot, "low", ring.map((p, i) => (i === 3 ? {} : p))), false).found).toBe("totals, unread");
  });
  it("reads a damaged room whose stored id isn't text", () => {
    const damaged = roomStored(roomy(smallLot(...HOME, ABOVE), 0.06), "rm", { outline: [{}, {}], id: { toString: null } });
    expect(outcome(damaged, false).found).toBe("totals");
  });
  it("still breaks an easement with a shed beside a sloping apron too small for it to be a pad of", () => {
    const apron = box([0, 0], [4_000, 4_000]);
    const lot = (shed: number) => store(roomy(smallLot(slab("apron", [0, 0], [4_000, 4_000]), room("rm", [500, 500], [3_500, 3_500]), slab("shed", [4_100, 0], [4_100 + shed, shed]), zone("ease", SITE_LAYOUT_CLASS.easement, [4_500, 1_000], [6_000, 1_500]))), "apron", (el) => ({ placement: { ...el.placement, slope: { rise: 0.1, directionDeg: 45 } } }));
    // Within a step of the shed, the apron can't cover more than 57 m2, so it has no pad over 14 m2.
    const without = (shed: number) => outcome(bothStoredAs(lot(shed), "apron", apron.map((p, i) => (i === 2 ? {} : p)))).found;
    expect(without(8_000)).toContain("check: easement");
    expect(without(3_800)).toContain("check: easement");
    expect(without(3_700)).not.toContain("easement");
  });
  it("still fails for a platform when neither the damaged pit under it nor the damaged room can reach past it", () => {
    const ring = box([0, 0], [410, 410]);
    const lot = roomy(smallLot(slab("pit", [0, 0], [4_000, 4_000], { offsetMm: -800 }), slab("platform", [-500, -500], [4_500, 4_500], { offsetMm: 800 }), slab("wing", [12_000, 0], [14_000, 2_000]), room("rm", [0, 0], [410, 410])), 0.06);
    const damaged = (corner: number) => bothStoredAs(roomStored(lot, "rm", { outline: ring.map((p, i) => (i === corner ? {} : p)) }), "pit", box([0, 0], [4_000, 4_000]).map((p, i) => (i === 2 ? {} : p)));
    expect(outcome(lot, false).found).toBe("FAR");
    expect(outcome(damaged(0), false).found).toMatch(/^FAR, (totals, )?unread$/);
    // Without its northeast corner the room can have gone on past the platform, and the pit too.
    expect(outcome(damaged(2), false).found).toBe("totals, unread");
  });
  it.each([0, 2_000_000_000])("counts no deck as proof over a damaged slab with a small room on it, %i mm from the origin", (by) => {
    const moved = (ring: readonly Vec2[]) => ring.map((p) => ({ x: p.x + by, y: p.y + by }));
    const plan = { low: box([0, 0], [4_000, 4_000]), rm: box([0, 0], [360, 278]), upper: box([0, 0], [8_000, 5_000]), wing: box([11_000, 0], [13_000, 2_000]) };
    const near = roomy(smallLot(slab("low", [0, 0], [4_000, 4_000]), room("rm", [0, 0], [360, 278]), slab("upper", [0, 0], [8_000, 5_000], { levelId: "L2" }), slab("wing", [11_000, 0], [13_000, 2_000])), 0.06);
    const lot = Object.entries(plan).reduce((m, [id, ring]) => (id === "rm" ? roomStored(m, id, { outline: moved(ring) }) : bothStoredAs(m, id, moved(ring))), withBounds(near, "lot", moved(box([-5_000, -5_000], [25_000, 10_000]))));
    expect(outcome(lot, false).found).toBe("");
    expect(outcome(bothStoredAs(lot, "low", moved(plan.low).map((p, i) => (i === 0 ? {} : p))), false).found).toBe("totals, unread");
  });
  it("counts no deck as proof under a damaged roof slab whose placement is out of date", () => {
    const lot = (ring: unknown) => store(roomy(smallLot(...HOME, slab("deck", [0, 0], [6_000, 3_000], { levelId: "L2" }), slab("top", [0, 0], [10_000, 5_000], { levelId: "L2", offsetMm: 3_000 })), 0.06), "top", () => ({ role: "roof", outline: ring }));
    const ell = [[0, 0], [10_000, 0], [10_000, 1_000], [1_000, 1_000], [1_000, 5_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
    expect(outcome(lot(ell), false).found).toBe("");
    const damaged = lot(ell.map((p, i) => (i === 3 ? {} : p)));
    expect(outcome(damaged, false).found).toBe("totals, unread");
    expect(areas(damaged)).toMatchObject({ pass: false, unread: ["top"] });
    // What is left of a plain roof still covers the deck, so the deck is a floor.
    const plain = box([0, 0], [10_000, 5_000]);
    expect(outcome(lot(plain), false).found).toBe("FAR");
    expect(outcome(lot(plain.map((p, i) => (i === 2 ? {} : p))), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it.each([["on", 0], ["20 mm inside", 20], ["1 m inside", 1_000]])("reads a wall %s a side that a damaged slab still has", (_, inset) => {
    const lot = (ring: Vec2[]) => bothStoredAs(roomy(smallLot(LOW, ABOVE, slab("wing", [12_000, 0], [14_000, 2_000]), wall("w", { x: inset, y: 500 }, { x: inset, y: 4_500 }, 3_000)), 0.05), "low", ring);
    const square = box([0, 0], [5_000, 5_000]), ell = [[0, 0], [5_000, 0], [5_000, 2_000], [3_000, 2_000], [3_000, 5_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
    for (const ring of [square, ell]) {
      const { found } = outcome(lot(ring.map((p, i) => (i === 2 ? {} : p)) as Vec2[]), false);
      // Off the edge, the wall shows that the slab is in use, so the one above may be a roof.
      expect(/FAR/.test(found)).toBe(inset < 25);
    }
  });
  it("still fails for one building when an L-shaped slab or room of another lost a corner that faced away", () => {
    const ell = (x0: number) => [[0, 0], [6_000, 0], [6_000, 3_000], [3_000, 3_000], [3_000, 6_000], [0, 6_000]].map(([x = 0, y = 0]) => ({ x: x0 + x, y }));
    const lot = roomy(roomStored(bothStoredAs(smallLot(LOW, ABOVE, slab("east", [14_000, 0], [20_000, 6_000]), room("rm", [14_000, 0], [20_000, 6_000])), "east", ell(14_000)), "rm", { outline: ell(14_000), areaSqM: 27 }), 0.15);
    expect(outcome(lot, false).found).toBe("FAR");
    const without = (at: number) => ell(14_000).map((p, i) => (i === at ? {} : p));
    for (const at of [1, 2]) {
      expect(outcome(bothStoredAs(lot, "east", without(at)), false).found).toMatch(/^FAR, (totals, )?unread$/);
      expect(outcome(roomStored(lot, "rm", { outline: without(at) }), false).found).toBe("FAR");
    }
  });
  it.each([-1, 0, 1])("counts no deck as proof when a diagonal wall stands %i mm from the line the lost corner left", (off) => {
    const sound = roomy(smallLot(LOW, ABOVE, slab("wing", [12_000, 0], [14_000, 2_000]), wall("w", { x: 1_000, y: 4_000 + off }, { x: 4_000, y: 1_000 + off }, 3_000)), 0.1);
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(bothStoredAs(sound, "low", box([0, 0], [5_000, 5_000]).map((p, i) => (i === 2 ? {} : p))), false).found).toBe("totals, unread");
  });
  it("still fails for one building when its slab and a room of another lost corners that faced away", () => {
    const lot = roomy(smallLot(slab("east", [12_000, 0], [17_000, 5_000]), slab("deck", [12_000, 0], [17_000, 5_000], { levelId: "L2" }), LOW, room("rm", [500, 500], [4_500, 4_500])), 0.1);
    const damaged = bothStoredAs(roomStored(lot, "rm", { outline: box([500, 500], [4_500, 4_500]).map((p, i) => (i === 3 ? {} : p)) }), "east", box([12_000, 0], [17_000, 5_000]).map((p, i) => (i === 2 ? {} : p)));
    expect(outcome(damaged, false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it("still fails when all of a pit that a damaged room can have reached is under the platform", () => {
    const lot = roomy(smallLot(slab("pit", [-2_000, 5_000], [4_000, 9_000], { offsetMm: -800 }), slab("platform", [0, 5_000], [5_000, 10_000], { offsetMm: 800 }), slab("wing", [0, 0], [4_000, 4_000]), room("rm", [0, 0], [4_000, 4_000])), 0.1);
    expect(outcome(roomStored(lot, "rm", { outline: box([0, 0], [4_000, 4_000]).map((p, i) => (i === 2 ? {} : p)) }), false).found).toBe("FAR");
  });
  it("still breaks an easement with a shed beside a room, when the damaged slab can't have reached the shed", () => {
    const lot = roomy(smallLot(slab("low", [10_000, 0], [14_000, 4_000]), room("rm", [6_500, 0], [14_000, 4_000]), slab("shed", [4_000, 0], [6_000, 1_500]), zone("ease", SITE_LAYOUT_CLASS.easement, [4_500, 0], [5_500, 1_000])));
    const without = (at: number) => outcome(bothStoredAs(lot, "low", box([10_000, 0], [14_000, 4_000]).map((p, i) => (i === at ? {} : p))), false).found;
    expect(without(2)).toContain("easement");
    expect(without(0)).not.toContain("easement");
  });
  it("still fails for one building when its slab can't have reached the room that is in use in another", () => {
    const lot = roomy(smallLot(LOW, slab("upper", [0, 0], [5_000, 5_000], { levelId: "L2" }), slab("east", [12_000, 0], [17_000, 5_000]), room("east-rm", [12_500, 500], [16_500, 4_500])), 0.1);
    expect(outcome(lot, false).found).toBe("FAR");
    // Without its southwest corner it can only have reached west and south.
    expect(outcome(bothStoredAs(lot, "low", box([0, 0], [5_000, 5_000]).map((p, i) => (i === 0 ? {} : p))), false).found).toMatch(/^FAR, (totals, )?unread$/);
  });
  it.each([["room", "east-rm"], ["slab", "east"]])("still fails for one building when a %s of another lost a corner that can't have reached it", (kind, id) => {
    const lot = roomy(smallLot(LOW, slab("upper", [0, 0], [5_000, 5_000], { levelId: "L2" }), slab("east", [10_000, 0], [15_000, 5_000]), room("east-rm", [10_500, 500], [14_500, 4_500])), 0.1);
    expect(outcome(lot, false).found).toBe("FAR");
    const damaged = kind === "slab" ? bothStoredAs(lot, id, box([10_000, 0], [15_000, 5_000]).map((p, i) => (i === 2 ? {} : p))) : roomStored(lot, id, { outline: box([10_500, 500], [14_500, 4_500]).map((p, i) => (i === 2 ? {} : p)) });
    expect(outcome(damaged, false).found).toMatch(kind === "slab" ? /^FAR, (totals, )?unread$/ : /^FAR$/);
  });
  it("counts no canopy as a pad when the vestibule under it is damaged", () => {
    const lot = smallLot(slab("low", [0, 0], [10_000, 8_000]), room("rm", [500, 500], [9_500, 7_500]), slab("upper", [0, 0], [10_000, 8_000], { levelId: "L2" }), { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L2", outline: box([500, 500], [9_500, 7_500]) }] } as Command,
      slab("vestibule", [10_000, 3_000], [12_000, 5_000]), slab("canopy", [10_000, 2_000], [14_000, 6_000], { offsetMm: 4_000 }));
    const sound = roomy(lot, 5, 20);
    expect(outcome(sound).found).toBe("");
    for (const how of every) expect(outcome(damagedAs(sound, "vestibule", how)).found).toBe("totals, unread");
  });
  it("counts no deck as proof when the slab that seems to cover it lost a corner", () => {
    const ell = [[0, 0], [10_000, 0], [10_000, 1_000], [1_000, 1_000], [1_000, 5_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = smallLot(...HOME, slab("deck", [0, 0], [6_000, 3_000], { levelId: "L2" }), slab("canopy", [0, 0], [10_000, 5_000], { levelId: "L2", offsetMm: 3_000 }));
    const sound = roomy(bothStoredAs(lot, "canopy", ell), 0.06);
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(bothStoredAs(sound, "canopy", ell.map((p, i) => (i === 3 ? {} : p))), false).found).not.toContain("FAR");
  });
  it("counts no ring of door pads as proof when together they outweigh the slab they serve, and still fails on fewer", () => {
    const pads = ([[0, -2_200], [2_000, -2_200], [4_200, 0], [4_200, 2_000], [0, 4_200], [2_000, 4_200]] as const).map(([x, y], i) => slab(`pad-${i}`, [x, y], [x + 2_000, y + 2_000]));
    const lot = (count: number, maxFar: number) => roomy(smallLot(slab("low", [0, 0], [4_000, 4_000]), room("rm", [500, 500], [3_500, 3_500]), ...pads.slice(0, count)), maxFar);
    expect(outcome(lot(6, 0.05)).found).toBe("");
    for (const how of every) {
      expect(outcome(damagedAs(lot(6, 0.05), "low", how)).found).toBe("totals, unread");
      // Four pads are no larger than the slab, so the whole building breaks this limit too.
      expect(outcome(damagedAs(lot(4, 0.03), "low", how)).found).toMatch(/^FAR, (totals, )?unread$/);
    }
  });
  it("still fails when a damaged room can't be over the slab below without being over the one above", () => {
    const lot = (shift: number) => roomy(smallLot(slab("pit", [0, 0], [4_000, 4_000], { offsetMm: -800 }), slab("platform", [shift, 0], [5_000 + shift, 5_000], { offsetMm: 800 }), room("rm", [500, 500], [3_500, 3_500])), 0.05);
    const damaged = (shift: number) => outcome(roomStored(lot(shift), "rm", { outline: box([500, 500], [3_500, 3_500]).slice(0, 2) }), false).found;
    expect(damaged(0)).toBe("FAR");
    expect(damaged(2_000)).toBe("totals");
    // Three corners left of a room with four sides still show that both are in use.
    for (const shift of [0, 2_000]) expect(outcome(roomStored(lot(shift), "rm", { outline: box([500, 500], [3_500, 3_500]).map((p, i) => (i === 2 ? {} : p)) }), false).found).toBe("FAR");
  });
  it("counts no platform as proof when a strip of the pit below it is clear of it", () => {
    const lot = smallLot(slab("pit", [0, 0], [4_000, 4_000], { offsetMm: -800 }), slab("platform", [20, 0], [5_020, 5_000], { offsetMm: 800 }), room("rm", [-3_000, 0], [40, 4_000]));
    expect(outcome(roomy(lot, 0.05)).found).toBe("");
    expect(outcome(roomStored(roomy(lot, 0.05), "rm", { outline: box([-3_000, 0], [40, 4_000]).map((p, i) => (i === 2 ? {} : p)) })).found).toBe("totals");
  });
  it.each([["one corner", 3], ["two corners", 2]])("breaks no setback with a door pad beside %s less of a room whose slab is gone", (_, left) => {
    const sound = roomy(smallLot(...HOME, STOOP, BUFFER, UTILITY));
    expect(outcome(sound).found).toBe("");
    const gone = damagedAs(sound, "low", "an empty list");
    const rm = box([500, 500], [4_500, 4_500]).map((p, i) => (i === 0 || i >= left + 1 ? {} : p));
    const { found } = outcome(roomStored(gone, "rm", { outline: left === 2 ? box([500, 500], [4_500, 4_500]).slice(1, 3) : rm }));
    expect(found).toBe("totals, unread");
  });
  it("still fails on the one readable slab when a lost slab is too high to lie under it and a wall can't be read", () => {
    const lot = roomy(smallLot(slab("lost", [0, 0], [10_000, 5_000], { offsetMm: 300 }), slab("one", [12_000, 0], [22_000, 5_000]), ...SHELL), 0.05);
    const damaged = roomStored(damagedAs(lot, "lost", "an empty list", { directionDeg: 270, rise: 0.05 }), "w-0", { end: null });
    expect(buildingSlabs(damaged).inDoubt).toEqual([]);
    expect(outcome(damaged, false).found).toBe("FAR, unread");
  });
  it("doesn't stop at a wall with no start beside a damaged room", () => {
    const lot = roomy(smallLot(slab("low", [0, 0], [4_000, 4_000]), slab("deck", [0, 0], [5_000, 5_000], { levelId: "L2" }), room("rm", [500, 500], [3_500, 3_500]), wall("w", { x: 0, y: 0 }, { x: 4_000, y: 0 }, 3_500)));
    const damaged = roomStored(roomStored(lot, "rm", { outline: box([500, 500], [3_500, 3_500]).map((p, i) => (i === 3 ? null : p)) }), "w", { start: null });
    expect(areas(damaged)).toMatchObject({ floor: 16, pass: true });
    expect(floorLabel(damaged)).toBe("172 SF GFA");
  });
  it("still fails over a damaged slab when the only room was never drawn", () => {
    const model = roomStored(roomy(smallLot(LOW, ABOVE, slab("wing", [12_000, 0], [13_000, 1_000]), room("rm", [0, 0], [1_000, 1_000])), 0.06), "rm", { outline: [], areaSqM: 0 });
    expect(outcome(damagedAs(model, "low", "two corners"), false).found).toBe("FAR, unread");
  });
  it("still fails beside a room that was listed but never drawn", () => {
    const listed = { ...withBounds(smallLot(LOW, ABOVE), "lot", box([-5_000, -5_000], [25_000, 10_000])) };
    const rm = { ...build(room("rm", [0, 0], [1_000, 1_000])).elements["rm"], outline: [], areaSqM: 0 };
    const model = roomy({ ...listed, elements: Object.assign({ ...listed.elements }, { rm }) }, 0.06);
    expect(outcome(model, false).found).toBe("FAR");
  });
});

it("keeps the failures of the ground floor when only an upper slab may be a roof", () => {
  const lot = smallLot(FLOOR, room("rm", [500, 500], [4_500, 4_500]), slab("low", [12_000, 0], [17_000, 5_000]), slab("above", [12_000, 0], [17_000, 5_000], { levelId: "L2" }));
  expect(outcome(damagedAs(lot, "low", "an empty list"), false).found).toBe("FAR, impervious, open space, parking, loading, unread");
});

it.each(["one corner lost", "an empty list"] as const)("fails no limit for an upper slab when the slab below is in use and has %s", (how) => {
  const sound = smallLot(LOW, ABOVE, room("rm", [500, 500], [4_500, 4_500]), slab("wing", [12_000, 0], [13_000, 1_000]));
  const { lot: parcel } = sound.elements;
  if (parcel?.kind !== "zone") throw new Error("Missing parcel");
  const roomy: ModelState = { ...sound, elements: { ...sound.elements, lot: { ...parcel, values: { ...parcel.values, [SITE_LAYOUT_PARAM.maxFar]: 0.06 } } } };
  expect(outcome(roomy, false).found).not.toContain("FAR");
  expect(outcome(damagedAs(roomy, "low", how), false).found).not.toContain("FAR");
});

it("still reports missing loading spaces when a room gives the ground floor", () => {
  const lot = smallLot(LOW, ABOVE, room("rm", [500, 500], [4_500, 4_500]));
  expect(outcome(damagedAs(lot, "low", "two corners"), false).found).toBe("parking, loading, totals, unread");
});

it("stops when the space that shows an upper floor has no outline, rather than pass a limit", () => {
  const space = (spaceId: string, levelId: string) => ({ type: "create_space", spaces: [{ spaceId, number: spaceId, name: spaceId, levelId, outline: box([0, 0], [10_000, 5_000]) }] }) as Command;
  const strict = smallLot(FLOOR, slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), space("sp", "L2"), space("gr", "L1"));
  const parcel = strict.elements[asElementId("lot")];
  if (parcel?.kind !== "zone") throw new Error("Missing parcel");
  const lot: ModelState = { ...strict, elements: { ...strict.elements, lot: { ...parcel, values: { ...parcel.values, [SITE_LAYOUT_PARAM.maxFar]: 0.15 } } } };
  expect(outcome(lot, false).found).toContain("FAR");
  // Without the upper floor it is within the limit.
  const { upper: _upper, sp: _sp, ...ground } = lot.elements;
  expect(outcome({ ...lot, elements: ground }, false).found).not.toContain("FAR");
  expect(() => outcome(withBounds(lot, "sp", null as never), false)).toThrow();
});

it("reads two sound floors under a slab with no corners and an unreadable level", () => {
  const lot = smallLot(slab("a", [0, 0], [5_000, 5_000]), slab("b", [12_000, 0], [17_000, 5_000]), room("rm", [12_000, 0], [17_000, 5_000]), slab("lost", [0, 0], [5_000, 5_000], { offsetMm: 3_000 }));
  const lost = store(lot, "lost", (el) => ({ outline: [], partition: { level: 1 }, placement: { ...el.placement, levelId: undefined } }));
  expect(areas(lost)).toMatchObject({ floor: 50, pass: false, unread: ["lost"] });
});

it("does not infer site failures from a sound building outside the parcel", () => {
  const model = smallLot(slab("other", [35_000, 0], [45_000, 5_000]), FLOOR);
  expect(outcome(bothStoredAs(model, "floor", holed(0)), false).found).toBe("totals, unread");
});

describe("a failure that a slab in doubt can't undo", () => {
  const P = SITE_LAYOUT_PARAM;
  const LAX = { [P.maxFar]: 9, [P.maxImperviousPct]: 99, [P.minOpenSpacePct]: 1, [P.parkingRatioPer1000Sf]: 0, [P.requiredLoadingSpaces]: 0 };
  const set = (id: string, values: object) => ({ type: "set_element_values", elementIds: [id], values }) as Command;
  const withLimits = (model: ModelState, more: object): ModelState => {
    const { lot } = model.elements;
    if (lot?.kind !== "zone") throw new Error("Missing parcel");
    return { ...model, elements: { ...model.elements, lot: { ...lot, values: { ...lot.values, ...LAX, ...more } } } };
  };
  const bay = (stalls: number, min: Pt, max: Pt): Command[] => [zone("bay", SITE_LAYOUT_CLASS.parkingBay, min, max), set("bay", { [P.stallCount]: stalls, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 })];
  const basis = (model: ModelState) => withPackSet(SET, () => evaluateSiteStatistics(model)).controlBasis;

  /** The room "rm" with only its first corner left. */
  const roomLeft = (model: ModelState): ModelState => ({ ...model, elements: Object.assign({ ...model.elements }, { rm: { ...model.elements["rm"], outline: [{ x: 0, y: 0 }, {}, {}, {}] } }) });
  /** A space over a deep slab and beside a raised deck. It is an L, and its first corner is lost. `flip` draws all of it from the other end of the lot. */
  const ELL = [[6_000, 3_000], [11_500, 3_000], [11_500, 6_000], [10_000, 6_000], [10_000, 7_000], [6_000, 7_000]].map(([x = 0, y = 0]) => ({ x, y }));
  const space = (id: string, outline: Vec2[]) => ({ spaceId: id, number: id, name: id, levelId: "L1", outline });
  const BELOW = { type: "create_level", levelId: "B", name: "Basement", elevationMm: -800 } as Command;

  it("adds what one damaged space needs to show a slab in use to the least of another", () => {
    const sound = smallLot(BELOW, slab("pit", [4_000, 0], [7_400, 4_800], { levelId: "B" }), slab("deck", [0, 0], [5_000, 6_000], { offsetMm: 500 }),
      { type: "create_space", spaces: [space("a", ELL), space("b", box([13_500, 3_000], [21_500, 7_000]))] });
    const lost = withBounds(withBounds(sound, "a", ELL.with(0, {} as Vec2)), "b", box([13_500, 3_000], [21_500, 7_000]).with(2, {} as Vec2));
    // At least 9.5 m2 and 16 m2, on a lot that may have 22.5 m2.
    expect(outcome(lost, false).found).toMatch(/impervious, open space/);
  });
  it("adds up what two damaged spaces need to show two slabs in use", () => {
    const flip = (ring: readonly Vec2[]): Vec2[] => ring.map((p) => ({ x: 25_000 - p.x, y: p.y })).toReversed();
    const sound = smallLot(BELOW, slab("pit", [4_000, 0], [7_400, 4_800], { levelId: "B" }), slab("deck", [0, 0], [5_000, 6_000], { offsetMm: 500 }),
      slab("pit2", [17_600, 0], [21_000, 4_800], { levelId: "B" }), slab("deck2", [20_000, 0], [25_000, 6_000], { offsetMm: 500 }), { type: "create_space", spaces: [space("a", ELL), space("b", flip(ELL))] });
    const lost = withBounds(withBounds(sound, "a", ELL.with(0, {} as Vec2)), "b", flip(ELL).with(5, {} as Vec2));
    // At least 9.5 m2 each.
    expect(outcome(withLimits(lost, { [P.maxImperviousPct]: 4, [P.minOpenSpacePct]: 96 }), false).found).toMatch(/impervious, open space/);
    expect(outcome(withLimits(lost, { [P.maxImperviousPct]: 4.5, [P.minOpenSpacePct]: 95.5 }), false).found).not.toMatch(/impervious|open space/);
  });

  it("leaves the cover open in survey coordinates, where a repaired space can measure less than the rooms in it", () => {
    const far = (ring: readonly Vec2[]): Vec2[] => ring.map((p) => ({ x: p.x + 500_000_000, y: p.y + 4_000_000_000 })), ring = far(box([6_000, 3_000], [9_000, 9_000]));
    const near = smallLot(zone("drive", SITE_LAYOUT_CLASS.pavementArea, [11_000, -3_000], [24_500, 9_000]), BELOW, slab("pit", [4_000, 0], [7_400, 4_800], { levelId: "B" }), slab("deck", [0, 0], [5_000, 6_000], { offsetMm: 500 }),
      { type: "create_space", spaces: [space("sp", ring)] }, room("r1", [6_000, 3_000], [7_600, 9_000]), room("r2", [7_400, 3_000], [9_000, 9_000]), { type: "make_spaces_from_rooms", roomIds: ["r1", "r2"] } as unknown as Command);
    const moved = ["pit", "deck"].reduce((model, id) => store(model, id, (el) => ({ outline: far(el.outline), placement: { ...el.placement, outline: far(el.outline) } })), near);
    const rooms = Object.fromEntries(["r1", "r2"].map((id) => { const el = moved.elements[id]; if (el?.kind !== "room") throw new Error(`no room ${id}`); return [id, { ...el, outline: far(el.outline), placement: { kind: "area", levelId: "L1", outline: far(el.outline), offsetMm: 300 } }]; }));
    const placed = { ...moved, elements: Object.assign({ ...moved.elements }, rooms) };
    const sound = withLimits(withBounds(withBounds(placed, "lot", far(box([-5_000, -5_000], [25_000, 10_000]))), "drive", far(box([11_000, -3_000], [24_500, 9_000]))), { [P.maxImperviousPct]: 40, [P.minOpenSpacePct]: 60 });
    expect(outcome(sound).found).toBe("");
    expect(outcome(withBounds(sound, "sp", ring.with(0, {} as Vec2))).found).not.toMatch(/impervious|open space/);
  });
  it.each(["", ", and the room beside it lost one too"])("leaves a deck open when a slanting recess in the roof over it lost its inner corner%s", (also) => {
    const ring = (...points: Pt[]): Vec2[] => points.map(([x, y]) => ({ x, y }));
    const terrace = ring([0, 0], [4_000, 0], [3_000, 1_000], [7_000, 1_000], [7_000, 0], [10_000, 0], [10_000, 6_000], [0, 6_000]), ell = ring([-2_500, -2_000], [500, -2_000], [500, 3_300], [7_000, 3_300], [7_000, 6_000], [-2_500, 6_000]);
    const plan = smallLot({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -3_000 }, { type: "create_space", spaces: [{ ...space("sp", box([2_500, 100], [4_500, 1_500])), levelId: "B" }] },
      slab("pit", [2_000, -700], [5_000, 2_300], { levelId: "B" }), slab("deck", [500, -1_700], [6_500, 3_300]), slab("wing", [-2_500, 0], [500, 2_000]), slab("top", [0, 0], [10_000, 6_000], { offsetMm: 3_000 }),
      zone("ease", SITE_LAYOUT_CLASS.easement, [2_000, -1_500], [5_000, -500]), zone("yard", SITE_LAYOUT_CLASS.setback, [-4_000, -4_000], [2_000, 8_000]), ...bay(1, [11_500, 0], [14_500, 5_000]), ...(also ? [room("rm", [-2_500, 0], [500, 2_000])] : []));
    const as = (roof: readonly Vec2[], outline: readonly Vec2[]): ModelState => {
      const model = store(plan, "top", (el) => ({ role: "roof", outline: roof, ...(also ? { placement: { ...el.placement, outline: roof } } : {}) }));
      return also ? { ...model, elements: Object.assign({ ...model.elements }, { rm: { ...model.elements["rm"], outline } }) } : model;
    };
    // The recess runs in under the roof past the end of its opening, and leaves the middle of the deck in the open.
    expect(outcome(as(terrace, ell)).found).not.toMatch(/FAR|impervious|open space|parking|setback|easement/);
    expect(outcome(as(terrace.with(2, {} as Vec2), ell.with(2, {} as Vec2))).found).not.toMatch(/FAR|impervious|open space|parking|setback|easement/);
  });
  it("counts a slab in use for every canopy that only goes because of it, also when there are too many to try", () => {
    const grid = (n: number, make: (x: number, y: number, i: number) => Command) => Array.from({ length: n * n }, (_, i) => make((i % n) * 1_500, Math.floor(i / n) * 1_500, i));
    const sound = smallLot(...Array.from({ length: 6 }, (_, i) => slab(`s${i}`, [0, i * 1_500 + 550], [23_000, i * 1_500 + 950], { offsetMm: -500 })), room("rm", [0, 0], [9_000, 9_000]),
      ...grid(6, (x, y, i) => slab(`p${i}`, [x, y], [x + 1_500, y + 1_500])), ...grid(5, (x, y, i) => slab(`c${i}`, [x + 1_000, y + 1_000], [x + 2_000, y + 2_000], { levelId: "L2" })));
    // The strips have 55.2 m2. Each canopy has 1 m2, or needs a slab of 2.25 m2 that at most four share: 69.2 m2 in all, where 67.5 m2 is allowed.
    expect(outcome(withLimits(roomLeft(sound), { [P.maxFar]: 0.15 }), false).found).toMatch(/FAR/);
    expect(outcome(withLimits(roomLeft(sound), { [P.maxFar]: 0.3 }), false).found).not.toMatch(/FAR/);
  });
  it("allows only once for rounding when there are too many sums to try", () => {
    const landings = Array.from({ length: 20 }, (_, i) => slab(`p${i}`, [1_000 * i, -1_500 - ((i * i * 71) % 499)], [1_000 * (i + 1), 0]));
    const model = withBounds(roomLeft(smallLot(slab("house", [0, 0], [20_000, 5_000]), room("rm", [0, 0], [20_000, 5_000]), ...landings)), "lot", box([-5_000, -5_000], [25_000, 9_800]));
    // The slabs have 1,433.91 sq ft, and 1,433.75 is allowed. Rounding the building and its pads takes off 0.1 at most.
    expect(outcome(withLimits(model, { [P.maxImperviousPct]: 30, [P.minOpenSpacePct]: 70 }), false).found).toMatch(/impervious, open space/);
  });

  it("leaves the totals open when only the older placement of a damaged topping covers a deck", () => {
    const ring = box([0, 0], [5_000, 5_000]);
    const plan = smallLot({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -3_000 }, { type: "create_space", spaces: [{ ...space("sp", box([500, 500], [4_500, 4_500])), levelId: "B" }] },
      slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), slab("wing", [-4_000, 0], [-2_000, 2_000]), slab("site-slab-top", [-5_000, 0], [5_000, 5_000], { offsetMm: 25 }), ...bay(1, [8_000, 0], [11_000, 6_000]));
    const lot = withLimits(plan, { [P.maxFar]: 0.08, [P.maxImperviousPct]: 5, [P.minOpenSpacePct]: 95, [P.parkingRatioPer1000Sf]: 3 });
    // The topping rises to the east. From its older placement, further west, it would be high enough to cover the deck.
    const sound = store(lot, "site-slab-top", (el) => ({ outline: ring, thickness: 25, placement: { ...el.placement, slope: { rise: 0.008, directionDeg: 0 } } }));
    expect(outcome(sound).found).toBe("");
    expect(outcome(store(sound, "site-slab-top", () => ({ outline: ring.with(2, {} as Vec2) }))).found).not.toMatch(/FAR|impervious|open space|parking|check: total/);
  });

  // On 450 m2, the sound wing is 20 m2 (215 sq ft) and the deck that may be a roof is 50 m2 more.
  const sound = smallLot(slab("wing", [12_000, 0], [16_000, 5_000]), FLOOR, slab("deck", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }));
  const parked = smallLot(slab("wing", [12_000, 0], [16_000, 5_000]), FLOOR, slab("deck", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }), ...bay(1, [18_000, 0], [21_000, 5_000]));
  it.each<[string, ModelState, object, object]>([
    ["FAR", sound, { [P.maxFar]: 0.044 }, { [P.maxFar]: 0.045 }],
    ["impervious", sound, { [P.maxImperviousPct]: 4.4 }, { [P.maxImperviousPct]: 4.5 }],
    ["open space", sound, { [P.minOpenSpacePct]: 95.6 }, { [P.minOpenSpacePct]: 95.5 }],
    ["parking", parked, { [P.parkingRatioPer1000Sf]: 4.7 }, { [P.parkingRatioPer1000Sf]: 4.6 }],
  ])("keeps the %s failure when the sound floor alone breaks the limit, and leaves it open when it doesn't", (name, lot, broken, met) => {
    const lost = damagedAs(lot, "floor", "an empty list");
    const found = (limits: object) => outcome(withLimits(lost, limits), false).found.split(", ");
    expect(found(broken)).toContain(name);
    expect(found(met)).not.toContain(name);
  });

  it("shows no pass when a slab with no corners left may have been under one that counts", () => {
    const lot = withLimits(smallLot(FLOOR, slab("low", [12_000, 0], [16_000, 5_000]), slab("deck", [12_000, 0], [16_000, 5_000], { offsetMm: 4_000 })), {});
    const scope = (model: ModelState) => withPackSet(SET, () => evaluateSiteStatistics(model)).scope;
    const checked = (is: boolean) => ({ far: is, impervious: is, openSpace: is, parking: is });
    expect(scope(lot)).toMatchObject(checked(true));
    const lost = bothStoredAs(lot, "low", []);
    expect(buildingSlabs(lost).inDoubt?.map((d) => [d.slab.id, d.maybe])).toEqual([["deck", "roof"]]);
    expect(scope(lost)).toMatchObject(checked(false));
  });

  it("says that an area can be too large, whether or not the check is left open", () => {
    const lot = smallLot(LOW, ABOVE, slab("wing", [12_000, 0], [16_000, 5_000]), room("rm", [0, 0], [4_000, 4_000]));
    const { rm } = lot.elements;
    const lost: ModelState = { ...lot, elements: { ...lot.elements, rm: { ...rm, outline: [{ x: 0, y: 0 }, {}, {}, {}] } as unknown as NonNullable<typeof rm> } };
    const text = (maxFar: number) => said(withLimits(lost, { [P.maxFar]: maxFar }));
    const warning = /because the outline of room "rm" is damaged\. The areas here can be too large\. A check is left open when that could change its result/;
    expect(text(0.05)).toMatch(warning);
    expect(text(0.05)).toMatch(/Provided FAR/);
    expect(text(0.15)).toMatch(warning);
    expect(text(0.15)).not.toMatch(/Provided FAR/);
  });

  it("plans no accessible stalls from a required count that isn't certain", () => {
    const lost = withLimits(damagedAs(parked, "floor", "an empty list"), { [P.parkingRatioPer1000Sf]: 5 });
    expect(said(lost)).toMatch(/Provided parking/);
    expect(said(lost)).not.toMatch(/At the zoning target/);
    expect(basis(lost)).toMatchObject({ floorsInDoubt: true });
    expect(basis(lost)).not.toHaveProperty("parkingInDoubt");
  });

  it("leaves the stalls open when four pads are a quarter of their slab each, so that only rounding differs", () => {
    const p = 8.25 * 304.8;
    const pads = ([[p, -p, 2 * p, 0], [-p, p, 0, 2 * p], [0, -p, p, 0], [-p, 0, 0, p]] as const).map(([x, y, toX, toY], i) => slab(`pad${i}`, [x, y], [toX, toY]));
    const lot = withLimits(withBounds(smallLot(slab("wing", [0, 9_000], [7 * 304.8, 9_000 + 37.3 * 304.8]), slab("low", [0, 0], [2 * p, 2 * p]), room("rm", [100, 100], [2 * p - 100, 2 * p - 100]), ...pads, ...bay(2, [9_000, 0], [15_000, 5_000])),
      "lot", box([-3_500, -3_500], [16_500, 21_275])), { [P.parkingRatioPer1000Sf]: 3.75 });
    expect(outcome(lot).found).toBe("");
    const lost = bothStoredAs(lot, "low", [{ x: 0, y: 0 }, { x: 2 * p, y: 2 * p }]);
    expect(outcome(lost).found).not.toMatch(/parking|check: total/);
    expect(basis(lost)).toMatchObject({ parkingInDoubt: true });
  });

  const AROUND = ([[0, -2_200], [2_000, -2_200], [4_200, 0], [4_200, 2_000], [0, 4_200], [2_000, 4_200]] as const).map(([x, y], i) => slab(`pad${i}`, [x, y], [x + 2_000, y + 2_000]));
  it.each(["one corner lost", "an empty list"] as const)("counts the slab that six pads need, after %s", (how) => {
    // The pads are 24 m2. A slab they all serve is 16 m2 at least, so 16 m2 of floor is the least there is.
    const lot = damagedAs(smallLot(slab("low", [0, 0], [4_000, 4_000]), room("rm", [500, 500], [3_500, 3_500]), ...AROUND), "low", how);
    const found = (maxFar: number) => outcome(withLimits(lot, { [P.maxFar]: maxFar }), false).found;
    expect(found(15.9 / 450)).toContain("FAR");
    expect(found(16.1 / 450)).not.toContain("FAR");
  });

  it.each<[string, Vec2[], boolean]>([
    ["make a shed that only touches the slab's west side", box([-4_000, 1_000], [-50, 3_000]), true],
    ["make a shed that only touches the slab's south side", box([1_000, -4_000], [3_000, -50]), true],
    ["go all round the slab", box([-500, -500], [4_500, 4_500]), false],
  ])("tells whether walls that %s can show a use of it", (_, shed, fails) => {
    // The deck is a roof only if the slab under it is in use.
    const walls = shed.map((p, i) => wall(`w-${i}`, p, shed[(i + 1) % 4] ?? p, 3_000));
    const lot = smallLot(...walls, slab("low", [0, 0], [4_000, 4_000]), slab("deck", [2_500, 2_500], [7_500, 7_500], { levelId: "L2" }), slab("wing", [14_000, 0], [16_000, 2_000]));
    const lost = bothStoredAs(withLimits(lot, { [P.maxFar]: 22 / 450 }), "low", box([0, 0], [4_000, 4_000]).map((p, i) => (i === 2 ? {} : p)));
    expect(/FAR/.test(outcome(lost, false).found)).toBe(fails);
  });

  const ft = 304.8, ONE_CORNER = [{ x: 500, y: 500 }, {}, {}, {}];
  const coverOf = (maxImperviousPct: number) => ({ [P.maxImperviousPct]: maxImperviousPct, [P.minOpenSpacePct]: 100 - maxImperviousPct });
  it("finds no rounding between the building and thirteen pads of different whole square feet", () => {
    const pads = Array.from({ length: 13 }, (_, i) => slab(`pad${i}`, [5 * i * ft, -(4 + i) * ft], [(5 * i + 5) * ft, 0]));
    const lot = withLimits(withBounds(smallLot(slab("low", [0, 0], [65 * ft, 20 * ft]), room("rm", [500, 500], [60 * ft, 18 * ft]), ...pads), "lot", box([-10 * ft, -20 * ft], [109.996 * ft, 30 * ft])), coverOf(32.5));
    expect(outcome(roomAs(lot, ONE_CORNER), false).found).toMatch(/impervious, open space/);
  });

  it.each(["in order", "in reverse"])("gives the same result with two bases of about a square foot listed %s", (order) => {
    // One is just over a square foot, so it can be a floor. The other is just under.
    const ell = plan([0, 0], [8_000, 0], [8_000, 4_000], [4_000, 4_000], [4_000, 8_000], [0, 8_000]), bases = [slab("a", [5_100, 5_100], [5_404.8, 5_404.8]), slab("b", [6_400, 5_500], [6_704.8, 5_804.8])];
    const lot = withBounds(smallLot(slab("low", [0, 0], [8_000, 8_000]), room("rm", [0, 0], [8_000, 8_000]), slab("court", [5_100, 5_500], [6_400, 6_800]), ...(order === "in order" ? bases : bases.reverse())), "lot", box([0, 0], [10_000, 10_000]));
    const sound = withLimits(roomAs(bothStoredAs(lot, "low", ell), ell), coverOf(49.83));
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(roomAs(sound, ell.map((p, i) => (i === 3 ? {} : p))), false).found).not.toMatch(/impervious|open space/);
  });

  it("keeps the failure of a shed when many damaged slabs may have served the same pads", () => {
    const pads = Array.from({ length: 20 }, (_, i) => slab(`pad${i}`, [1_000 * i, -1_000 - 10 * i], [1_000 * (i + 1), 0]));
    const hosts = Array.from({ length: 7 }, (_, i) => slab(`host${i}`, [3_000 * i, 0], [3_000 * (i + 1), 4_000]));
    const lot = withLimits(smallLot(...hosts, slab("shed", [-4_000, 5_000], [16_000, 9_000]), room("store", [-3_900, 5_100], [15_900, 8_900]), room("rm", [100, 100], [20_900, 3_900]), ...pads), { [P.maxFar]: 0.15, [P.parkingRatioPer1000Sf]: 3 });
    expect(outcome(hosts.reduce((model, _, i) => bothStoredAs(model, `host${i}`, []), lot), false).found).toContain("FAR, parking");
  });

  it("counts the rooms when the last slab on the ground may be a roof deck", () => {
    const basement: Command[] = [{ type: "create_level", levelId: asElementId("B"), name: "B", elevationMm: -3_000 }, { type: "create_space", spaces: [{ spaceId: asElementId("sp"), number: "1", name: "Basement", levelId: asElementId("B"), outline: box([500, 500], [4_500, 4_500]) }] }];
    const lot = smallLot(...basement, slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), room("rm", [10_000, 0], [18_000, 5_000]));
    const lost = withBounds(lot, "sp", box([500, 500], [4_500, 4_500]).slice(0, 2));
    expect(buildingSlabs(lost).inDoubt?.map((d) => [d.slab.id, d.maybe])).toEqual([["deck", "roof"]]);
    // The deck is 25 m2. Without it, the room gives 40 m2.
    expect(outcome(withLimits(lost, coverOf(5)), false).found).toMatch(/impervious, open space/);
  });

  it("counts the rooms when the last floor may be a pad of a massing study's slab", () => {
    const lot = smallLot(zone("study", SITE_LAYOUT_CLASS.parcel, [-60_000, -60_000], [60_000, 60_000]), slab("tower", [0, 0], [10_000, 10_000]), slab("porch", [10_000, 0], [14_000, 4_000]), room("rm", [500, 500], [9_500, 9_500]), room("shop", [15_000, 0], [23_000, 5_000]),
      { type: "set_element_values", elementIds: [asElementId("study"), asElementId("tower")], values: { [P.massingStudy]: "study" } });
    const lost = roomAs(lot, ONE_CORNER);
    expect(buildingSlabs(lost).inDoubt?.map((d) => [d.slab.id, d.maybe])).toContainEqual(["porch", "pad"]);
    expect(outcome(withLimits(lost, { [P.maxFar]: 0.03, [P.parkingRatioPer1000Sf]: 3 }), false).found).toContain("FAR, parking");
  });

  it("can leave the smallest floor when the rooms would give more than it", () => {
    // Every slab but the tower's may be a pad of it. Were they all, the shop would count, at 40 m2. One of 4 m2 left is less.
    const lot = smallLot(zone("study", SITE_LAYOUT_CLASS.parcel, [-60_000, -60_000], [60_000, 60_000]), slab("tower", [0, 0], [10_000, 10_000]), slab("porch", [10_000, 0], [14_000, 4_000]), slab("stoop", [-2_000, 0], [0, 2_000]), room("rm", [500, 500], [9_500, 9_500]), room("shop", [15_000, 0], [23_000, 5_000]),
      { type: "set_element_values", elementIds: [asElementId("study"), asElementId("tower")], values: { [P.massingStudy]: "study" } });
    const found = (maxFar: number) => outcome(withLimits(roomAs(lot, ONE_CORNER), { [P.maxFar]: maxFar }), false).found;
    expect(found(3.9 / 450)).toContain("FAR");
    expect(found(4.1 / 450)).not.toContain("FAR");
  });

  it("leaves the area of the rooms open while a pad may be the first floor", () => {
    // The tower is a massing study. Without its inside corner it comes near the kiosk, which then reads as its pad. Then no floor counts, so the shop does.
    const ell = plan([0, -4_000], [10_000, -4_000], [10_000, 0], [4_000, 0], [4_000, 6_000], [0, 6_000]);
    const lot = smallLot(zone("study", SITE_LAYOUT_CLASS.parcel, [-60_000, -60_000], [60_000, 60_000]), slab("tower", [0, -4_000], [10_000, 6_000]), slab("kiosk", [6_500, 2_500], [8_500, 4_500]), room("rm", [500, -3_500], [9_500, -500]), room("shop", [15_000, 0], [23_000, 5_000]),
      { type: "set_element_values", elementIds: [asElementId("study"), asElementId("tower")], values: { [P.massingStudy]: "study" } });
    const sound = withLimits(bothStoredAs(lot, "tower", ell), { [P.maxFar]: 5 / 450 });
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(bothStoredAs(sound, "tower", ell.map((p, i) => (i === 3 ? {} : p))), false).found).not.toContain("FAR");
  });

  it("can take a slab away as a pad when it can't be a roof deck", () => {
    // The step over the pit is a roof only if the pit is in use, and then the pit is a floor. As pads of the house, both go.
    const lot = smallLot(slab("low", [0, 0], [8_000, 8_000]), room("rm", [500, 500], [7_500, 7_500]), slab("pit", [8_000, 0], [10_000, 2_000], { offsetMm: -800 }), slab("step", [8_200, 200], [10_200, 2_200], { offsetMm: 800 }));
    const lost = roomAs(lot, ONE_CORNER), found = (model: ModelState) => outcome(withLimits(model, { [P.maxFar]: 65 / 450 }), false).found;
    expect(buildingSlabs(lost).inDoubt?.map((d) => [d.slab.id, d.maybe])).toEqual([["pit", "pad"], ["step", "roof"]]);
    expect(found(lot)).toBe("");
    expect(found(lost)).not.toContain("FAR");
  });

  const study = (...ids: string[]): Command[] => [zone("study", SITE_LAYOUT_CLASS.parcel, [-60_000, -60_000], [60_000, 60_000]), { type: "set_element_values", elementIds: ["study", ...ids].map(asElementId), values: { [P.massingStudy]: "study" } }];
  const level = (name: string, elevationMm: number): Command => ({ type: "create_level", levelId: asElementId(name), name, elevationMm });
  const spaceAt = (levelId: string, min: Pt, max: Pt): Command => ({ type: "create_space", spaces: [{ spaceId: asElementId("sp"), number: "1", name: "Space", levelId: asElementId(levelId), outline: box(min, max) }] });
  const halfLost = (model: ModelState, min: Pt, max: Pt): ModelState => withBounds(model, "sp", box(min, max).slice(0, 2));

  it("keeps every failure of a building with no damage when a total rounds down to its limit", () => {
    // 1,000.05 ft2 reads 1,000.1 in floating point, and is over each limit by less than a tenth.
    const ft = (x: number, y: number): Pt => [x * 304.8, y * 304.8], parking = { [P.stallCount]: 1, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 };
    const lot = withLimits(withBounds(smallLot(slab("house", [0, 0], ft(28.25, 35.4)), zone("bay", SITE_LAYOUT_CLASS.parkingBay, ft(29, 0), ft(39, 20)), { type: "set_element_values", elementIds: [asElementId("bay")], values: parking }), "lot", box([0, 0], ft(40, 50))), { [P.maxFar]: 0.5, [P.maxImperviousPct]: 60, [P.minOpenSpacePct]: 40, [P.parkingRatioPer1000Sf]: 1 });
    expect(statistics(lot).totalGfaSqFt).toBe(1_000.1);
    expect(outcome(lot, false).found).toBe("FAR, impervious, open space, parking");
  });

  it("takes two decks over one basement away together", () => {
    // In use, the basement makes both decks roofs, and the 40 m2 room gives the footprint. Otherwise both are floors, 25 m2.
    const lot = smallLot(level("B", -3_000), spaceAt("B", [500, 500], [4_500, 4_500]), slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("left", [0, 0], [2_500, 5_000]), slab("right", [2_500, 0], [5_000, 5_000]), room("shop", [10_000, 0], [18_000, 5_000]));
    const found = (pct: number) => outcome(halfLost(withLimits(lot, coverOf(pct)), [500, 500], [4_500, 4_500]), false).found;
    expect(found(5)).toBe("impervious, open space");
    expect(found(5.6)).toBe("");
  });

  it("makes both landings of a slab pads or neither", () => {
    // If the study slab is in use, both landings are pads and the 40 m2 shop gives the floor area. Otherwise they are floors, 20 m2.
    const lot = smallLot(slab("tower", [0, 0], [10_000, 10_000]), slab("porch", [6_000, -4_000], [10_000, 0]), slab("stoop", [0, -2_000], [2_000, 0]), room("rm", [-4_000, 5_000], [400, 9_000]), room("shop", [15_000, 0], [23_000, 5_000]), ...study("tower"));
    const lost = roomAs(lot, box([-4_000, 5_000], [400, 9_000]).map((p, i) => (i === 2 ? {} : p)));
    expect(outcome(withLimits(lost, { [P.maxFar]: 19.9 / 450 }), false).found).toContain("FAR");
  });

  it.each([2, 9, 14])("keeps one of %s landings that a canopy over all of them needs", (count) => {
    // The smallest landing in use, 3.2 m2, makes the canopy a roof. All the others are pads then.
    const landings = Array.from({ length: count }, (_, i) => slab(`landing${i}`, [1_400 * i, -2_000], [1_400 * i + (i === 1 ? 1_100 : 1_300), 0]));
    const lost = roomAs(smallLot(slab("low", [0, 0], [20_000, 5_000]), ...landings, slab("canopy", [0, -2_000], [20_000, 0], { levelId: "L2" }), room("rm", [0, 0], [20_000, 5_000])), [{ x: 0, y: 0 }, { x: 20_000, y: 0 }, {}, {}]);
    const found = (areaM2: number) => outcome(withLimits(lost, { [P.maxFar]: areaM2 / 450 }), false).found;
    expect(found(102.1)).toContain("FAR");
    expect(found(102.3)).not.toContain("FAR");
  });

  it("counts a base and the plinth on it when a room can only be on both", () => {
    // Both are within a metre of the room, so the canopy is a roof only if both are floors.
    const lot = smallLot(slab("low", [0, 0], [4_000, 5_000]), slab("base", [4_000, 0], [6_000, 2_000], { offsetMm: -800 }), slab("plinth", [4_000, 0], [6_000, 2_000], { offsetMm: 800 }), slab("canopy", [4_000, -3_000], [6_000, 2_000], { levelId: "L2" }), room("rm", [0, 0], [6_000, 5_000]));
    const lost = roomAs(lot, [{ x: 0, y: 0 }, {}, {}, { x: 0, y: 5_000 }]);
    const found = (areaM2: number) => outcome(withLimits(lost, { [P.maxFar]: areaM2 / 450 }), false).found;
    expect(found(27.9)).toContain("FAR");
    expect(found(28.1)).not.toContain("FAR");
  });

  it("leaves a deck open that only an older placement of a damaged roof covers", () => {
    const lot = smallLot(level("B", -3_000), slab("low", [2_000, 2_000], [6_000, 6_000], { levelId: "B" }), spaceAt("B", [2_100, 2_100], [5_900, 5_900]), slab("deck", [2_000, 2_000], [6_000, 6_000]), slab("top", [0, 0], [5_000, 5_000], { offsetMm: 3_000 }), slab("wing", [8_000, 0], [10_000, 2_000]));
    const sound = withLimits(store(lot, "top", () => ({ role: "roof", outline: box([0, 0], [1_500, 5_000]) })), { [P.maxFar]: 0.05, ...coverOf(5) });
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(outlineLost(sound, "top"), false).found).not.toMatch(/FAR|impervious|open space/);
  });

  it("counts the damaged space itself when it leaves no floor", () => {
    const lost = (min: Pt, max: Pt) => [{} as Vec2, ...box(min, max).slice(1)];
    // To make the porch a pad, the space has to be on the study slab. What is left of it, 32.5 m2, is beside that.
    const porch = smallLot(slab("tower", [0, -5_000], [10_000, 5_000]), slab("porch", [0, 5_000], [5_000, 10_000]), spaceAt("L1", [8_000, 3_000], [18_000, 9_500]), ...study("tower"));
    expect(outcome(withLimits(withBounds(porch, "sp", lost([8_000, 3_000], [18_000, 9_500])), { [P.maxFar]: 0.05, [P.parkingRatioPer1000Sf]: 3 }), false).found).toMatch(/FAR.*parking/);
    // In the same way, 29.25 m2 on the ground when the pit makes the deck a roof.
    const split = smallLot(level("B", -800), slab("pit", [4_000, 0], [8_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000], { offsetMm: 500 }), spaceAt("L1", [6_000, 3_000], [15_000, 9_500]));
    expect(outcome(withLimits(withBounds(split, "sp", lost([6_000, 3_000], [15_000, 9_500])), coverOf(5)), false).found).toMatch(/impervious, open space/);
  });

  it("knows that a damaged basement slab can't cover a deck above it", () => {
    const space = (spaceId: string, min: Pt, max: Pt): Command => ({ type: "create_space", spaces: [{ spaceId: asElementId(spaceId), number: spaceId, name: spaceId, levelId: asElementId("B"), outline: box(min, max) }] });
    const lot = smallLot(level("B", -3_000), slab("pit", [0, 0], [2_000, 2_000], { levelId: "B" }), space("s1", [100, 100], [1_900, 1_900]), slab("small", [0, 0], [2_000, 2_000]),
      slab("vault", [5_000, 0], [10_000, 5_000], { levelId: "B" }), space("s2", [5_100, 100], [6_400, 1_400]), slab("deck", [5_000, 0], [10_000, 5_000]), room("shop", [12_000, 0], [20_000, 5_000]));
    expect(outcome(bothStoredAs(withLimits(lot, coverOf(5)), "vault", [{}, ...box([5_000, 0], [10_000, 5_000]).slice(1)]), false).found).toMatch(/impervious, open space/);
  });

  it("names a damaged study slab when the deck over it may be the ground floor instead of the rooms", () => {
    // The pit makes the 4 m2 deck a roof, so the 40 m2 room gives the footprint. With an inside corner, the pit would have missed the deck.
    const corners = plan([0, 0], [8_000, 500], [8_000, 8_000], [0, 8_000]);
    const lot = smallLot(level("B", -3_000), slab("pit", [0, 0], [8_000, 8_000], { levelId: "B" }), slab("deck", [3_000, 3_000], [5_000, 5_000]), spaceAt("B", [200, 600], [2_500, 2_500]), room("shop", [10_000, 0], [18_000, 5_000]), ...study("pit"));
    const lost = bothStoredAs(withLimits(lot, coverOf(5)), "pit", corners.map((p, i) => (i === 2 ? {} : p)));
    expect(outcome(bothStoredAs(withLimits(lot, coverOf(5)), "pit", corners), false).found).toMatch(/impervious, open space/);
    expect(outcome(lost, false).found).not.toMatch(/impervious|open space/);
    expect(withPackSet(SET, () => evaluateSiteStatistics(lost)).doubtCauses?.map((o) => o.id)).toEqual(["pit"]);
  });

  it("keeps a strip inside a damaged study slab a pad wherever the lost corner was", () => {
    // The strip is more than a metre above the room, so only the slab is in use.
    const lot = smallLot(slab("tower", [0, 0], [10_000, 5_000], { offsetMm: 800 }), slab("strip", [1_000, 1_000], [9_000, 1_150], { offsetMm: 1_100 }), room("rm", [0, 0], [10_000, 5_000]), ...study("tower"));
    expect(outcome(damagedAs(withLimits(lot, coverOf(5)), "tower", "one corner lost"), false).found).toMatch(/impervious, open space/);
  });

  it("counts a small deck that a damaged roof covers instead of a large one that only its older placement covers", () => {
    const space = (spaceId: string, min: Pt, max: Pt): Command => ({ type: "create_space", spaces: [{ spaceId: asElementId(spaceId), number: spaceId, name: spaceId, levelId: asElementId("B"), outline: box(min, max) }] });
    const lot = smallLot(level("B", -3_000), slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), space("s1", [500, 3_500], [1_400, 4_500]), slab("deck", [0, 0], [5_000, 5_000]), slab("vault", [6_000, 0], [8_000, 2_000], { levelId: "B" }), space("s2", [6_100, 100], [7_900, 1_900]), slab("small", [6_000, 0], [8_000, 2_000]),
      room("shop", [10_000, 0], [18_000, 5_000]), slab("top", [0, 0], [5_000, 5_000], { offsetMm: 4_000 }));
    const sound = withLimits(store(lot, "top", () => ({ role: "roof", outline: box([6_000, 0], [8_000, 2_000]) })), coverOf(4));
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(outlineLost(sound, "top"), false).found).not.toMatch(/impervious|open space/);
  });

  it.each(["in a row", "mixed"])("keeps the landings that a long row of canopies needs, drawn %s", (order) => {
    // Each landing in use makes at most two of the sixteen canopies roofs, so eight landings of 4 m2 count, and the 160 m2 floor.
    const at = order === "mixed" ? [8, 4, 12, 2, 6, 10, 14, 1, 3, 5, 7, 9, 11, 13, 15, 0] : Array.from({ length: 16 }, (_, i) => i);
    const lot = smallLot(slab("low", [0, 0], [32_000, 5_000]), room("rm", [0, 0], [32_000, 5_000]), ...at.map((i) => slab(`landing${i}`, [2_000 * i, -2_000], [2_000 * i + 2_000, 0])), ...at.map((i) => slab(`canopy${i}`, [2_000 * i + 1_000, -2_000], [2_000 * i + 3_000, 0], { levelId: "L2" })));
    const lost = withBounds(roomAs(lot, [{ x: 0, y: 0 }, { x: 32_000, y: 0 }, {}, {}]), "lot", box([-5_000, -5_000], [35_000, 10_000]));
    const found = (areaM2: number) => outcome(withLimits(lost, { [P.maxFar]: areaM2 / 600 }), false).found;
    expect(found(191.9)).toContain("FAR");
    expect(found(192.1)).not.toContain("FAR");
  });

  const roomIn = (levelId: string, roomId: string, min: Pt, max: Pt): Command => ({ type: "add_architecture", levelId, walls: [], openings: [], casework: [], rooms: [{ roomId, number: roomId, name: roomId, outline: box(min, max) }] });
  const suite = (roomId: string): Command => ({ type: "make_spaces_from_rooms", roomIds: [asElementId(roomId)] });

  it("doesn't count a damaged room beside the space it lies in", () => {
    // Without the deck, the 25 m2 space gives the footprint. The room inside it, 600 mm down, shows the pit in use and adds nothing.
    const lot = smallLot(level("B", -1_500), slab("pit", [4_000, 0], [7_000, 3_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 6_000]), spaceAt("L1", [5_500, 500], [10_500, 5_500]), room("rm", [6_000, 1_000], [10_000, 5_000]), suite("rm"));
    const outline = box([6_000, 1_000], [10_000, 5_000]), { rm } = lot.elements;
    const low = (ring: unknown): ModelState => withLimits({ ...lot, elements: { ...lot.elements, rm: { ...rm, areaSqM: 16, outline: ring, placement: { kind: "area", levelId: "L1", outline, offsetMm: -600 } } as unknown as NonNullable<typeof rm> } }, coverOf(6));
    expect(outcome(low(outline), false).found).toBe("");
    expect(outcome(low(outline.map((p, i) => (i === 0 ? {} : p))), false).found).not.toMatch(/impervious|open space/);
  });

  it("adds a damaged space to the rooms beside it whatever follows rooms upstairs", () => {
    // Either the 25 m2 deck counts, or the 20 m2 shop and at least 15 m2 of the space do.
    const lot = smallLot(level("B", -800), slab("pit", [4_000, 0], [8_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000], { offsetMm: 500 }), spaceAt("L1", [6_000, 3_000], [12_000, 8_000]), room("shop", [15_000, 0], [19_000, 5_000]), roomIn("L2", "upper", [16_000, 0], [17_000, 1_000]), suite("upper"));
    const lost = withBounds(withLimits(lot, coverOf(5)), "sp", box([6_000, 3_000], [12_000, 8_000]).map((p, i) => (i === 0 ? ({} as Vec2) : p)));
    expect(outcome(lost, false).found).toMatch(/impervious, open space/);
  });

  it("adds areas in the same order as the totals it compares with", () => {
    // The 1,000.05 ft2 house reads 1,000.1 on its own, whether or not the pad beside it counts as a floor.
    const ft = (x: number, y: number): Pt => [x * 304.8, y * 304.8];
    const lot = withBounds(smallLot(slab("house", [0, 0], ft(28.25, 35.4)), slab("pad", ft(29, 0), ft(33, 5)), room("rm", ft(1, 1), ft(20, 20)), zone("bay", SITE_LAYOUT_CLASS.parkingBay, ft(29, 10), ft(39, 30)), { type: "set_element_values", elementIds: [asElementId("bay")], values: { [P.stallCount]: 1, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 } }), "lot", box([0, 0], ft(40, 50)));
    const lost = roomAs(withLimits(lot, { [P.maxFar]: 0.5, [P.maxImperviousPct]: 61, [P.minOpenSpacePct]: 39, [P.parkingRatioPer1000Sf]: 1 }), [{ x: 304.8, y: 304.8 }, {}, {}, {}]);
    expect(outcome(lost, false).found).toMatch(/^FAR, impervious, open space, parking/);
  });

  it.each([["no outline", null], ["an empty corner", [{ x: 0, y: 0 }, null, { x: 1_000, y: 1_000 }]]])("doesn't stop at another slab with %s while it sorts the rest", (_, outline) => {
    const deck = withLimits(smallLot(level("B", -3_000), spaceAt("B", [500, 500], [4_500, 4_500]), slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), slab("other", [9_000, 0], [14_000, 5_000])), coverOf(5));
    expect(outcome(bothStoredAs(halfLost(deck, [500, 500], [4_500, 4_500]), "other", outline), false).found).not.toMatch(/impervious|open space/);
  });

  it.each([["has an opening over it", { hole: box([1_900, 1_900], [3_100, 3_100]) }, {}], ["can't hold anything up", {}, { values: { "material.id": "civil.water_pool" } }]])("leaves a deck out of the building when the damaged roof over it %s", (_, more, stored) => {
    const top = slab("top", [-1_000, -1_000], [6_000, 6_000], { levelId: "L2", offsetMm: 3_500, ...more }), base = slab("base", [0, 0], [5_000, 5_000]);
    const sound = withLimits(store(smallLot(base, room("rm", [100, 100], [4_900, 4_900]), slab("deck", [0, 0], [5_000, 5_000], { levelId: "L2" }), top), "top", () => stored), { [P.maxFar]: 0.08 });
    const noRoom = roomAs(sound, box([100, 100], [4_900, 4_900]).slice(0, 2));
    for (const model of [sound, noRoom, bothLost(noRoom, "top")]) expect(outcome(model, false).found).not.toContain("FAR");
    // The same with a sound room and a damaged slab under the deck.
    const wing = withLimits(store(smallLot(base, room("rm", [3_200, 3_200], [4_800, 4_800]), slab("deck", [-500, -500], [5_500, 5_500], { levelId: "L2" }), slab("wing", [12_000, 0], [14_000, 2_000]), top), "top", () => stored), { [P.maxFar]: 0.075 });
    const noBase = bothStoredAs(wing, "base", box([0, 0], [5_000, 5_000]).with(2, {} as Vec2));
    for (const model of [wing, noBase, bothLost(noBase, "top")]) expect(outcome(model, false).found).not.toContain("FAR");
  });

  it.each([
    ["only ever reached its edge", slab("top", [3_500, 0], [13_000, 5_000], { levelId: "L2" }), 2],
    ["is a thin topping on it", slab("top", [0, 0], [4_000, 4_000], { offsetMm: 25 }), 3],
    ["has an opening over its middle", slab("top", [-1_000, -1_000], [6_000, 6_000], { levelId: "L2", hole: box([1_500, 1_500], [2_500, 2_500]) }), 2],
  ])("keeps a coverage failure when a damaged slab over the deck %s", (_, top, lost) => {
    const sound = withLimits(store(smallLot(level("B", -3_000), slab("pit", [0, 0], [4_000, 4_000], { levelId: "B" }), spaceAt("B", [100, 100], [3_900, 3_900]), slab("deck", [0, 0], [4_000, 4_000]), room("rm", [5_000, 0], [13_000, 5_000]), top), "top", () => ({ role: "roof" })), coverOf(5));
    expect(outcome(sound, false).found).toMatch(/impervious, open space/);
    expect(outcome(store(sound, "top", (el) => { const outline = el.outline.with(lost, {} as Vec2); return { outline, placement: { ...el.placement, outline } }; }), false).found).toMatch(/impervious, open space/);
  });

  it("counts a room in a damaged space by its outline, which can be less than its stored area", () => {
    // The 500 ft2 room is stored as 46.46 m2, which reads 500.1.
    const start: Pt = [6_000, 3_000], end: Pt = [15_291, 8_000];
    const lot = withBounds(smallLot(level("B", -800), slab("pit", [4_000, 0], [7_400, 4_800], { levelId: "B" }), slab("deck", [0, 0], [5_000, 11_000], { offsetMm: 500 }), spaceAt("L1", start, end), room("rm", start, end), suite("rm"), ...study("pit"), ...bay(1, [18_000, 0], [21_048, 6_096])), "lot", box([0, 0], [30_480, 15_240]));
    const { rm } = lot.elements;
    if (rm?.kind !== "room") throw new Error("no room");
    const raised = { ...rm, placement: { kind: "area", levelId: "L1", outline: rm.outline, offsetMm: 300 } } as unknown as typeof rm;
    const sound = withLimits({ ...lot, elements: { ...lot.elements, rm: raised } }, { [P.maxImperviousPct]: 14, [P.minOpenSpacePct]: 86, [P.maxFar]: 0.1, [P.parkingRatioPer1000Sf]: 2 });
    for (const model of [sound, withBounds(sound, "sp", box(start, end).with(0, {} as Vec2))]) expect(outcome(model, false).found).not.toMatch(/FAR|impervious|open space|parking/);
  });

  it("knows that a room with a side across a notch isn't in the space round it", () => {
    const lot = smallLot(level("B", -1_500), slab("pit", [4_000, 0], [7_000, 3_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 6_000]), spaceAt("L1", [5_500, 500], [10_500, 5_500]), room("rm", [6_000, 1_000], [10_000, 5_000]), suite("rm"));
    const notched = ([[5_500, 500], [10_500, 500], [10_500, 5_500], [9_000, 5_500], [9_000, 3_500], [8_000, 3_500], [8_000, 5_500], [5_500, 5_500]] as const).map(([x, y]): Vec2 => ({ x, y }));
    const placed = (ring: Vec2[], outline: readonly Vec2[]): ModelState => {
      const model = withLimits(withBounds(lot, "sp", ring), { [P.maxImperviousPct]: 6, [P.minOpenSpacePct]: 94 }), { rm } = model.elements;
      return { ...model, elements: { ...model.elements, rm: { ...rm, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: -600 } } as unknown as NonNullable<typeof rm> } };
    };
    const whole = box([6_000, 1_000], [10_000, 5_000]);
    for (const outline of [whole, whole.with(0, {} as Vec2)]) expect(outcome(placed(notched, outline), false).found).toMatch(/impervious, open space/);
    // The other way round: the sides of the notch that are left run through a whole room.
    expect(mayLieWithin(whole, notched.with(0, {} as Vec2))).toBe(false);
    expect(mayLieWithin(box([6_000, 1_000], [10_000, 3_000]), notched.with(0, {} as Vec2))).toBe(true);
    // Without the notch it can lie in the space, and then adds nothing.
    expect(outcome(placed(box([5_500, 500], [10_500, 5_500]), whole.with(0, {} as Vec2)), false).found).not.toMatch(/impervious|open space/);
  });

  it("measures a sloped topping over the middle of the deck", () => {
    const sloped = (model: ModelState, mm: number, rise: number, directionDeg: number) => store(model, "site-slab-top", (el) => ({ thickness: mm, placement: { ...el.placement, offsetMm: mm, slope: { rise, directionDeg } } }));
    const cellar = [level("B", -3_000), slab("pit", [0, 0], [4_000, 4_000], { levelId: "B" }), spaceAt("B", [100, 100], [3_900, 3_900]), slab("deck", [0, 0], [4_000, 4_000]), slab("site-slab-top", [0, 0], [5_000, 5_000])], lost = box([0, 0], [5_000, 5_000]).with(2, {} as Vec2);
    // At its low edge it is 25 mm up, over the middle of the deck at least 75 mm. So it surely covers the deck.
    const sure = sloped(withLimits(smallLot(...cellar, zone("ease", SITE_LAYOUT_CLASS.easement, [200, 200], [1_500, 1_500])), { [P.maxFar]: 0.05, [P.maxImperviousPct]: 3, [P.minOpenSpacePct]: 97 }), 25, 0.025, 0);
    expect(outcome(withBounds(bothStoredAs(sure, "site-slab-top", lost), "sp", []), false).found).toMatch(/FAR.*impervious.*open space.*easement/);
    // This one is less than 50 mm up there wherever its lost corner was.
    const never = sloped(withLimits(smallLot(...cellar, room("rm", [5_000, 0], [13_000, 5_000])), coverOf(5)), 20, 0.007, 45);
    for (const model of [never, bothStoredAs(never, "site-slab-top", lost)]) expect(outcome(model, false).found).toMatch(/impervious, open space/);
  });

  it("takes two slabs that a damaged space shows in use together", () => {
    const lot = smallLot(slab("tower", [0, 0], [10_000, 10_000]), room("shop", [100, 100], [9_000, 9_000]), slab("base", [10_000, 0], [15_000, 4_000], { offsetMm: -800 }), slab("plinth", [10_000, 0], [15_000, 4_000], { offsetMm: 800 }), spaceAt("L1", [10_100, 100], [14_900, 3_900]), ...study("tower"), ...bay(1, [17_000, 0], [20_000, 5_000]));
    const sound = withLimits(lot, { [P.maxFar]: 0.07, [P.parkingRatioPer1000Sf]: 3 });
    for (const model of [sound, withBounds(sound, "sp", [])]) expect(outcome(model, false).found).toMatch(/FAR.*parking/);
  });

  it("doesn't stop when the only readable slab is damaged and a wall has no end", () => {
    const lot = smallLot(slab("base", [0, 0], [6_000, 5_000], { offsetMm: -800 }), slab("pit", [0, 0], [6_000, 5_000], { offsetMm: -2_500 }), ...box([0, 0], [6_000, 5_000]).map((p, i, ring) => wall(`w-${i}`, p, ring[(i + 1) % 4] ?? p, 3_500)), wall("w", { x: 3_000, y: 0 }, { x: 3_000, y: 5_000 }, 3_000));
    const lost = bothStoredAs(bothStoredAs(lot, "base", box([0, 0], [6_000, 5_000]).with(1, null as never)), "pit", box([0, 0], [6_000, 5_000]).slice(0, 2));
    const broken = { ...lost, elements: { ...lost.elements, w: { ...lost.elements["w"], end: null } } } as unknown as ModelState;
    expect(outcome(broken, false).found).toMatch(/unread/);
  });

  it.each([["on one level", "L1", 4_000], ["with the third wall on a level half a metre up", "M", 350]])("counts a slab inside the crossing of two thick walls as enclosed, %s", (_, third, end) => {
    const thick = (id: string, from: Pt, to: Pt): Command => ({ type: "create_element", elementId: id, levelId: "L1", kind: "wall", placement: { kind: "line", start: { x: from[0], y: from[1] }, end: { x: to[0], y: to[1] } }, size: { heightMm: 3_500, thicknessMm: 400 } }) as Command;
    const post = { ...wall("w2", { x: -3_000, y: -4_000 }, { x: -3_000, y: -2_000 }, 3_000), levelId: third } as Command;
    const lot = smallLot(level("M", 500), thick("w0", [0, -4_000], [0, end]), thick("w1", [-4_000, 0], [end, 0]), post, slab("block", [0, 0], [350, 350]), slab("deck", [0, 0], [6_000, 5_000], { levelId: "L2" }), slab("wing", [15_000, 0], [17_000, 2_000]), ...bay(1, [18_000, 0], [21_048, 6_096]));
    const sound = withLimits(lot, { [P.maxFar]: 0.05, [P.parkingRatioPer1000Sf]: 3 });
    for (const model of [sound, bothStoredAs(sound, "block", box([0, 0], [350, 350]).with(2, {} as Vec2))]) expect(outcome(model, false).found).not.toMatch(/FAR|parking/);
  });

  it("counts nothing for a damaged space that can be too small to count", () => {
    const space = (spaceId: string, levelId: string, min: Pt, max: Pt): Command => ({ type: "create_space", spaces: [{ spaceId: asElementId(spaceId), number: spaceId, name: spaceId, levelId: asElementId(levelId), outline: box(min, max) }] });
    const lot = smallLot(level("B", -3_000), slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), space("low", "B", [3_500, 3_500], [4_500, 4_500]), space("shop", "L1", [6_000, 0], [11_620, 4_000]), space("sp", "L1", [13_000, 0], [13_300, 300]));
    const sound = withLimits(lot, coverOf(5)), noPit = bothStoredAs(sound, "pit", box([0, 0], [5_000, 5_000]).with(2, {} as Vec2));
    for (const model of [sound, noPit, withBounds(noPit, "sp", box([13_000, 0], [13_300, 300]).with(2, {} as Vec2))]) expect(outcome(model, false).found).not.toMatch(/impervious|open space/);
  });

  it("adds no ground cover for a room whose own space was moved to the basement", () => {
    const lot = withLimits(smallLot(level("B", -3_000), slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), spaceAt("B", [0, 0], [16_000, 7_500]), room("rm", [5_500, 1_000], [15_000, 6_000]), suite("rm")), coverOf(5));
    const sound = { ...lot, elements: Object.fromEntries(Object.entries(lot.elements).map(([id, el]) => [id, el?.kind === "space" && el.bounds.kind === "rooms" ? { ...el, levelId: "B" } : el])) } as unknown as ModelState;
    for (const model of [sound, withBounds(sound, "sp", box([0, 0], [16_000, 7_500]).with(0, {} as Vec2))]) expect(outcome(model, false).found).not.toMatch(/impervious|open space/);
  });

  it("keeps a parking failure when any building at all needs a stall", () => {
    const lot = withLimits(smallLot(slab("low", [0, 0], [5_000, 5_000]), slab("high", [0, 0], [5_000, 5_000], { offsetMm: 4_000 })), { [P.parkingRatioPer1000Sf]: 3 });
    for (const model of [lot, bothStoredAs(lot, "low", [])]) expect(outcome(model, false).found).toMatch(/parking/);
  });

  it("counts a damaged room with a stored area the same in survey coordinates", () => {
    const at = (x0: number): ModelState => {
      const p = (x: number, y: number): Pt => [x0 + x * 1_000, x0 + y * 1_000];
      const lot = withBounds(smallLot(level("B", -800), slab("pit", p(39, 0), p(43, 5), { levelId: "B" }), slab("deck", p(20, 0), p(40, 10), { offsetMm: 500 }), spaceAt("L1", p(-1, -1), p(11, 11)), room("rm", p(42, 3), p(52, 9.5)), suite("rm")), "lot", box(p(-5, -5), p(55, 15)));
      return roomAs(withLimits(lot, { [P.maxImperviousPct]: 15, [P.minOpenSpacePct]: 85 }), box(p(42, 3), p(52, 9.5)).with(0, {} as Vec2));
    };
    for (const x0 of [0, 1e8]) expect(outcome(at(x0), false).found).toMatch(/impervious, open space/);
  });

  it("leaves a lot open that is exactly at its limit without the deck", () => {
    const lot = withBounds(smallLot(level("B", -3_000), slab("pit", [0, 0], [10_000, 11_100], { levelId: "B" }), slab("deck", [0, 0], [10_000, 11_100]), spaceAt("B", [100, 100], [9_900, 11_000]), slab("wing", [11_000, 0], [17_000, 6_000]), zone("lane", SITE_LAYOUT_CLASS.pavementArea, [0, 14_000], [12_858, 17_422])), "lot", box([0, 0], [20_000, 20_000]));
    const sound = withLimits(lot, coverOf(20));
    for (const model of [sound, withBounds(sound, "sp", [])]) expect(outcome(model, false).found).not.toMatch(/impervious|open space/);
  });

  it("keeps a failure whatever happened to a curb nearby", () => {
    const basement = [level("B", -3_000), spaceAt("B", [500, 500], [4_500, 4_500])], curb = slab("site-slab-curb", [-2_000, -2_000], [0, -1_800]);
    const deck = withLimits(smallLot(...basement, slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), room("rm", [10_000, 0], [18_000, 5_000]), curb), coverOf(5));
    expect(outcome(damagedAs(halfLost(deck, [500, 500], [4_500, 4_500]), "site-slab-curb", "one corner lost"), false).found).toMatch(/impervious, open space/);
    const porch = withLimits(smallLot(slab("tower", [0, 0], [10_000, 10_000]), slab("porch", [10_000, 0], [14_000, 4_000]), room("rm", [500, 500], [9_500, 9_500]), room("shop", [15_000, 0], [23_000, 5_000]), curb, ...study("tower")), { [P.maxFar]: 0.03 });
    expect(outcome(damagedAs(roomAs(porch, ONE_CORNER), "site-slab-curb", "one corner lost"), false).found).toContain("FAR");
  });

  it("lets a floor and a pad change places", () => {
    // In use, the 4 m2 slab is the only floor and the 16 m2 one is a pad. The damaged room may have been on the larger one instead.
    const lot = withBounds(smallLot(slab("tower", [0, 0], [10_000, 10_000]), slab("annex", [-10_000, 0], [-2_000, 8_000]), slab("small", [-2_000, 0], [0, 2_000]), slab("large", [10_000, 0], [14_000, 4_000]), room("rm", [-1_900, 100], [9_500, 1_900]), room("shop", [-9_500, 100], [-2_500, 7_500]), ...study("tower", "annex")), "lot", box([-10_000, -5_000], [25_000, 10_000]));
    const sound = withLimits(lot, { [P.maxFar]: 0.02, [P.parkingRatioPer1000Sf]: 1 });
    expect(outcome(sound, false).found).not.toContain("FAR");
    expect(outcome(roomAs(sound, ONE_CORNER.map((p, i) => (i === 0 ? { x: -1_900, y: 100 } : p))), false).found).not.toContain("FAR");
  });

  it("can leave any floor on the ground when the rooms would give more", () => {
    // Every ground slab may be a roof. The smallest is a pad, which doesn't keep the rooms from counting. A floor of 20 m2 does.
    const lot = smallLot(level("B", -3_000), level("D", 500), spaceAt("B", [100, 100], [7_800, 3_900]), slab("pit", [0, 0], [8_000, 4_000], { levelId: "B" }), slab("pit2", [9_000, 0], [14_000, 4_000], { levelId: "B" }), slab("small", [0, 0], [2_000, 2_000]), slab("large", [2_000, 0], [8_000, 4_000]), slab("other", [9_000, 0], [14_000, 4_000]),
      slab("dock", [-5_000, 0], [0, 4_000], { levelId: "D" }), room("shop", [-4_800, 4_500], [5_500, 9_500]), room("rm", [-4_800, 100], [-100, 3_900]));
    const sound = withLimits(lot, coverOf(6));
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(halfLost(sound, [100, 100], [7_800, 3_900]), false).found).not.toMatch(/impervious|open space/);
  });

  it("keeps a failure whatever happened to a roof nearby", () => {
    const basement = [level("B", -3_000), spaceAt("B", [500, 500], [4_500, 4_500])];
    const lot = smallLot(...basement, slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), room("rm", [10_000, 0], [18_000, 5_000]), slab("roof", [10_000, 0], [18_000, 5_000], { offsetMm: 4_000 }));
    const lost = halfLost(withLimits(store(lot, "roof", () => ({ role: "roof" })), coverOf(5)), [500, 500], [4_500, 4_500]);
    expect(outcome(damagedAs(lost, "roof", "one corner lost"), false).found).toMatch(/impervious, open space/);
  });

  it("doesn't count on a damaged roof whose own corner is over the middle of a deck", () => {
    const lot = smallLot(slab("low", [2_000, 2_000], [6_000, 6_000]), room("rm", [2_100, 2_100], [5_900, 5_900]), slab("deck", [2_000, 2_000], [6_000, 6_000], { levelId: "L2" }), slab("top", [0, 0], [4_100, 4_100], { levelId: "L2", offsetMm: 3_000 }));
    const sound = withLimits(store(lot, "top", () => ({ role: "roof", outline: box([0, 0], [4_000, 4_000]) })), { [P.maxFar]: 0.05 });
    expect(outcome(sound, false).found).not.toContain("FAR");
    expect(outcome(outlineLost(sound, "top"), false).found).not.toContain("FAR");
  });

  it.each([8, 9, 12])("takes only one of each landing and its canopy away when there are %s", (count) => {
    const pairs = Array.from({ length: count }, (_, i) => [0, 1].map((up) => slab(`${up ? "canopy" : "landing"}${i}`, [1_600 * i, -2_000], [1_600 * (i + 1), 0], up ? { levelId: "L2" } : {}))).flat();
    const lost = roomAs(smallLot(slab("low", [0, 0], [20_000, 5_000]), room("rm", [0, 0], [20_000, 5_000]), ...pairs), [{ x: 0, y: 0 }, { x: 20_000, y: 0 }, {}, {}]);
    const found = (areaM2: number) => outcome(withLimits(lost, { [P.maxFar]: areaM2 / 450 }), false).found, least = 100 + count * 3.2;
    expect(found(least - 0.1)).toContain("FAR");
    expect(found(least + 0.1)).not.toContain("FAR");
  });

  it("goes on when a slab that isn't counted has a level that isn't text", () => {
    const lot = smallLot(level("B", -4_000), level("M", -2_000), spaceAt("M", [100, 100], [9_500, 4_500]), slab("low", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("middle", [0, 0], [10_000, 5_000], { levelId: "B", offsetMm: 2_000 }), slab("top", [5_000, 0], [10_000, 5_000]));
    const lost = halfLost(lot, [100, 100], [9_500, 4_500]), { middle } = lost.elements;
    const garbled = { ...lost, elements: { ...lost.elements, middle: { ...middle, partition: { ...middle?.partition, level: 5 } } as unknown as NonNullable<typeof middle> } };
    expect(statistics(garbled).totalGfaSqFt).toBe(statistics(lost).totalGfaSqFt);
  });

  it("doesn't take both a landing and the canopy over it away", () => {
    // The landing is a pad only when it isn't in use. The canopy is a roof only when it is. So 24 m2 of floor is left at least.
    const lot = smallLot(slab("low", [0, 0], [4_000, 5_000]), slab("landing", [4_000, 0], [6_000, 2_000]), slab("canopy", [4_000, 0], [6_000, 2_000], { levelId: "L2" }), room("rm", [0, 0], [6_000, 5_000]));
    const lost = roomAs(lot, [{ x: 0, y: 0 }, { x: 6_000, y: 0 }, {}, {}]);
    expect(buildingSlabs(lost).inDoubt?.map((d) => [d.slab.id, d.maybe])).toEqual([["landing", "pad"], ["canopy", "roof"]]);
    const found = (maxFar: number) => outcome(withLimits(lost, { [P.maxFar]: maxFar, [P.parkingRatioPer1000Sf]: 4 }), false).found;
    expect(found(23.9 / 450)).toContain("FAR, parking");
    expect(found(24.1 / 450)).not.toContain("FAR");
  });

  it("counts what is left of a slab once where the lost corner could have covered it too", () => {
    // What is left covers 65,000 mm2 of the raised slab. With the corner back it is 80,625 mm2, and a roof needs 100,000 mm2.
    const outline = plan([0, 0], [10_000, 0], [10_000, 2_000], [6_000, 2_000], [6_000, 1_000], [1_000, 1_000], [1_000, 4_000], [4_000, 4_000], [4_000, 6_000], [0, 6_000]);
    const lot = smallLot(slab("low", [0, 0], [10_000, 6_000]), slab("raised", [1_600, 2_000], [2_250, 4_100], { offsetMm: 3_000 }), zone("ease", SITE_LAYOUT_CLASS.easement, [1_700, 2_200], [2_100, 3_500]));
    const lost = bothStoredAs(withLimits(lot, {}), "low", outline.map((p, i) => (i === 2 ? {} : p)));
    expect(outcome(lost, false).found).toContain("easement");
  });

  it("takes each of six pads away once when either of two damaged slabs may have served them", () => {
    const halves = [slab("low", [0, 0], [2_000, 4_000]), slab("other", [2_000, 0], [4_000, 4_000])];
    const lot = damagedAs(damagedAs(smallLot(...halves, room("rm", [500, 500], [3_500, 3_500]), ...AROUND), "low", "an empty list"), "other", "an empty list");
    const found = (maxFar: number) => outcome(withLimits(lot, { [P.maxFar]: maxFar }), false).found;
    expect(found(15.9 / 450)).toContain("FAR");
    expect(found(16.1 / 450)).not.toContain("FAR");
  });

  const plan = (...points: readonly Pt[]): Vec2[] => points.map(([x, y]) => ({ x, y }));
  const roomAs = (model: ModelState, outline: unknown): ModelState => {
    const { rm } = model.elements;
    return { ...model, elements: { ...model.elements, rm: { ...rm, outline } as unknown as NonNullable<typeof rm> } };
  };
  it("counts the slab that a landing needs when the room beside it is damaged too", () => {
    // The 4 m2 landing in the recess is a floor, or it has a slab of at least 16 m2 beside it. The wing is 44 m2.
    const ell = plan([0, 0], [8_000, 0], [8_000, 4_000], [4_000, 4_000], [4_000, 8_000], [0, 8_000]);
    const lot = smallLot(slab("low", [0, 0], [8_000, 8_000]), room("rm", [0, 0], [8_000, 8_000]), slab("landing", [4_100, 4_100], [6_100, 6_100]), slab("wing", [12_000, 0], [23_000, 4_000]));
    const lost = roomAs(bothStoredAs(lot, "low", []), ell.map((p, i) => (i === 3 ? {} : p)));
    expect(buildingSlabs(lost).inDoubt?.map((d) => [d.slab.id, d.maybe, d.because.length > 1])).toEqual([["landing", "pad", true]]);
    const found = (maxFar: number) => outcome(withLimits(lost, { [P.maxFar]: maxFar }), false).found;
    expect(found(47.9 / 450)).toContain("FAR");
    expect(found(48.1 / 450)).not.toContain("FAR");
  });

  it("allows for an angled recess in what is left of a damaged slab", () => {
    const outline = plan([0, 0], [10_000, 0], [10_000, 8_500], [8_000, 9_000], [8_000, 6_000], [6_000, 6_000], [5_000, 2_000], [4_000, 6_000], [0, 6_000]);
    const sound = bothStoredAs(smallLot(slab("low", [0, 0], [10_000, 9_000], { offsetMm: -1_000 }), slab("deck", [2_500, -1_000], [11_000, 9_000], { offsetMm: 1_000 }), room("rm", [500, 500], [2_000, 5_000])), "low", outline);
    const lot = withLimits(roomAs(sound, plan([500, 500], [2_000, 500], [2_000, 5_000])), { [P.maxFar]: 0.14, [P.maxImperviousPct]: 17.25, [P.minOpenSpacePct]: 82.75 });
    expect(outcome(lot, false).found).toBe("");
    const lost = roomAs(bothStoredAs(lot, "low", outline.map((p, i) => (i === 6 ? {} : p))), [{ x: 500, y: 500 }, { x: 2_000, y: 500 }, {}]);
    expect(outcome(lost, false).found).not.toMatch(/FAR|impervious|open space/);
  });

  it("finds no rounding between the building and thirteen pads that are whole square feet", () => {
    const ft = 304.8, pads = Array.from({ length: 13 }, (_, i) => slab(`pad${i}`, [5 * i * ft, -5 * ft], [(5 * i + 5) * ft, 0]));
    const lot = withLimits(withBounds(smallLot(slab("low", [0, 0], [65 * ft, 20 * ft]), room("rm", [500, 500], [60 * ft, 18 * ft]), ...pads), "lot", box([-10 * ft, -10 * ft], [89.996 * ft, 40 * ft])), { [P.maxImperviousPct]: 32.5, [P.minOpenSpacePct]: 67.5 });
    const lost = roomAs(lot, [{ x: 500, y: 500 }, {}, {}, {}]);
    expect(buildingSlabs(lost).inDoubt).toHaveLength(13);
    expect(outcome(lost, false).found).toMatch(/impervious, open space/);
  });

  it("keeps the failure of a shed beside six pads that may not be floors", () => {
    const lot = damagedAs(smallLot(slab("low", [0, 0], [4_000, 4_000]), room("rm", [500, 500], [3_500, 3_500]), ...AROUND, slab("shed", [4_200, 4_200], [14_200, 9_200])), "low", "one corner lost");
    expect(outcome(withLimits(lot, { [P.maxFar]: 0.1 }), false).found).toContain("FAR");
  });

  it("rounds the sound floors on their own", () => {
    const wing = [slab("clear", [0, 0], [10_000, 9_291]), room("office", [100, 100], [9_900, 9_100]), ...bay(3, [18_000, 0], [24_000, 9_000])];
    const lot = withBounds(smallLot(...wing, slab("low", [12_000, 0], [17_010, 5_000]), slab("deck", [12_000, 0], [17_010, 5_000], { offsetMm: 4_000 })), "lot", box([-5_000, -5_200], [25_480, 10_040]));
    // The wing is 1,000.1 sq ft, which takes a fourth stall.
    expect(outcome(withLimits(damagedAs(lot, "low", "an empty list"), { [P.maxFar]: 0.2, [P.parkingRatioPer1000Sf]: 3 }), false).found).toMatch(/FAR.*parking/);
  });

  it("rounds the building and its pads apart when a roof may be counted in each", () => {
    const level = { type: "create_level", levelId: "B", name: "B", elevationMm: -3_000 } as Command;
    const use = { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "B", outline: box([8_200, 100], [14_000, 4_900]) }] } as Command;
    const lot = withLimits(withBounds(smallLot(level, slab("anchor", [0, 0], [8_009, 5_000]), room("rm", [100, 100], [7_900, 4_900]), slab("pad", [-2_004, 0], [0, 2_000]), slab("pit", [8_009, 0], [14_022, 5_000], { levelId: "B" }), use,
      slab("small", [8_009, 0], [10_012, 2_000]), slab("large", [10_012, 0], [14_022, 5_000])), "lot", box([-3_000, -3_000], [17_000, 8_012])), { [P.maxImperviousPct]: 20, [P.minOpenSpacePct]: 80 });
    expect(outcome(lot, false).found).toBe("");
    const lost = withBounds(lot, "sp", box([8_200, 100], [14_000, 4_900]).slice(0, 2));
    expect(outcome(lost, false).found).not.toMatch(/impervious|open space/);
    expect(basis(lost)).toMatchObject({ imperviousInDoubt: true });
  });

  it("counts what is left of a ground slab that lost a corner", () => {
    // Half of the 50 m2 slab is left, and it is over 32.5 m2 if it reaches the deck over its lost corner, which is 48 m2.
    const lot = damagedAs(smallLot(FLOOR, slab("deck", [-5_000, 3_000], [3_000, 9_000], { offsetMm: 4_000 })), "floor", "one corner lost");
    expect(buildingSlabs(lot).inDoubt?.map((d) => [d.slab.id, d.maybe])).toEqual([["deck", "roof"]]);
    const found = (more: object) => outcome(withLimits(lot, more), false).found;
    for (const m2 of [24.9, 25.1, 32.4]) expect(found({ [P.maxFar]: m2 / 450, [P.maxImperviousPct]: m2 / 4.5, [P.minOpenSpacePct]: 100 - m2 / 4.5 })).toMatch(/FAR, impervious, open space/);
    expect(found({ [P.maxFar]: 32.6 / 450, [P.maxImperviousPct]: 32.6 / 4.5, [P.minOpenSpacePct]: 100 - 32.6 / 4.5 })).not.toMatch(/FAR|impervious|open space/);
  });

  it.each<[string, Command]>([
    ["a roof", slab("pit", [6_000, 0], [14_000, 5_000], { offsetMm: -3_000 })],
    ["a pad", slab("yard", [-5_000, -5_000], [25_000, -500])],
  ])("counts nothing of a damaged slab that may be %s itself", (_, more) => {
    const deck = slab("deck", [-5_000, 3_000], [3_000, 9_000], { offsetMm: 4_000 });
    const least = (...commands: Command[]) => buildingSlabs(damagedAs(smallLot(slab("low", [0, 0], [5_000, 5_000]), deck, ...commands), "low", "one corner lost"));
    expect(least().leastMm2?.size).toBe(1);
    expect(least(more).inDoubt?.some((d) => d.slab.id === "deck")).toBe(true);
    expect(least(more).leastMm2?.size).toBe(0);
  });

  it.each<[string, readonly Pt[], number, number]>([
    ["an L", [[0, 0], [10_000, 0], [10_000, 4_000], [4_000, 4_000], [4_000, 9_000], [0, 9_000]], 3, 60],
    ["a notch that leaves square corners", [[0, 0], [4_000, 0], [4_000, 8_000], [1_000, 1_000], [0, 8_000]], 3, 18],
  ])("counts no more than the slab was when it lost the inside corner of %s", (_, points, at, areaM2) => {
    const lot = smallLot(slab("low", [0, 0], [10_000, 9_000], { offsetMm: -1_000 }), slab("deck", [-500, 7_500], [500, 9_900], { offsetMm: 4_000 }), slab("far", [9_000, 7_000], [15_000, 9_900], { offsetMm: 4_000 }));
    const lost = bothStoredAs(lot, "low", plan(...points).map((p, i) => (i === at ? {} : p)));
    expect(buildingSlabs(lost).inDoubt?.length).toBeGreaterThan(0);
    for (const least of buildingSlabs(lost).leastMm2?.values() ?? []) expect(least).toBeLessThanOrEqual(areaM2 * 1e6);
  });

  it.each([0, 500_000_000])("leaves the floor area open when neither the slab below nor its space has a corner left, %i mm east", (x) => {
    const lot = withLimits(withBounds(smallLot(slab("low", [x, 0], [x + 4_000, 4_000]), slab("deck", [x, 0], [x + 10_000, 5_000], { levelId: "L2" }), spaceOn([x + 100, 100], [x + 3_900, 3_900]), slab("wing", [x + 15_000, 0], [x + 17_000, 2_000]),
      ...bay(1, [x + 11_000, 1_000], [x + 14_000, 6_000])), "lot", box([x - 5_000, -5_000], [x + 25_000, 10_000])), { [P.maxFar]: 0.05, [P.parkingRatioPer1000Sf]: 3 });
    const sloped = store(lot, "low", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 0, rise: 0.05 } } }));
    expect(outcome(sloped).found).toBe("");
    expect(outcome(withBounds(bothStoredAs(sloped, "low", []), "sp", []), false).found).not.toMatch(/FAR|parking/);
  });
});

it("finishes when a parapet with no start stands in line with walls beside a damaged slab", () => {
  const north = (elementId: string, from: number, heightMm: number) => wall(elementId, { x: from, y: 0 }, { x: from + 1_000, y: 0 }, heightMm);
  const sound = smallLot(slab("low", [0, 0], [4_000, 4_000]), slab("deck", [0, 3_000], [10_000, 8_000], { levelId: "L2" }), north("w0", 0, 3_000), north("w1", 1_000, 3_000), north("w2", 2_000, 3_000), north("w3", 3_000, 1_000));
  const lost = bothStoredAs(sound, "low", [{ x: 0, y: 0 }, { x: 4_000, y: 0 }, {}, {}]);
  const { w3 } = lost.elements;
  const broken: ModelState = { ...lost, elements: { ...lost.elements, w3: { ...w3, start: null } as unknown as NonNullable<typeof w3> } };
  expect(areas(broken)).toMatchObject({ floor: 50 });
  expect(outcome(broken, false).found).toContain("totals");
});

it("fails an undamaged lot that is over its cover limit by a hair", () => {
  const P = SITE_LAYOUT_PARAM;
  const lot = withBounds(build(
    { type: "set_element_values", elementIds: [asElementId("lot")], values: { [P.maxFar]: 1, [P.maxImperviousPct]: 50, [P.minOpenSpacePct]: 50, [P.parkingRatioPer1000Sf]: 0, [P.requiredLoadingSpaces]: 0 } },
    zone("paved", SITE_LAYOUT_CLASS.pavementArea, [0, 0], [9_983, 10_009]),
  ), "lot", box([0, 0], [10_139, 19_710]));
  expect(outcome(lot, false).found).toMatch(/impervious, open space/);
});

/** A deck over a basement whose space lost two corners, so that the deck may be a roof. An easement crosses it. */
const overBasement = (): ModelState => withBounds(build(
  { type: "create_level", levelId: "B", name: "Basement", elevationMm: -3_000 },
  { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "B", outline: box([500, 500], [4_500, 4_500]) }] },
  slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), zone("ease", SITE_LAYOUT_CLASS.easement, [2_000, 1_000], [4_000, 3_000]),
), "sp", box([500, 500], [4_500, 4_500]).slice(0, 2));

it.each([["too high for", 3_000, 0], ["too far from", 0, 200_000]] as const)("doesn't look for rooms between walls that are %s a damaged slab", (_, upMm, awayMm) => {
  const walls = Array.from({ length: 20 }, (__, i) => {
    const x = awayMm + 5_000 * (i % 5), y = 5_000 * Math.floor(i / 5);
    return box([x, y], [x + 4_000, y + 4_000]).map((p, j, ring) => wall(`w${i}-${j}`, p, ring[(j + 1) % 4] ?? p, 3_000, upMm + 20 * i));
  }).flat();
  const model = bothLost(build(slab("house", [0, 0], [4_000, 4_000]), slab("annex", [5_000, 0], [9_000, 4_000]), room("rm", [0, 0], [4_000, 4_000]), room("other", [5_000, 0], [9_000, 4_000]), ...walls), "house");
  const first = model.elements["w10-0"];
  if (first?.kind !== "wall") throw new Error("no wall");
  let reads = 0;
  const counted = Object.defineProperty({ ...first }, "start", { enumerable: true, get: () => { reads++; return first.start; } });
  expect(withPackSet(SET, () => buildingSlabs({ ...model, elements: Object.assign({ ...model.elements }, { "w10-0": counted }) })).floors.map(({ id }) => id)).toEqual(["house", "annex"]);
  // Looking for rooms reads each wall hundreds of times.
  expect(reads).toBeLessThan(20);
});

it("finishes with a damaged space among 33,000 others", () => {
  const lost = overBasement(), { sp } = lost.elements;
  const others = Object.fromEntries(Array.from({ length: 33_000 }, (_, i) => {
    const x = 10_000 + (i % 200) * 2_000, y = Math.floor(i / 200) * 2_000;
    return [`s${i}`, { ...sp, id: asElementId(`s${i}`), bounds: { kind: "outline", outline: box([x, y], [x + 1_900, y + 1_900]) } }];
  }));
  const many = { ...lost, elements: { ...lost.elements, ...others } } as unknown as ModelState;
  expect(statistics(many).easements[0]?.conflictIdsInDoubt).toEqual(["deck"]);
});

/** The conflict status that an open easement schedule shows. */
const openEasements = (model: ModelState) => openSchedule(model, SITE_EASEMENT_SCHEDULE, { viewId: "v", registry: fieldProviderRegistry(), revision: model.revision });
const easementStatus = (session: ReturnType<typeof openEasements>) => {
  const column = SITE_EASEMENT_SCHEDULE.columns.find((c) => "path" in c && c.path === "civil.easement_status");
  return column ? session.rows().values.get(column.id)?.values : undefined;
};
it("updates an open easement schedule when a roof is added over a slab in doubt", () => withPackSet(SET, () => {
  const before = overBasement();
  const roof = { type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "L2", placement: { kind: "area", outline: box([0, 0], [5_000, 5_000]) }, size: { thicknessMm: 250 }, values: { "architecture.roof_form": "flat" } } as Command;
  const after = withUpgradePolicy(() => true, () => run(before, roof));
  const live = openEasements(before);
  expect(easementStatus(live)).toEqual(["CHECK SCOPE"]);
  live.apply({ model: after, revision: after.revision, changedIds: ["roof"], removedIds: [] });
  expect(easementStatus(live)).toEqual(["CONFLICT (1)"]);
}));

it("updates an open easement schedule when a material over a slab in doubt can no longer carry anything, and back", () => withPackSet(SET, () => withUpgradePolicy(() => true, () => {
  const pool = (supportsPlacement: boolean) => ({ type: "save_catalog_entry", entry: { type: "material", id: "project.pool", name: "Pool", color: "#3b84ce", supportsPlacement } }) as Command;
  const carries = [slab("site-slab-pool", [0, 0], [5_000, 5_000], { levelId: "L2" }), pool(true), { type: "set_element_values", elementIds: ["site-slab-pool"], values: { "material.id": "project.pool" } } as Command].reduce(run, overBasement());
  const open = run(carries, pool(false));
  for (const [from, to, shows] of [[carries, open, "CHECK SCOPE"], [open, carries, "CONFLICT (1)"]] as const) {
    const live = openEasements(from), changedIds = Object.keys(to.elements).filter((id) => from.elements[id] !== to.elements[id]);
    expect(changedIds.map((id) => to.elements[id]?.kind)).toEqual(["service_catalog"]);
    live.apply({ model: to, revision: to.revision, changedIds, removedIds: [] });
    expect(easementStatus(live)).toEqual([shows]);
  }
})));
it("says that it reads everything that can be over a slab", () => {
  expect([...SITE_LINT_READS]).toEqual(expect.arrayContaining([...withPackSet(SET, () => surfaceFaceKinds()), "component", "element_type", "part_type", "service_catalog", "space_separator"]));
});

/** The slab "low" slopes up to the north-east. */
const sloping = (model: ModelState, rise: number): ModelState => store(model, "low", (el) => ({ placement: { ...el.placement, slope: { directionDeg: 45, rise: Math.SQRT2 * rise } } }));
const withoutNorthEast = (model: ModelState): ModelState => store(model, "low", (el) => {
  const outline = el.outline.map((p, i) => (i === 2 ? {} : p));
  return { outline, placement: { ...el.placement, outline } };
});
const ringOfWalls = (min: Pt, max: Pt): Command[] => box(min, max).map((p, i, ring) => wall(`wall${i}`, p, ring[(i + 1) % 4] ?? p, 3_200));

it("keeps real failures when a parapet stops the walls round a damaged slab from closing", () => {
  const plan = smallLot(...ringOfWalls([-1_000, -1_000], [7_000, 7_000]), wall("parapet", { x: -1_000, y: -1_000 }, { x: 0, y: 0 }, 1_100), slab("low", [0, 0], [2_000, 2_000], { offsetMm: 956 }), slab("deck", [1_500, 1_500], [11_500, 6_500], { levelId: "L2" }), slab("wing", [20_000, 0], [22_000, 2_000]));
  const sound = sloping(plan, 0.02);
  expect(outcome(sound, false).found).toMatch(/^FAR/);
  expect(outcome(withoutNorthEast(sound), false).found).toMatch(/^FAR/);
  // Without the parapet they close, and the slab may be a floor in use.
  const { parapet: _, ...others } = sound.elements;
  expect(outcome(withoutNorthEast({ ...sound, elements: others }), false).found).not.toMatch(/FAR/);
});

it("still sees the walls round a damaged slab when a wall on another level has no end", () => {
  const upstairs = [0, 1, 2].map((i) => ({ ...wall(`up${i}`, { x: 0, y: i * 3_000 }, { x: 4_000, y: i * 3_000 }, 3_000), levelId: "L3" }) as Command);
  const P = SITE_LAYOUT_PARAM;
  const plan = build({ type: "set_element_values", elementIds: [asElementId("lot")], values: { [P.maxFar]: 0.01, [P.maxImperviousPct]: 1, [P.minOpenSpacePct]: 99, [P.parkingRatioPer1000Sf]: 0, [P.requiredLoadingSpaces]: 0 } }, { type: "create_level", levelId: "L3", name: "Level 3", elevationMm: 8_000 }, ...ringOfWalls([-1_000, -1_000], [47_000, 47_000]), ...upstairs, slab("low", [0, 0], [4_000, 4_000], { offsetMm: -1_300 }), slab("deck", [3_000, 3_000], [13_000, 8_000], { levelId: "L2" }), slab("wing", [40_000, 40_000], [41_000, 41_000], { offsetMm: -1_300 }));
  const sound = sloping(withBounds(plan, "lot", box([-2_000, -2_000], [48_000, 48_000])), 0.1);
  expect(outcome(sound, false).found).toBe("");
  const lost = withoutNorthEast(sound), noEnd = { ...lost, elements: { ...lost.elements, up0: { ...lost.elements["up0"], end: null } } } as unknown as ModelState;
  expect(outcome(lost, false).found).not.toMatch(/FAR/);
  expect(outcome(noEnd, false).found).not.toMatch(/FAR/);
});

describe("rooms that give the area when no ground slab counts", () => {
  const P = SITE_LAYOUT_PARAM;
  const level = (levelId: string, elevationMm: number): Command => ({ type: "create_level", levelId, name: levelId, elevationMm });
  const spaceAt = (levelId: string, min: Pt, max: Pt): Command => ({ type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId, outline: box(min, max) }] });
  const withSpace = (roomId: string): Command => ({ type: "make_spaces_from_rooms", roomIds: [asElementId(roomId)] });
  const study = (...ids: string[]): Command[] => [zone("study", SITE_LAYOUT_CLASS.parcel, [-60_000, -60_000], [60_000, 60_000]), { type: "set_element_values", elementIds: ["study", ...ids].map((id) => asElementId(id)), values: { [P.massingStudy]: "study" } }];
  const changed = (model: ModelState, id: string, more: object): ModelState => ({ ...model, elements: Object.assign({ ...model.elements }, { [id]: { ...model.elements[id], ...more } }) });
  /** A room lifted off its level's floor, so that it shows no use of the deck. */
  const lifted = (model: ModelState, id: string): ModelState => {
    const el = model.elements[id];
    return changed(model, id, { placement: { kind: "area", levelId: "L1", outline: el?.kind === "room" ? el.outline : [], offsetMm: 300 } });
  };
  /** A ground deck over a low slab, which is a roof if the space next to it was on that slab. */
  const split = (space: readonly [Pt, Pt], ...more: Command[]): ModelState =>
    smallLot(level("B", -800), slab("pit", [4_000, 0], [7_400, 4_800], { levelId: "B" }), slab("deck", [0, 0], [5_000, 6_000], { offsetMm: 500 }), spaceAt("L1", ...space), ...more);
  const withoutFirst = (model: ModelState, space: readonly [Pt, Pt]): ModelState => withBounds(model, "sp", box(...space).map((p, i) => (i === 0 ? {} : p)) as Vec2[]);
  const WIDE = [[6_000, 3_000], [11_500, 7_000]] as const;

  it("lets a suite be smaller than a room linked to it", () => {
    const lot = lifted(split(WIDE, room("rm", [5_800, 2_800], [11_500, 7_000]), withSpace("rm"), ...study("pit")), "rm");
    const parcel = lot.elements["lot"];
    const limited = changed(lot, "lot", { values: { ...(parcel?.kind === "zone" ? parcel.values : {}), [P.maxImperviousPct]: 8.33, [P.minOpenSpacePct]: 91.67, [P.parkingRatioPer1000Sf]: 0, [P.requiredLoadingSpaces]: 0 } });
    const sound = changed(limited, "space:rm", { parentId: "sp" });
    expect(outcome(sound, false).found).toBe("");
    expect(outcome(withoutFirst(sound, WIDE), false).found).not.toMatch(/FAR|impervious|open space/);
  });

  it("counts the wall between two rooms in a damaged space once", () => {
    const sound = ["r1", "r2"].reduce(lifted, split(WIDE, room("r1", [6_000, 3_000], [8_850, 7_000]), room("r2", [8_650, 3_000], [11_500, 7_000]), withSpace("r1"), withSpace("r2")));
    expect(outcome(sound, false).found).not.toMatch(/impervious|open space/);
    expect(outcome(withoutFirst(sound, WIDE), false).found).not.toMatch(/impervious|open space/);
  });

  it("counts the stored area of a room that was never drawn", () => {
    const space = [[6_000, 3_000], [9_000, 7_000]] as const;
    const sound = changed(split(space, room("rm", [13_000, 0], [21_000, 5_000]), withSpace("rm"), ...study("pit")), "rm", { outline: [], areaSqM: 40 });
    expect(outcome(withoutFirst(sound, space), false).found).toMatch(/^FAR, impervious, open space/);
  });

  it("gives the same for a preview where a key that held nothing is filled", () => {
    const space = [[6_000, 3_000], [9_000, 7_000]] as const;
    const stored = withoutFirst(changed(split(space, room("rm", [13_000, 0], [21_000, 5_000]), withSpace("rm"), ...study("pit")), "rm", { outline: [], areaSqM: 40 }), space), { L2, ...rest } = stored.elements;
    const preview = { ...stored, elements: draftElements(Object.assign({ L2: undefined }, rest) as ModelState["elements"]) };
    Object.assign(preview.elements, { L2 });
    expect(outcome(preview, false).found).toMatch(/^FAR, impervious, open space/);
    expect(outcome(preview, false)).toEqual(outcome(stored, false));
  });

  it("keeps a coverage failure when the damaged slab can only be a roof", () => {
    const top = [[0, 0], [12_000, 5_000]] as const;
    const sound = smallLot(level("B", -3_000), slab("basement", ...top, { levelId: "B" }), spaceAt("B", [100, 100], [4_900, 4_900]), slab("deck", [0, 0], [5_000, 5_000]), room("shop", [13_000, 0], [21_000, 5_000]), slab("top", ...top, { offsetMm: 3_000 }));
    for (const model of [sound, bothStoredAs(sound, "top", box(...top).with(3, { x: 0, y: 1_000 })), outlineLost(sound, "top")]) expect(outcome(model, false).found).toMatch(/impervious, open space/);
    // A room up there can use it, and then it is a floor of any size.
    const used = changed(run(sound, room("attic", [500, 500], [4_000, 4_000])), "attic", { placement: { kind: "area", levelId: "L1", outline: box([500, 500], [4_000, 4_000]), offsetMm: 3_000 } });
    expect(outcome(outlineLost(used, "top"), false).found).not.toMatch(/impervious|open space/);
  });
});

it.each<[string, Pt]>([["at the origin", [0, 0]], ["in survey coordinates", [500_000_000, 4_000_000_000]]])("keeps failures that the pads of one damaged slab can't undo, %s", (_, [x, y]) => {
  const P = SITE_LAYOUT_PARAM, at = (px: number, py: number): Pt => [x + px, y + py];
  const pads = [at(0, -2_000), at(2_000, -2_000), at(4_000, 0), at(4_000, 2_000)].map((p, i) => slab(`pad${i}`, p, [p[0] + 2_000, p[1] + 2_000]));
  const lot = withBounds(build(
    { type: "set_element_values", elementIds: [asElementId("lot")], values: { [P.maxFar]: 0.1, [P.maxImperviousPct]: 90, [P.minOpenSpacePct]: 10, [P.parkingRatioPer1000Sf]: 4, [P.requiredLoadingSpaces]: 0 } },
    slab("house", at(0, 0), at(4_000, 4_000)), room("living", at(500, 500), at(3_500, 3_500)), slab("wing", at(10_000, 0), at(19_400, 3_250)), room("hall", at(10_500, 500), at(19_000, 2_500)), ...pads,
    zone("bay", SITE_LAYOUT_CLASS.parkingBay, at(10_000, 4_000), at(16_000, 9_500)),
    { type: "set_element_values", elementIds: [asElementId("bay")], values: { [P.stallCount]: 2, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 } },
  ), "lot", box(at(-5_000, -5_000), at(26_000, 10_000)));
  const lost = box(at(0, 0), at(4_000, 4_000)).with(3, {} as Vec2);
  expect(outcome(bothStoredAs(lot, "house", lost), false).found).toMatch(/^FAR, parking/);
});

it("keeps the conflicts of a deck that a damaged roof surely covers, also beside a damaged room", () => {
  const ell = [[0, 0], [4_000, 0], [4_000, 3_000], [10_000, 3_000], [10_000, 6_000], [0, 6_000]].map(([x = 0, y = 0]) => ({ x, y })), over = box([0, 0], [10_000, 8_000]);
  const plan = smallLot({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -3_000 }, { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "B", outline: box([4_100, 100], [6_900, 2_900]) }] },
    slab("pit", [4_000, 0], [7_000, 3_000], { levelId: "B" }), slab("deck", [4_000, 0], [7_000, 3_000]), slab("top", [0, 0], [10_000, 8_000], { offsetMm: 3_000 }), room("rm", [0, 0], [10_000, 6_000]),
    zone("ease", SITE_LAYOUT_CLASS.easement, [4_500, 1_000], [6_500, 2_000]), zone("yard", SITE_LAYOUT_CLASS.setback, [-5_000, -5_000], [5_000, 8_000]));
  const withRoom = (model: ModelState, outline: unknown): ModelState => ({ ...model, elements: Object.assign({ ...model.elements }, { rm: { ...model.elements["rm"], outline } }) });
  const sound = withRoom(store(plan, "top", () => ({ role: "roof" })), ell), roomLost = withRoom(sound, ell.with(2, {} as Vec2));
  for (const model of [sound, roomLost, bothStoredAs(roomLost, "top", over.with(3, {} as Vec2))]) expect(outcome(model).found).toMatch(/setback, easement.*check: setback, check: easement/);
  // A roof that may have left the deck open still leaves them in doubt.
  expect(outcome(bothStoredAs(roomLost, "top", over.with(1, {} as Vec2))).found).not.toMatch(/setback|easement/);
});

it("leaves the conflicts of a deck open when its middle is on the corner beside the one a U-shaped roof lost", () => {
  const P = SITE_LAYOUT_PARAM, plan = [[0, 0], [10_000, 0], [10_000, 10_000], [7_000, 10_000], [7_000, 3_000], [3_000, 3_000], [3_000, 10_000], [0, 10_000]].map(([x = 0, y = 0]) => ({ x, y }));
  const lot = smallLot({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -3_000 }, { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "B", outline: box([1_700, 1_700], [4_300, 4_300]) }] },
    slab("pit", [1_500, 1_500], [4_500, 4_500], { levelId: "B" }), slab("deck", [1_000, 1_000], [5_000, 5_000]), slab("wing", [12_000, 0], [14_000, 2_000]), slab("top", [0, 0], [10_000, 10_000], { levelId: "L2" }),
    zone("ease", SITE_LAYOUT_CLASS.easement, [3_000, 3_000], [4_000, 4_000]), zone("yard", SITE_LAYOUT_CLASS.setback, [4_000, -2_000], [17_000, 8_000]),
    { type: "set_element_values", elementIds: [asElementId("lot")], values: { [P.maxFar]: 0.04, [P.maxImperviousPct]: 3, [P.minOpenSpacePct]: 97 } });
  const roof = (outline: unknown) => store(withBounds(lot, "lot", box([-5_000, -3_000], [25_000, 12_000])), "top", () => ({ role: "roof", outline }));
  expect(outcome(roof(plan)).found).not.toMatch(/setback|easement/);
  expect(outcome(roof(plan.with(4, {} as Vec2))).found).not.toMatch(/setback|easement/);
});

it("reads a slab with 130,000 corners beside a damaged room", () => {
  const edge = (x: number) => [...Array.from({ length: 130_000 }, (_, i) => ({ x: x + i, y: 0 })), { x: x + 130_000, y: 5_000 }, { x, y: 5_000 }];
  const plan = build(slab("low", [0, 0], [5_000, 5_000]), slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), room("rm", [500, 500], [4_500, 4_500])), rm = plan.elements["rm"];
  const lost = { ...plan, elements: Object.assign({ ...plan.elements }, { rm: { ...rm, outline: [{ x: 500, y: 500 }, {}, {}, {}] } }) };
  for (const x of [0, 100_000]) expect(withPackSet(SET, () => buildingSlabs(bothStoredAs(lost, "deck", edge(x)))).floors.map(({ id }) => id)).toContain("low");
  expect(withPackSet(SET, () => evaluateSiteStatistics(bothStoredAs(lost, "deck", edge(0)))).totalGfaSqFt).toBeCloseTo(7_265.6, 1);
});

describe("a damaged sloped slab with a very detailed outline", () => {
  const sloped = (ring: readonly Vec2[], lostAt: number, upper: readonly Vec2[], ...rooms: Command[]): ModelState => {
    const { x, y } = ring.reduce((a, p) => ({ x: Math.max(a.x, p.x), y: Math.max(a.y, p.y) }));
    const model = bothStoredAs(build(slab("low", [0, 0], [x, y]), slab("top", [0, 0], [x, y], { levelId: "L2" }), ...rooms), "top", upper), outline = ring.with(lostAt, {} as Vec2);
    return store(model, "low", (el) => ({ outline, placement: { ...el.placement, outline, slope: { rise: 0.02, directionDeg: 0 } } }));
  };
  const floorsOf = (model: ModelState) => withPackSet(SET, () => buildingSlabs(model)).floors.map(({ id }) => id);

  it("is read quickly when one side curves", () => {
    const bay = Array.from({ length: 501 }, (_, i) => ({ x: Math.round(10_000 + Math.sqrt(15_000 ** 2 - (20 * i - 5_000) ** 2)), y: 20 * i }));
    const ring = [{ x: 0, y: 0 }, ...bay, { x: 9_000, y: 10_000 }, { x: 9_000, y: 6_000 }, { x: 4_000, y: 6_000 }, { x: 4_000, y: 10_000 }, { x: 0, y: 10_000 }];
    const model = sloped(ring, ring.length - 4, ring, room("rm", [6_000, 2_000], [8_000, 4_000])), start = performance.now();
    expect(floorsOf(model)).toContain("low");
    // It takes a tenth of a second. Measuring every piece again at every corner took 40.
    expect(performance.now() - start).toBeLessThan(10_000);
  });

  it("is read when it and the slab over it are gratings", () => {
    const bars = 230, size = 200 * bars;
    const grating = [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, ...Array.from({ length: bars }, (_, i) => 200 * (bars - 1 - i)).flatMap((x) => [{ x: x + 100, y: size }, { x: x + 100, y: 1_000 }, { x: x + 10, y: 1_000 }, { x: x + 10, y: size }]), { x: 0, y: size }];
    const across = grating.map(({ x, y }) => ({ x: y, y: x })).reverse();
    const ring = [...across.slice(0, -1), { x: 0, y: 500 }, { x: -500, y: 500 }, { x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: 0 }];
    expect(() => floorsOf(sloped(ring, ring.length - 3, grating, room("rm", [-490, -490], [-10, -10])))).not.toThrow();
  });
});

describe("a conflict that one slab or another always makes", () => {
  const low = (model: ModelState, id: string, outline?: readonly Vec2[]): ModelState => {
    const el = model.elements[id];
    if (el?.kind !== "room") throw new Error(`no room ${id}`);
    const at = outline ?? el.outline;
    return { ...model, elements: Object.assign({ ...model.elements }, { [id]: { ...el, outline: at, placement: { kind: "area", levelId: "L1", outline: at, offsetMm: -2_500 } } }) };
  };
  /** A sunken house and porches with a platform over each. The sunroom shows which porches are floors. Without one, the platform over it is. */
  const house = ([dx, dy]: Pt, rows: readonly Pt[], ...zones: Command[]) => {
    const pairs = rows.flatMap(([from, to], i) => [slab(`porch${i}`, [10_000, from], [14_000, to], { offsetMm: -2_500 }), slab(`platform${i}`, [10_000 + dx, from + dy], [14_000 + dx, to + dy])]);
    const plan = low(smallLot(slab("house", [0, 0], [10_000, 8_000], { offsetMm: -2_500 }), ...pairs, room("hall", [500, 500], [9_500, 7_500]), room("sunroom", [10_000, 1_000], [13_000, 7_000]), ...zones), "hall");
    return { on: low(plan, "sunroom"), off: low(plan, "sunroom", box([1_000, 1_000], [4_000, 4_000])), one: low(plan, "sunroom", box([10_000, 1_000], [13_000, 2_500])), lost: low(plan, "sunroom", [{ x: 10_000, y: 1_000 }, {}, {}, {}] as Vec2[]) };
  };
  const ease = (id: string, from: number, to: number) => zone(id, SITE_LAYOUT_CLASS.easement, [from, -4_000], [to, 9_500]), yard = (toX: number, toY = 9_000) => zone(`yard${toX}`, SITE_LAYOUT_CLASS.setback, [-4_000, -4_000], [toX, toY]);
  const lastRow = (model: ModelState) => withPackSet(SET, () => evaluateCivilSiteStatisticsForm(model, { kind: "civil_site_statistics", template: CIVIL_SITE_STATISTICS_TEMPLATE })).grid.rows.at(-2)?.join(" | ");
  const status = (model: ModelState) => {
    const el = model.elements["ease"], field = CIVIL_FIELD_PROVIDER.fields?.find((f) => f.path === "civil.easement_status");
    return el && withPackSet(SET, () => field?.read?.(el, model));
  };

  it("stays a failure of the setback and the easement", () => {
    const { on, off, lost } = house([0, 0], [[1_000, 5_000]], yard(10_500), ease("ease", 11_000, 13_000));
    for (const model of [on, off, lost]) {
      expect(outcome(model).found).toMatch(/setback, easement.*check: setback, check: easement/);
      expect(outcome(model).form).toBe(outcome(on).form);
      expect(status(model)).toBe("CONFLICT (1)");
    }
    // With the platform inside the setback, only the porch can break it.
    expect(outcome(bothStoredAs(lost, "platform0", box([10_000, 1_000], [10_400, 5_000]))).found).not.toMatch(/setback/);
  });

  it("counts each one", () => {
    const { on, off, one, lost } = house([0, 0], [[0, 3_000], [5_000, 8_000]], yard(10_500), ease("ease", 11_000, 13_000));
    for (const model of [on, off, one, lost]) {
      expect(status(model)).toBe("CONFLICT (2)");
      expect(lastRow(model)).toContain("| 2 setback, 1 easement |");
    }
    const done = runPackCalc(SET, { calc: "civil.site_statistics", inputs: {}, model: lost });
    expect(done.ok && done.run.issues.map((i) => i.message)).toContain("2 building footprint(s) encroach beyond drawn setback envelope.");
  });

  it.each<[string, readonly Command[], RegExp, string]>([
    ["easements", [ease("west", 10_500, 11_500), ease("east", 14_500, 15_500)], /easement/, "0 setback, 1 easement |"],
    ["setbacks", [yard(14_500, 9_500), yard(16_500, 8_500)], /setback/, "1 setback, 0 easement |"],
  ])("stays a failure when each slab breaks another one of two %s", (_, zones, words, row) => {
    const { on, off, lost } = house([2_000, -3_000], [[5_000, 9_000]], ...zones);
    for (const model of [on, off, lost]) expect(outcome(model).found).toMatch(words);
    expect(lastRow(lost)).toContain(row);
  });

  it("counts each easement that is always crossed, whichever they are", () => {
    // The porch lies in the two to the west and the platform in the two to the east, so a building is always in two.
    const { on, off, lost } = house([2_000, -3_000], [[5_000, 9_000]], ease("w1", 10_200, 10_900), ease("w2", 11_000, 11_700), ease("e1", 14_200, 14_900), ease("e2", 15_000, 15_700));
    for (const model of [on, off]) expect(lastRow(model)).toContain("| 0 setback, 2 easement |");
    expect(lastRow(lost)).toBe(lastRow(on));
  });

  it("counts two rooms with the same stored outline as two", () => {
    const at = box([0, 0], [6_000, 6_000]);
    const plan = build({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -1_500 } as Command, { type: "create_space", spaces: [{ spaceId: "store", number: "S", name: "store", levelId: "B", outline: at }] } as Command,
      slab("base", [0, 0], [6_000, 6_000], { levelId: "B", offsetMm: 800 }), slab("left", [-2_000, 0], [0, 2_000]), slab("right", [6_000, 0], [8_000, 2_000]), room("r", [10_000, 0], [15_000, 5_000]), room("r2", [16_000, 0], [21_000, 5_000]),
      zone("a", SITE_LAYOUT_CLASS.easement, [-2_000, 0], [-500, 2_000]), zone("b", SITE_LAYOUT_CLASS.easement, [6_500, 0], [8_000, 2_000]), zone("c", SITE_LAYOUT_CLASS.easement, [11_000, 0], [12_000, 5_000]));
    const r = plan.elements["r"], lost = withBounds({ ...plan, elements: Object.assign({ ...plan.elements }, { r2: { ...plan.elements["r2"], outline: r?.kind === "room" ? r.outline : [] } }) }, "store", at.slice(0, 2));
    expect(lastRow(lost)).toContain("1 easement, 1 not certain");
    expect(lastRow(structuredClone(lost))).toBe(lastRow(lost));
  });

  it("isn't certain because the search was cut short", () => {
    const rows = Array.from({ length: 18 }, (_, i) => [slab(`hut${i}`, [3_000 * i - 40_000, 6_000], [3_000 * i - 38_000, 8_000]), slab(`step${i}`, [3_000 * i - 38_000, 6_000], [3_000 * i - 37_000, 7_000])]).flat();
    const plan = build(slab("base", [-50_000, -4_000], [-42_000, 0]), slab("pad", [-50_000, 0], [-48_000, 2_000]), room("rm", [-50_000, -4_000], [-42_000, 0]), room("other", [-49_500, 3_000], [-48_000, 4_000]), ease("ease", -50_000, -48_000), slab("shop", [0, -5_000], [5_000, 0]), slab("shop2", [5_000, -5_000], [10_000, 0]), room("shops", [0, -5_000], [10_000, 0]), ...rows);
    const zoned = withBounds(plan, "ease", box([-50_000, 1_000], [-48_000, 4_000]));
    const lost = { ...zoned, elements: Object.assign({ ...zoned.elements }, { rm: { ...zoned.elements["rm"], outline: box([-50_000, -4_000], [-42_000, 0]).slice(0, 2) } }) };
    expect(outcome(zoned).found).not.toMatch(/easement/);
    expect(outcome(lost).found).not.toMatch(/easement/);
  });

  it("stays a failure when a room takes the place of the last slab and breaks it too", () => {
    const at = box([500, 500], [6_500, 4_500]), yards = (toX: number) => [ease("ease", -1_000, toX), zone("yard", SITE_LAYOUT_CLASS.setback, [-4_000, 2_000], [22_000, 9_000])];
    const lot = (shop: Command, toX: number) => smallLot({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -3_000 } as Command, { type: "create_space", spaces: [{ spaceId: "store", number: "S", name: "store", levelId: "B", outline: at }] } as Command,
      slab("pit", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), shop, ...yards(toX));
    const lost = (model: ModelState) => withBounds(model, "store", at.map((p, i) => (i === 0 || i === 3 ? {} : p)) as Vec2[]), shop = room("shop", [7_000, 0], [12_000, 5_000]);
    // With the basement in use the deck is its roof. The room stands beside it, in the easement too.
    for (const model of [lot(shop, 13_000), withBounds(lot(shop, 13_000), "store", box([5_500, 500], [6_500, 4_500])), lost(lot(shop, 13_000))]) expect(outcome(model).found).toMatch(/setback, easement.*check: setback, check: easement/);
    // An easement that stops short of the room can be clear, and so can one beside a room that breaks nothing.
    expect(outcome(lost(lot(shop, 6_000))).found).not.toMatch(/easement/);
    expect(outcome(lost(lot(room("shop", [14_000, 3_500], [19_000, 5_000]), 13_000))).found).not.toMatch(/setback|easement/);
  });
});

it("finishes when a damaged wall runs on without end", () => {
  const plan = bothStoredAs(build(slab("ground", [0, 0], [4_000, 4_000]), slab("lost", [5_000, 0], [9_000, 4_000]), wall("long", { x: 0, y: 5_000 }, { x: 10_000, y: 5_000 }, 3_000)), "lost", []);
  const at = (end: Vec2): ModelState => ({ ...plan, elements: Object.assign({ ...plan.elements }, { long: { ...plan.elements["long"], end } }) });
  const total = withPackSet(SET, () => evaluateSiteStatistics(plan).totalGfaSqFt);
  for (const end of [{ x: 1e20, y: 5_000 }, { x: 1e308, y: -1e308 }]) expect(withPackSet(SET, () => evaluateSiteStatistics(at(end)).totalGfaSqFt)).toBe(total);
  // A wall over the deck still shows it in use, however far it runs on.
  const over = (end: Vec2): ModelState => build(slab("low", [0, 0], [4_000, 4_000]), slab("deck", [0, 0], [4_000, 4_000], { levelId: "L2" }), { ...wall("long", { x: -1_000, y: 2_000 }, end, 3_000), levelId: "L2" } as Command);
  for (const x of [5_000, 900_000_000]) expect(withPackSet(SET, () => evaluateSiteStatistics(over({ x, y: 2_000 })).totalGfaSqFt)).toBe(344.4);
});

it("finishes when a wall round a floor is stored far too long or too thick", () => {
  const sides = box([0, 0], [6_000, 6_000]), walls = sides.map((a, i) => wall(`w${i}`, a, sides[(i + 1) % 4] ?? a, 3_000));
  const plan = bothStoredAs(build(slab("low", [0, 0], [6_000, 6_000]), slab("deck", [1_000, 5_000], [10_000, 10_000], { levelId: "L2" }), ...walls), "low", [{ x: 0, y: 0 }, { x: 6_000, y: 0 }, {}, {}]);
  for (const change of [{ thickness: 1e8 }, { end: { x: -1e9, y: 1e9 } }, { placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 1e15, y: 0 } } }]) {
    const start = performance.now();
    expect(withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: Object.assign({ ...plan.elements }, { w1: { ...plan.elements["w1"], ...change } }) }).totalGfaSqFt)).toBe(484.4);
    expect(performance.now() - start).toBeLessThan(1_500);
  }
});

it("reads a wall whose place is stored as text as it always did", () => {
  const plan = build(slab("low", [0, 0], [5_000, 5_000]), slab("deck", [1_100, 500], [1_900, 1_500], { offsetMm: 3_000 }), wall("over", { x: 1, y: 1_000 }, { x: 9_001, y: 1_000 }, 3_000, 3_000));
  // The wall shows the deck in use. Text and numbers add up to another place, but to the same answer.
  for (const x of [1, "1"]) {
    const model = { ...plan, elements: Object.assign({ ...plan.elements }, { over: { ...plan.elements["over"], start: { x, y: 1_000 } } }) };
    expect(withPackSet(SET, () => evaluateSiteStatistics(model).totalGfaSqFt)).toBe(277.7);
  }
});

it("finishes on two slabs under a damaged room beside a damaged wall", () => {
  const sides = box([0, 0], [6_000, 6_000]), walls = sides.map((a, i) => wall(`w${i}`, a, sides[(i + 1) % 4] ?? a, 3_000));
  const plan = build(slab("a", [500, 500], [1_500, 1_500]), slab("b", [2_000, 500], [3_500, 1_500]), room("rm", [0, 0], [6_000, 6_000]), ...walls);
  for (const change of [{ thickness: 1e8 }, { end: { x: -1e9, y: 1e9 } }]) {
    const start = performance.now();
    expect(withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: Object.assign({ ...plan.elements }, { rm: { ...plan.elements["rm"], outline: [...sides.slice(0, 3), {}] }, w1: { ...plan.elements["w1"], ...change } }) }).totalGfaSqFt)).toBe(26.9);
    expect(performance.now() - start).toBeLessThan(1_500);
  }
  // Nor does a slab as long as such a wall take long, when it is the only one that is left.
  const only = bothStoredAs(bothStoredAs(build(slab("a", [0, 0], [5_000, 5_000]), slab("b", [1_000, 500], [2_000, 1_500]), wall("w", { x: 0, y: 0 }, { x: 5_000, y: 0 }, 3_000)), "b", []), "a", box([0, 0], [1e20, 5_000]));
  const start = performance.now();
  withPackSet(SET, () => evaluateSiteStatistics({ ...only, elements: Object.assign({ ...only.elements }, { w: { ...only.elements["w"], end: { x: 1e20, y: 0 } } }) }));
  expect(performance.now() - start).toBeLessThan(1_500);
});

it("finishes when a damaged wall has the id of another record, or of something every object has", () => {
  const plan = build(slab("a", [0, 0], [10_000, 10_000]), slab("b", [10_000, 0], [20_000, 10_000]), room("rm", [0, 0], [20_000, 10_000]), wall("w", { x: 0, y: 0 }, { x: 5_000, y: 0 }, 3_000));
  const { w, ...rest } = plan.elements, lost = { ...rest["rm"], outline: box([0, 0], [20_000, 10_000]).with(3, {} as Vec2) };
  for (const id of ["w", "constructor", "rm"]) {
    const elements = Object.assign({ ...rest }, { rm: lost, [id === "rm" ? "w" : id]: { ...w, id, end: { x: "1e20", y: 0 } } });
    const start = performance.now();
    expect(withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements }).totalGfaSqFt)).toBe(2_152.8);
    expect(performance.now() - start).toBeLessThan(1_500);
  }
});

it.each([["paving", "site-slab-x", [], 67_614.3], ["room", "r", box([0, 0], [10_000, 10_000]).with(1, {} as Vec2), 67_479]] as const)("takes no long time over hundreds of round slabs with a damaged %s", (_, id, outline, total) => {
  const n = 160, round = (x: number, y: number, size: number) => Array.from({ length: n }, (__, i) => ({ x: x + size * Math.cos((2 * Math.PI * i) / n), y: y + size * Math.sin((2 * Math.PI * i) / n) }));
  const plan = build(slab("a", [0, 0], [3_000, 3_000]), room("r", [0, 0], [3_000, 3_000])), { a, r, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  const put = (from: unknown, key: string, ring: readonly Vec2[]): void => { els[key] = Object.assign({ ...from as object }, { id: key, outline: ring }, from === a ? { placement: { kind: "area", levelId: "L1", outline: ring, offsetMm: 0, vertical: "top" } } : {}); };
  for (let i = 0; i < 200; i++) {
    const x = -48_000 + 10_000 * (i % 14), y = -48_000 + 10_000 * Math.floor(i / 14);
    put(a, `large${i}`, round(x, y, 3_000));
    put(a, `small${i}`, round(x + 5_000, y, 1_000));
  }
  put(id === "r" ? r : a, id, outline);
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found).toBe(total);
}, 60_000);

it("sorts slabs as it always did when a height nearby can't be read", () => {
  const space = { type: "create_space", spaces: [{ spaceId: "sp", number: "1", name: "Upper", levelId: "L2", outline: box([0, 0], [5_000, 5_000]) }] } as Command;
  const plan = build(slab("a", [500, 500], [2_000, 1_500]), slab("b", [3_000, 500], [4_500, 1_500]), room("rm", [0, 0], [10_000, 8_000]), space);
  const level = Object.assign({ ...plan.elements["L2"] }, { elevationMm: { toString: null } }), rm = { ...plan.elements["rm"], outline: box([0, 0], [10_000, 8_000]).with(2, null as never) };
  const model = { ...plan, elements: Object.assign({ ...plan.elements }, { L2: level, rm }) };
  const { floors, pads, inDoubt } = withPackSet(SET, () => buildingSlabs(model));
  expect([floors.map((s) => s.id), pads]).toEqual([["a", "b"], []]);
  // It can't be told then what the damaged room hides, so both are in doubt because of it.
  expect(inDoubt?.map(({ slab: { id }, because }) => [id, because.map((el) => el.id)])).toEqual([["a", ["rm"]], ["b", ["rm"]]]);
  expect(runPackCalc(SET, { calc: "civil.check_zoning", inputs: {}, model })).toEqual(runPackCalc(SET, { calc: "civil.check_zoning", inputs: {}, model: { ...model, elements: Object.assign({ ...model.elements }, { rm: plan.elements["rm"], L2: plan.elements["L2"] }) } }));
});

it.each([["nothing", undefined], ["the room", "rm"], ["the floor", "low"]] as const)("takes a landing exactly 1 m away for a pad wherever the building lies, with %s damaged", (_, hurt) => {
  const floor = box([-8_171.2, 0], [1_828.8, 5_000]), rm = box([-6_000, 1_000], [0, 4_000]);
  const plan = build(slab("low", [-8_171.2, 0], [1_828.8, 5_000]), slab("landing", [2_828.8, 0], [4_828.8, 2_000]), room("rm", [-6_000, 1_000], [0, 4_000]),
    zone("line", SITE_LAYOUT_CLASS.setback, [-9_500, -1_000], [2_500, 5_500]), zone("ease", SITE_LAYOUT_CLASS.easement, [3_000, 0], [4_500, 1_500]));
  // The gap is 1000.0000000000002 mm as the computer subtracts these numbers.
  const model = !hurt ? plan : hurt === "low" ? bothStoredAs(plan, "low", floor.with(1, {} as Vec2)) : { ...plan, elements: Object.assign({ ...plan.elements }, { rm: { ...plan.elements["rm"], outline: rm.with(3, {} as Vec2) } }) };
  const { floors, inDoubt } = withPackSet(SET, () => buildingSlabs(model)), read = withPackSet(SET, () => evaluateSiteStatistics(model));
  if (hurt !== "low") expect(floors.map((s) => s.id)).toEqual(["low"]);
  else expect(inDoubt).toMatchObject([{ slab: { id: "landing" }, maybe: "pad" }]);
  expect(read.setbacks.encroachments.filter((e) => e.buildingId === "landing" && !e.inDoubt)).toEqual([]);
  expect(read.easements.flatMap((e) => e.buildingConflictIds.filter((id) => !e.conflictIdsInDoubt?.includes(id)))).toEqual([]);
});

it.each([[50, false], [50, true], [14, true]] as const)("takes no long time over a damaged sloping slab under a grid of %i stepped walls", (count, hasLoose) => {
  const space = { type: "create_space", spaces: [{ spaceId: "upper", number: "1", name: "Upper", levelId: "L2", outline: box([41_000, 41_000], [43_000, 43_000]) }] } as Command;
  const plan = bothStoredAs(build(slab("low", [0, 0], [50_000, 50_000]), slab("deck", [40_000, 40_000], [45_000, 45_000], { levelId: "L2" }), ...(hasLoose ? [slab("loose", [60_000, 0], [62_000, 2_000])] : []),
    room("rm", [0, 0], [10_000, 10_000]), space, wall("w", { x: 0, y: 0 }, { x: 2_000, y: 0 }, 3_500)), "low", box([0, 0], [50_000, 50_000]).with(2, {} as Vec2));
  const { w, ...rest } = store(plan, "low", (el) => ({ placement: { ...el.placement, offsetMm: 0, slope: { directionDeg: 0, rise: 0.02 } } })).elements, els: Record<string, unknown> = { ...rest }, half = count / 2;
  if (w?.kind !== "wall") throw new Error("no wall");
  for (let i = 0; i < count; i++) {
    const at = (i % half) * 1_600, end = (half - 1) * 1_600, [from, to] = i < half ? [{ x: at, y: 0 }, { x: at, y: end }] : [{ x: 0, y: at }, { x: end, y: at }];
    els[`w${i}`] = { ...w, id: `w${i}`, start: from, end: to, placement: { ...w.placement, start: from, end: to, startOffsetMm: from.x * 0.02, endOffsetMm: to.x * 0.02 } };
  }
  const start = performance.now(), total = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  // Main gives this at once. Alone, the rest of the building is in use for sure, so nothing has to be traced.
  expect(performance.now() - start).toBeLessThan(hasLoose ? 20_000 : 1_500);
  expect(total).toBe(hasLoose ? 312.2 : 269.1);
}, 60_000);

it("keeps a landing beside a floor with a corner stored far too far away", () => {
  const plan = build(slab("low", [-10_000, 0], [-1_000, 5_000]), slab("landing", [0, 0], [2_000, 2_000]), room("rm", [-9_000, 500], [-3_500, 4_000]));
  for (const ring of [box([-1e15, 0], [-1_000.04, 5_000]), box([-1e15, 0], [-1_000.04, 5_000]).with(3, {} as Vec2)]) {
    const { floors, pads } = withPackSet(SET, () => buildingSlabs(bothStoredAs(plan, "low", ring)));
    expect([floors.map((s) => s.id), pads.map((s) => s.id)]).toEqual([["low"], ["landing"]]);
  }
});

it.each([40, 128])("takes no long time over a damaged slab under 3 storey walls among %i low ones", (count) => {
  const { tall, low, ...rest } = bothLost(build(slab("low-slab", [0, 0], [50_000, 50_000]), slab("deck", [1_000, 43_000], [4_000, 46_000], { levelId: "L2" }), room("rm", [40_000, 1_000], [49_000, 5_000]),
    wall("tall", { x: 0, y: 0 }, { x: 1_000, y: 0 }, 3_500), wall("low", { x: 0, y: 0 }, { x: 1_000, y: 0 }, 1_200)), "low-slab").elements, els: Record<string, unknown> = { ...rest }, half = count / 2;
  if (tall?.kind !== "wall" || low?.kind !== "wall") throw new Error("no wall");
  for (let i = 0; i < count; i++) {
    const at = (i % half) * 750, end = (half - 1) * 750, [from, to] = i < half ? [{ x: at, y: 0 }, { x: at, y: end }] : [{ x: 0, y: at }, { x: end, y: at }];
    const like = [0, half, count - 1].includes(i) ? tall : low;
    els[`w${i}`] = { ...like, id: `w${i}`, start: from, end: to, placement: { ...like.placement, start: from, end: to } };
  }
  const model = { modelId: "mixed", revision: 0 as Revision, elements: els as ModelState["elements"], connections: [], settings: DEFAULT_SETTINGS };
  const start = performance.now(), total = withPackSet(SET, () => evaluateSiteStatistics(model).totalGfaSqFt);
  // Main gives this at once. The low walls are traced too, so they count towards the limit.
  expect(performance.now() - start).toBeLessThan(20_000);
  expect(total).toBe(96.9);
}, 60_000);

it("keeps a landing that main finds beside a damaged study of impossible size", () => {
  const u = 1e154, far = [[-0.2, 0], [-0.2, 0.1], [-0.1, 0.1], [-0.1, 0], [-2, -2]].map(([x = 0, y = 0]) => ({ x: x * u, y: y * u }));
  const plan = build(slab("study-slab", [-25_000, 0], [-10_000, 10_000]), slab("pad", [0, -3_000], [2_000, -1_000]), slab("real", [4_000, 1_000], [7_000, 4_000]), room("rm", [-23_000, 1_000], [-13_000, 8_000]), zone("study", SITE_LAYOUT_CLASS.parcel, [-60_000, -60_000], [60_000, 60_000]),
    { type: "set_element_values", elementIds: ["study", "study-slab"], values: { [SITE_LAYOUT_PARAM.massingStudy]: "study" } } as unknown as Command);
  const rm = plan.elements["rm"], model = bothStoredAs({ ...plan, elements: Object.assign({ ...plan.elements }, { rm: { ...rm, outline: box([-0.19 * u, 0.01 * u], [-0.11 * u, 0.08 * u]) } }) }, "study-slab", far);
  // Its products don't fit in a number, so the landing reads as beside it, as on main.
  expect(withPackSet(SET, () => evaluateSiteStatistics(model).totalGfaSqFt)).toBe(96.9);
});

it("takes no long time over a damaged slab in a tower of 80 storeys with walls at many heights", () => {
  const { w, L1, ...rest } = bothLost(build(slab("low", [0, 0], [50_000, 50_000]), slab("deck", [1_000, 43_000], [4_000, 46_000], { levelId: "L2" }), room("rm", [40_000, 1_000], [49_000, 5_000]), wall("w", { x: 0, y: 0 }, { x: 0, y: 1_000 }, 3_000)), "low").elements;
  if (w?.kind !== "wall" || w.placement?.kind !== "line" || L1?.kind !== "level") throw new Error("no wall or level");
  const els: Record<string, unknown> = { ...rest };
  for (let k = 0; k < 80; k++) {
    const levelId = `L${k + 1}`, name = `Level ${k + 1}`;
    els[levelId] = { ...L1, id: levelId, name, elevationMm: k * 4_000 };
    for (let j = 0; j < 100; j++) {
      const id = `w${k}-${j}`, start = { x: (j % 10) * 5_000, y: Math.floor(j / 10) * 5_000 }, end = { x: start.x, y: start.y + 4_500 };
      els[id] = { ...w, id, start, end, partition: { ...w.partition, level: name }, placement: { ...w.placement, start, end, levelId, startOffsetMm: j * 5, endOffsetMm: j * 5 } };
    }
  }
  const model = { modelId: "tower", revision: 0 as Revision, elements: els as ModelState["elements"], connections: [], settings: DEFAULT_SETTINGS };
  const start = performance.now(), total = withPackSet(SET, () => evaluateSiteStatistics(model).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(15_000);
  expect(total).toBe(96.9);
}, 90_000);

it("counts an upper floor as before when a room or a wall on it reaches impossibly far", () => {
  const plan = build(slab("low", [-5_000, 0], [-1_000, 5_000]), slab("deck", [-5_000, 0], [-1_000, 5_000], { levelId: "L2" }), room("rm", [-5_000, 0], [-1_000, 5_000]), room("far", [0, 0], [3_000, 3_000]), wall("w", { x: -3_000, y: 1_000 }, { x: -3_000, y: 4_000 }, 3_000, 4_000));
  const { far, w, ...rest } = plan.elements;
  if (far?.kind !== "room" || w?.kind !== "wall") throw new Error("no room or wall");
  const totalWith = (more: Record<string, unknown>) => withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: { ...rest, ...more } as ModelState["elements"] }).totalGfaSqFt);
  expect(totalWith({})).toBe(215.3);
  // Coordinates that large lose their last digits, or don't fit in a number. Main counts the deck then.
  expect(totalWith({ far: { ...far, levelId: "L2", partition: { ...far.partition, level: "Level 2" }, outline: [{ x: 0, y: 0 }, { x: 5_000, y: 0 }, { x: 1e20, y: 1e20 }] } })).toBe(430.6);
  expect(totalWith({ w: { ...w, end: { x: 1.5e308, y: 1.5e308 } } })).toBe(430.6);
});

/** Fourteen houses with a patio each, no two the same size, and 80 more slabs with a room. One room lost two corners. */
function subdivision(easements: number): ModelState {
  const at = (i: number, across: number, dx: number, dy: number, from: Pt): Pt => [from[0] + dx * (i % across), from[1] + dy * Math.floor(i / across)];
  const model = build(...Array.from({ length: 14 }, (_, i) => {
    const [x, y] = at(i, 7, 15_000, 16_000, [-52_000, -47_000]);
    return [slab(`home${i}`, [x, y], [x + 9_000, y + 8_000]), slab(`patio${i}`, [x + 9_000, y + 1_000], [x + 10_500 + ((i * 941) % 1_297), y + 2_620 + ((i * 307) % 643)])];
  }).flat(), ...Array.from({ length: 80 }, (_, i) => {
    const [x, y] = at(i, 10, 10_000, 8_000, [-52_000, -12_000]);
    return [slab(`aux${i}`, [x, y], [x + 7_500, y + 5_500]), room(`rm${i}`, [x + 250, y + 250], [x + 7_200, y + 5_200])];
  }).flat(), ...Array.from({ length: easements }, (_, i) => {
    const [x, y] = at(i, 8, 14_000, 15_000, [-56_000, -52_000]);
    return zone(`ease${i}`, SITE_LAYOUT_CLASS.easement, [x, y], [x + 1_200, y + 14_000]);
  }), room("lost", [-50_000, -45_000], [-47_000, -42_000]));
  return { ...model, elements: Object.assign({ ...model.elements }, { lost: { ...model.elements["lost"], outline: [{ x: -50_000, y: -45_000 }, { x: -47_000, y: -45_000 }, {}, {}] } }) };
}
/** Each row or path asks for the same site totals. They take a while to work out with a damaged record, and that has to happen once. */
it("works the site totals out once for an easement schedule and for all vehicle paths", () => {
  const model = subdivision(56), timed = <T,>(read: () => T): T => { const start = performance.now(), found = read(); expect(performance.now() - start).toBeLessThan(10_000); return found; };
  const states = timed(() => withPackSet(SET, () => easementStatus(openEasements(model)))) ?? [];
  expect(states).toHaveLength(56);
  for (const state of ["CLEAR", "CHECK SCOPE", "CONFLICT (1)"]) expect(states).toContain(state);
  // What a command gives back is a preview of the edit, not a stored revision.
  const driven = drawRoute(model, [-58_000, -45_000], [58_000, -45_000]), drive = driven.elements["drive"];
  expect(timed(() => withPackSet(SET, () => easementStatus(openEasements(driven))))).toEqual(states);
  const again = drawRoute(model, [-58_000, -45_000], [58_000, -45_000]);
  expect(timed(() => runPackLint(again, SET)).filter((f) => f.rule === "civil.easement_building_conflict")).toHaveLength(states.filter((state) => String(state).startsWith("CONFLICT")).length);
  const paths = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`drive${i}`, { ...drive, id: `drive${i}` }]));
  expect(timed(() => routeFindings({ ...driven, elements: Object.assign({ ...driven.elements }, paths) }))).toHaveLength(41);
}, 120_000);

it("reads the site again when an add-on says a slab is no floor, or a preview is written to", () => {
  const plan = drawRoute(smallLot(slab("pool", [0, 0], [10_000, 5_000]), slab("home", [0, 20_000], [10_000, 25_000]), zone("ease", SITE_LAYOUT_CLASS.easement, [1_000, 1_000], [2_000, 2_000])), [-5_000, 2_500], [15_000, 2_500]);
  const rule = slabClassMeasureRule({ classId: "fixture.pool", label: "Pool", primary: "volume", countsAsFloorArea: false });
  const withRule = PackSet.create([CIVIL_PACK, definePack({ id: "fixture", name: "Test", version: "1.0.0", kernel: "^1.8.0" }, [contribute(MEASURE_RULE_POINT, [rule])])]);
  const stored = (): ModelState => ({ ...plan, elements: Object.assign({ ...plan.elements }, { pool: { ...plan.elements["pool"], classId: "fixture.pool", classSource: undefined } }) });
  const read = (model: ModelState, set: PackSet) => {
    const rules = runPackLint(model, set).map((f) => f.rule);
    return [withPackSet(set, () => easementStatus(openEasements(model))), rules.includes("civil.easement_building_conflict"), rules.includes("civil.swept_path_conflict")];
  };
  const floor = [["CONFLICT (1)"], true, true], none = [["CLEAR"], false, false];
  for (const order of [[SET, withRule, SET], [withRule, SET, withRule]]) {
    const model = stored();
    expect(order.map((set) => read(model, set))).toEqual(order.map((set) => set === SET ? floor : none));
  }
  const preview = { ...plan, elements: draftElements(plan.elements) };
  expect(withPackSet(SET, () => easementStatus(openEasements(preview)))).toEqual(["CONFLICT (1)"]);
  const { ease } = plan.elements;
  if (ease?.kind !== "zone") throw new Error("no easement");
  preview.elements["ease"] = { ...ease, bounds: { ...ease.bounds, outline: box([1_000, 10_000], [2_000, 11_000]) } } as typeof ease;
  expect(withPackSet(SET, () => easementStatus(openEasements(preview)))).toEqual(["CLEAR"]);
});

it("reads a preview again when its damaged slab is repaired or a slab changes", () => {
  const sound = smallLot(slab("home", [0, 0], [4_000, 4_000]), slab("wing", [10_000, 0], [20_000, 5_000]), zone("ease", SITE_LAYOUT_CLASS.easement, [11_000, 1_000], [12_000, 2_000]));
  const bad = bothStoredAs(sound, "wing", box([10_000, 0], [20_000, 5_000]).slice(0, 2)), { wing } = sound.elements;
  if (wing?.kind !== "slab") throw new Error("no wing");
  const read = (model: ModelState) => withPackSet(SET, () => [evaluateSiteStatistics(model).totalGfaSqFt, easementStatus(openEasements(model)), buildingSlabs(model).floors.map((s) => s.id),
    solveVehicleSweptPath([{ x: 15_000, y: -10_000 }, { x: 15_000, y: 14_000 }], DESIGN_VEHICLES.fire_apparatus, { model }).conflicts.map((c) => c.obstacleId), floorLabel(model)]);
  const preview: ModelState = { ...bad, elements: draftElements(bad.elements) };
  expect(read(preview).slice(0, 4)).toEqual([172.2, ["CLEAR"], ["home"], []]);
  for (const [now, expected] of [[wing, [710.4, ["CONFLICT (1)"], ["home", "wing"], ["wing"]]], [bad.elements["wing"], [172.2, ["CLEAR"], ["home"], []]]] as const) {
    Object.assign(preview.elements, { wing: now });
    expect(read(preview).slice(0, 4)).toEqual(expected);
    expect(read(preview)).toEqual(read({ ...preview, elements: { ...preview.elements } }));
  }
});

it.each([["lost", "study"], ["study", "lost"]])("reads a preview again when a record moves from the key %s to %s", (from, to) => {
  const plan = build(slab("wing", [0, 0], [10_000, 5_000]), zone("ease", SITE_LAYOUT_CLASS.easement, [4_000, 1_500], [6_000, 3_500]), zone("study", SITE_LAYOUT_CLASS.parcel, [-30_000, -30_000], [30_000, 30_000]),
    { type: "set_element_values", elementIds: [asElementId("study"), asElementId("wing")], values: { [SITE_LAYOUT_PARAM.massingStudy]: "study" } });
  const { study, ...rest } = plan.elements, elements = draftElements(rest), preview: ModelState = { ...plan, elements };
  // A slab in a massing study is no building, and it names the study by its key.
  const read = (model: ModelState) => withPackSet(SET, () => [evaluateSiteStatistics(model).totalGfaSqFt, easementStatus(openEasements(model)), solveVehicleSweptPath([{ x: 5_000, y: -10_000 }, { x: 5_000, y: 15_000 }], DESIGN_VEHICLES.fire_apparatus, { model }).pass]);
  const at = { study: [0, ["CLEAR"], true], lost: [538.2, ["CONFLICT (1)"], false] } as Record<string, unknown>;
  Object.assign(elements, { [from]: study });
  expect(read(preview)).toEqual(at[from]);
  delete elements[from];
  Object.assign(elements, { [to]: study });
  expect(read(preview)).toEqual(at[to]);
});

it.each([["on its own", 0], ["in another version", 1]] as const)("keeps no roof from an add-on %s after a switch", (_, versions) => {
  const plan = smallLot({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -3_000 }, slab("pool", [0, 0], [5_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [5_000, 5_000]), slab("annex", [14_000, 0], [18_000, 4_000]),
    { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "B", outline: box([500, 500], [4_500, 4_500]) }] } as Command, room("rm", [15_000, 500], [17_000, 3_500]), zone("ease", SITE_LAYOUT_CLASS.easement, [1_000, 1_000], [2_000, 2_000]));
  const { pool, rm } = plan.elements;
  const elements = (): ModelState["elements"] => Object.assign({ ...plan.elements }, { pool: { ...pool, classId: "fixture.pool", classSource: undefined }, rm: { ...rm, outline: [...box([15_000, 500], [17_000, 3_500]).slice(0, 3), {}] }, canopy: { id: "canopy", kind: "fixture.canopy", version: 1, authoredRev: {}, outline: box([0, 0], [5_000, 5_000]) } });
  const rule = slabClassMeasureRule({ classId: "fixture.pool", label: "Pool", primary: "volume", countsAsFloorArea: false });
  const canopyAt = (from: Pt, more: Parameters<typeof definePack>[1] = []) => PackSet.create([CIVIL_PACK, definePack({ id: "fixture", name: "Test", version: "1.0.0", kernel: "^1.8.0" }, [...more,
    contribute(SURFACE_FACE_POINT, [{ kind: "fixture.canopy", label: "Canopy", role: "roof", footprint: () => box(from, [from[0] + 5_000, 5_000]), faceAt: () => ({ top: 4_250, underside: 4_000 }) }])])]);
  // The first set never looks for a roof over the deck, unless something is damaged. In the second, nothing covers it.
  const before = canopyAt([0, 0], [contribute(MEASURE_RULE_POINT, [rule])]), after = versions ? canopyAt([30_000, 0]) : SET;
  const read = (model: ModelState, set: PackSet) => withPackSet(set, () => { const s = evaluateSiteStatistics(model, { ...limits, maxFar: 0.12 }); return [s.totalGfaSqFt, s.passFar, easementStatus(openEasements(model))]; });
  const model = { ...plan, elements: elements() };
  read(model, before);
  expect(read(model, after)).toEqual([441.3, true, ["CLEAR"]]);
});

/** A lot where FAR fails only if the deck counts: it is over a basement in use, and under what `above` adds. */
const underRoof = (...above: Command[]): ModelState => {
  const P = SITE_LAYOUT_PARAM;
  return withBounds(build({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -4_000 }, slab("floor", [0, 0], [10_000, 5_000], { levelId: "B" }), slab("deck", [0, 0], [10_000, 5_000]),
    { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "B", outline: box([100, 100], [9_500, 4_500]) }] } as Command, ...above,
    { type: "set_element_values", elementIds: ["lot"], values: { [P.maxFar]: 0.5, [P.maxImperviousPct]: 90, [P.minOpenSpacePct]: 0, [P.parkingRatioPer1000Sf]: 0, [P.requiredLoadingSpaces]: 0 } }), "lot", box([-1_000, -3_000], [11_000, 9_000]));
};
const floorArea = (model: ModelState, set = SET) => withPackSet(set, () => { const s = evaluateSiteStatistics(model); return [s.totalGfaSqFt, s.passFar]; });

/** The civil add-on with another that puts a canopy over the deck, in the shape `footprint` gives. */
const withCanopy = (footprint: (elements: ModelState["elements"]) => readonly Vec2[] | null) => PackSet.create([CIVIL_PACK, definePack({ id: "fixture", name: "Test", version: "1.0.0", kernel: "^1.8.0" }, [
  contribute(SURFACE_FACE_POINT, [{ kind: "fixture.canopy", label: "Canopy", role: "roof", footprint: (_, elements) => footprint(elements), faceAt: () => ({ top: 7_500, underside: 7_350 }) }])])]);
const addCanopy = (model: ModelState): ModelState => ({ ...model, elements: Object.assign({ ...model.elements }, { canopy: { id: "canopy", kind: "fixture.canopy", version: 1, authoredRev: {} } }) });

it("shows an add-on the model as it is when it looks for roofs", () => {
  const seen: string[][] = [], roofed = addCanopy(underRoof()), plan = { ...roofed, elements: Object.assign({ ...roofed.elements }, { removed: undefined }) };
  const set = withCanopy((elements) => { seen.push(Object.keys(elements)); return elementsOfKind(elements, "slab").at(-1)?.outline ?? null; });
  expect(floorArea(plan, set)).toEqual([1_076.4, false]);
  expect(seen.length).toBeGreaterThan(0);
  for (const keys of seen) expect(keys).toEqual(Object.keys(plan.elements));
});

it("lets an add-on clone the model when it looks for roofs", () => {
  const plan = addCanopy(underRoof()), elements = Object.assign({ ...plan.elements }, { removed: undefined });
  const set = withCanopy((stored) => { const { deck } = structuredClone(stored); return deck?.kind === "slab" && elementValues(stored).every((el) => el.id) ? deck.outline : null; });
  expect(floorArea({ ...plan, elements }, set)).toEqual([1_076.4, false]);
});

it("reads a preview again when a key that held nothing is filled", () => {
  const plan = build(FLOOR, slab("wing", [11_000, 0], [13_000, 5_000])), { wing } = plan.elements;
  const preview = { ...plan, elements: draftElements(Object.assign({ ...plan.elements }, { wing: undefined })) };
  expect(floorArea(preview)[0]).toBe(538.2);
  Object.assign(preview.elements, { wing });
  expect(floorArea(preview)[0]).toBe(645.8);
});

it.each(["as it is", "through a view that notes what is read"])("finds a roof from an add-on again when another record gives it a new shape, %s", (how) => {
  const set = withCanopy(({ sp }) => (sp?.kind === "space" && "outline" in sp.bounds && sp.bounds.outline.length > 2 ? box([0, 0], [10_000, 5_000]) : null));
  const repaired = addCanopy(underRoof()), damaged = withBounds(repaired, "sp", box([100, 100], [9_500, 4_500]).slice(0, 2));
  const read = (model: ModelState) => floorArea(how === "as it is" ? model : { ...model, elements: notingReads(model.elements).elements }, set);
  const bare = withPackSet(set, () => structureAboveAt(damaged, { x: 5_000, y: 2_500 }, 0));
  expect(bare).toBeNull();
  read(damaged);
  expect(read(repaired)).toEqual([1_076.4, false]);
  // What was found for the sort isn't used for another read of the same slabs and roofs.
  expect(withPackSet(set, () => structureAboveAt({ elements: { ...damaged.elements } }, { x: 5_000, y: 2_500 }, 0))).toBeNull();
});

it("reads a preview again through a view that notes what is read", () => {
  const plan = underRoof(slab("roof", [0, 0], [10_000, 5_000], { levelId: "L2", offsetMm: 3_500 })), { roof, deck, ...rest } = plan.elements;
  if (!roof || !deck) throw new Error("no deck");
  const source = draftElements(rest), { elements, reads } = notingReads(source), view = { ...plan, elements };
  expect(floorArea(view)).toEqual([538.2, true]);
  expect(reads().all).toBe(false);
  Object.assign(source, { deck, roof });
  expect(floorArea(view)).toEqual([1_076.4, false]);
});

it("notes what an easement in a changed preview depends on", () => {
  const plan = underRoof(wall("upper", { x: 100, y: 2_000 }, { x: 9_500, y: 2_000 }, 3_200), zone("ease", SITE_LAYOUT_CLASS.easement, [100, 100], [900, 900]));
  const { upper, deck, ...rest } = plan.elements, draft = draftElements(rest);
  const status = (elements: ModelState["elements"]) => CIVIL_FIELD_PROVIDER.fields?.find((f) => f.path === "civil.easement_status")?.read?.(elements["ease"] as BimElement, { elements });
  withPackSet(SET, () => {
    expect(status(draft)).toBe("CLEAR");
    Object.assign(draft, { deck });
    const { result, reads } = withElementReads(draft, status), index = new ReadIndex();
    expect(result).toBe("CLEAR");
    index.put("status", reads);
    expect(index.touchedBy([{ id: "upper", was: undefined, is: upper }]).has("status")).toBe(true);
    expect(status(Object.assign({ ...draft }, { upper }))).toBe("CONFLICT (1)");
  });
});

describe("a preview where a key that held nothing is filled", () => {
  // The record is the last one then, and which of two levels is the ground level goes by their order.
  const fill = (model: ModelState, key: string, ...more: Record<string, unknown>[]) => {
    const { [key]: filled, ...rest } = model.elements, preview = { ...model, elements: draftElements(Object.assign({ [key]: undefined }, rest) as ModelState["elements"]) };
    return { preview, write: () => Object.assign(preview.elements, { [key]: filled }, ...more) };
  };
  const level = (levelId: string, name: string, elevationMm: number): Command => ({ type: "create_level", levelId, name, elevationMm });

  it("keeps the building on the ground beside another level there", () => {
    const { preview, write } = fill(build(FLOOR, zone("ease", SITE_LAYOUT_CLASS.easement, [100, 100], [900, 900]), level("annex", "Annex", 0)), "annex");
    const read = () => withPackSet(SET, () => [easementStatus(openEasements(preview)), solveVehicleSweptPath([{ x: 5_000, y: -10_000 }, { x: 5_000, y: 15_000 }], DESIGN_VEHICLES.fire_apparatus, { model: preview }).conflicts.map((c) => c.obstacleId)]);
    expect(read()).toEqual([["CONFLICT (1)"], ["floor"]]);
    write();
    expect(read()).toEqual([["CONFLICT (1)"], ["floor"]]);
  });

  it.each([["annex", 1_076.4], ["L1", 538.2]])("finds the level of a room by its name when %s is last", (key, total) => {
    const plan = build(level("annex", "Level -1", -4_000), FLOOR, slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), room("rm", [100, 100], [9_800, 4_900])), { deck, rm, ...rest } = plan.elements;
    const named = { ...rm, levelId: undefined, partition: { ...(rm as { partition?: object }).partition, level: "LEVEL 01" } };
    const { preview, write } = fill({ ...plan, elements: rest }, key, { deck, rm: named });
    floorArea(preview);
    write();
    const fresh = { ...plan, elements: Object.fromEntries(elementValues(preview.elements).map((el) => [el.id, el])) };
    expect([floorArea(preview)[0], floorArea(fresh)[0]]).toEqual([total, total]);
  });

  it.each([["as it is", false], ["damaged", true]])("still sorts the slabs of a revision made from it, with the room %s", (_, isDamaged) => {
    const plan = smallLot(FLOOR, slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), room("rm", [500, 500], [9_500, 4_500])), { rm } = plan.elements;
    const stored = isDamaged ? { ...plan, elements: Object.assign({ ...plan.elements }, { rm: { ...rm, outline: [...box([500, 500], [9_500, 4_500]).slice(0, 3), {}] } }) } : plan, { preview, write } = fill(stored, "deck");
    write();
    const revision = { ...stored, elements: freezeElements(preview.elements) };
    expect(floorArea(revision)[0]).toBe(538.2);
    for (const model of [preview, revision, { ...stored, elements: notingReads(preview.elements).elements }]) expect(outcome(model, false)).toEqual(outcome(stored, false));
  });

  it.each(["constructor", "toString", "__proto__"])("passes over an empty key with the name %s", (key) => {
    const plan = build(FLOOR, slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), room("rm", [500, 500], [9_500, 4_500]));
    const elements = draftElements(Object.fromEntries([[key, undefined], ...Object.entries(plan.elements)]) as ModelState["elements"]);
    expect(floorArea({ ...plan, elements })[0]).toBe(538.2);
    expect(floorArea({ ...plan, elements: freezeElements(elements) })[0]).toBe(538.2);
  });

  it("shows an add-on the slabs in their order when it looks for roofs", () => {
    const plan = withBounds(bothStoredAs(addCanopy(underRoof()), "floor", box([0, 0], [4_800, 5_000])), "sp", box([100, 100], [4_600, 4_400])), { preview, write } = fill(plan, "deck"), seen: string[][] = [];
    write();
    expect(floorArea(preview, withCanopy((elements) => { const slabs = elementsOfKind(elements, "slab"); seen.push(slabs.map((s) => s.id)); return slabs.at(-1)?.outline ?? null; }))).toEqual([796.5, false]);
    for (const ids of seen) expect(ids).toEqual(["floor", "deck"]);
  });
});

it("counts two easements that were stored with one id", () => {
  const plan = smallLot(slab("low", [0, 0], [10_000, 5_000]), zone("e1", SITE_LAYOUT_CLASS.easement, [1_000, 1_000], [2_000, 2_000]), zone("e2", SITE_LAYOUT_CLASS.easement, [3_000, 1_000], [4_000, 2_000]));
  const printed = (model: ModelState) => JSON.stringify(withPackSet(SET, () => evaluateCivilSiteStatisticsForm(model, { kind: "civil_site_statistics", template: CIVIL_SITE_STATISTICS_TEMPLATE })));
  const twice = { ...plan, elements: Object.assign({ ...plan.elements }, { e2: { ...plan.elements["e2"], id: "e1" } }) };
  for (const model of [plan, twice]) {
    expect(printed(model)).toContain("2 easement");
    expect(printed(model)).not.toContain("not certain");
  }
});

it.each([["room", 1, 76_240.8], ["room", 10, 75_368.9], ["slab", 10, 38_750.1]] as const)("takes no long time over hundreds of slabs with a detailed damaged %s, %i times", (kind, count, total) => {
  const n = 800, plan = build(slab("a", [0, 0], [3_000, 3_000]), slab("up", [0, 0], [3_000, 3_000], { levelId: "L2" }), room("r", [0, 0], [3_000, 3_000]), wall("w", { x: 0, y: 0 }, { x: 3_000, y: 0 }, 3_000));
  const { a, up, r, w, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  const put = (from: unknown, id: string, outline: unknown): void => { els[id] = Object.assign({ ...from as object }, { id, outline }, kind === "slab" || from !== r ? { placement: { kind: "area", levelId: from === up ? "L2" : "L1", outline, offsetMm: 0, vertical: "top" } } : {}); };
  for (let i = 0; i < 400; i++) {
    const x = (i % 20) * 3_000, y = Math.floor(i / 20) * 3_000;
    put(a, `s${i}`, box([x, y], [x + 3_000, y + 3_000]));
    if (kind === "room") put(up, `d${i}`, box([x + 1_500, y + 1_500], [x + 4_500, y + 4_500]));
    else for (const [side, end] of [["h", { x: x + 3_000, y }], ["v", { x, y: y + 3_000 }]] as const) els[side + i] = { ...w, id: side + i, start: { x, y }, end, placement: { kind: "line", start: { x, y }, end } };
  }
  for (let i = 0; i < count; i++) {
    const [x, y, size] = kind === "slab" ? [i * 3_000, 60_000, 3_000] : count === 1 ? [0, 0, 10_000] : [i * 3_000, 0, 6_000];
    const curve = Array.from({ length: n - 1 }, (_, k) => ({ x: x - 500 * Math.sin((Math.PI * (n - k - 1)) / n), y: y + (size * (n - k - 1)) / n }));
    put(kind === "slab" ? a : r, `hurt${i}`, [...box([x, y], [x + size, y + size]).with(1, {} as Vec2), ...curve]);
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(15_000);
  expect(found).toBe(total);
}, 60_000);

it.each([["one very detailed slab", 1, 12_500], ["a detailed slab on each of 60 floors", 60, 2_000]])("takes no long time over %s that lost a corner inside four walls", (_, floors, n) => {
  const top = box([0, 0], [10_000, 50_000]), recess = [[0, 48_000], [200, 48_000], null, [200, 47_900], [0, 47_900]].map((p) => (p ? { x: p[0], y: p[1] } : {}));
  // All the small steps are on one straight side.
  const outline = [...top, ...recess, ...Array.from({ length: n - 1 }, (__, i) => ({ x: 0, y: (47_900 * (n - i - 1)) / n }))];
  const plan = bothStoredAs(build(FLOOR, slab("deck", [3_500, 1_500], [6_500, 3_500], { levelId: "L2" }), ...top.map((p, i) => wall(`w${i}`, p, top[(i + 1) % 4] ?? p, 3_500))), "floor", outline);
  const { L1, L2, deck, lot, ...storey } = plan.elements, els: Record<string, unknown> = { lot, L2: { ...L2, elevationMm: 4_000 * floors }, deck };
  for (let i = 0; i < floors; i++) {
    const levelId = `F${i}`;
    els[levelId] = { ...L1, id: levelId, name: levelId, elevationMm: 4_000 * i };
    for (const [key, el] of Object.entries(storey)) els[key + levelId] = structuredClone({ ...el, id: key + levelId, levelId, placement: { ...(el as Slab).placement, levelId }, partition: { ...el.partition, level: levelId } });
  }
  const start = performance.now();
  expect(withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt)).toBe(0);
  expect(performance.now() - start).toBeLessThan(15_000);
}, 60_000);

it("takes no long time over a tower of detailed floors with one that lost a corner", () => {
  const n = 1_000, curve = Array.from({ length: n - 1 }, (_, i) => ({ x: -4_000 * Math.sin((Math.PI * (i + 1)) / n), y: (40_000 * (n - i - 1)) / n }));
  const ring = [...[[0, 0], [20_000, 0], [20_000, 40_000], [12_000, 40_000], [12_000, 35_000], [8_000, 35_000], [8_000, 40_000], [0, 40_000]].map(([x = 0, y = 0]) => ({ x, y })), ...curve];
  const plan = build(slab("deck", [0, 0], [10_000, 10_000]), room("rm", [1_000, 1_000], [7_000, 7_000])), { deck, L1, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest, L1 };
  for (let i = 0; i < 40; i++) {
    const levelId = i ? `F${i}` : "L1", outline = i ? ring : ring.with(4, {} as Vec2);
    els[levelId] = { ...L1, id: levelId, name: levelId, elevationMm: 4_000 * i };
    els[`deck${i}`] = Object.assign({ ...deck }, { id: `deck${i}`, outline, partition: { ...deck?.partition, level: levelId }, placement: { ...(deck as Slab).placement, levelId, outline } });
  }
  const start = performance.now(), total = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(5_000);
  expect(total).toBe(360_705.6);
}, 60_000);

it("takes no long time over a damaged slab with walls along a deep zigzag and the same slab above", () => {
  const n = 416, ring = [...box([0, 0], [10_000, 10_000]), ...Array.from({ length: n - 1 }, (_, i) => ({ x: (i % 2) * 2_500, y: (10_000 * (n - i - 1)) / n }))];
  const plan = build(slab("low", [0, 0], [5_000, 5_000]), slab("high", [0, 0], [5_000, 5_000], { offsetMm: 3_500 }), wall("w", { x: 0, y: 0 }, { x: 5_000, y: 0 }, 3_500)), { low, high, w, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  for (const [el, outline] of [[low, ring.with(5, {} as Vec2)], [high, ring]] as const) els[`${el?.id}`] = Object.assign({ ...el }, { outline, placement: { ...(el as Slab).placement, outline } });
  // Each wall skips a few corners of the edge, so they lie in each other's thickness. One crosses the building.
  const posts = Array.from({ length: 154 }, (_, i) => ring[Math.floor((i * ring.length) / 154)] as Vec2);
  posts.forEach((start, i) => {
    const end = posts[(i + 1) % posts.length] as Vec2;
    els[`w${i}`] = Object.assign({ ...w }, { id: `w${i}`, start, end, placement: { ...(w as unknown as Slab).placement, start, end } });
  });
  const start = performance.now();
  expect(withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt)).toBe(0);
  expect(performance.now() - start).toBeLessThan(5_000);
}, 60_000);

it("takes no long time over a slab with 1,250 slots of different depths that lost a corner", () => {
  const n = 1_250, wide = n * 40, shell = box([0, 0], [wide, 5_000]);
  const slots = Array.from({ length: n }, (_, i) => 40 * (n - 1 - i)).flatMap((x) => [[30, 5_000], [30, 3_000 + x / 100], [10, 3_000 + x / 100], [10, 5_000]].map(([dx = 0, y = 0]) => ({ x: x + dx, y })));
  const ring = [...shell.slice(0, 3), ...slots, { x: 0, y: 5_000 }, { x: 0, y: 2_000 }, {}, { x: 0, y: 1_900 }];
  const model = bothStoredAs(build(slab("floor", [0, 0], [wide, 5_000]), slab("deck", [0, 0], [wide, 5_000], { levelId: "L2" }), ...shell.map((p, i) => wall(`w${i}`, p, shell[(i + 1) % 4] ?? p, 3_500))), "floor", ring);
  const start = performance.now();
  expect(withPackSet(SET, () => evaluateSiteStatistics(model).totalGfaSqFt)).toBe(0);
  expect(performance.now() - start).toBeLessThan(15_000);
}, 90_000);

it("takes no long time over 25 detailed curved rooms with their own spaces in one that lost a corner", () => {
  const n = 1_000, edge = (k: number): Vec2[] => Array.from({ length: n + 1 }, (_, i) => ({ x: 7_000 + 2_000 * k + (50_000 * i) / n + 3_000 * Math.sin((Math.PI * i) / n), y: 3_000 - 2_000 * k + (50_000 * i) / n }));
  const plan = build({ type: "create_level", levelId: "B", name: "Basement", elevationMm: -800 } as Command, slab("pit", [4_000, 0], [7_400, 4_800], { levelId: "B" }), slab("deck", [0, 0], [5_000, 6_000], { offsetMm: 500 }),
    { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box([6_000, -60_000], [120_000, 55_000]) }] } as Command, room("rm", [6_500, 3_000], [8_000, 6_000]), { type: "make_spaces_from_rooms", roomIds: [asElementId("rm")] } as Command);
  const { rm, "space:rm": own, ...rest } = withBounds(plan, "sp", box([6_000, -60_000], [120_000, 55_000]).with(0, {} as Vec2)).elements, els: Record<string, unknown> = { ...rest };
  for (let k = 0; k < 25; k++) {
    const outline = [...edge(k), ...edge(k + 1).reverse()].reverse();
    els[`rm${k}`] = Object.assign({ ...rm }, { id: `rm${k}`, areaSqM: 0, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 300 } });
    els[`own${k}`] = Object.assign({ ...own }, { id: `own${k}`, bounds: { kind: "rooms", roomIds: [`rm${k}`] } });
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found).toBe(498.6);
}, 90_000);

it("takes no long time over a detailed curved floor beside detailed rooms and a slab with no outline", () => {
  const n = 10_000, edge = (x: number): Vec2[] => Array.from({ length: n + 1 }, (_, i) => ({ x: x - 20_000 + (50_000 * i) / n + 3_000 * Math.sin((Math.PI * i) / n), y: (50_000 * i) / n })), band = (x: number): Vec2[] => [...edge(x), ...edge(x + 3_000).reverse()].reverse();
  const plan = build(slab("a", [0, 0], [5_000, 5_000]), slab("b", [7_000, 0], [9_000, 5_000]), room("r", [5_000, 0], [7_000, 5_000])), { r, a, b, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  for (const [el, outline] of [[a, band(0)], [b, []]] as const) els[`${el?.id}`] = Object.assign({ ...el }, { outline, placement: { ...(el as Slab).placement, outline } });
  for (let k = 1; k <= 4; k++) els[`r${k}`] = Object.assign({ ...r }, { id: `r${k}`, outline: band(4_000 * k), areaSqM: 150 });
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(8_000);
  expect(found).toBe(1_614.6);
}, 90_000);

it("takes no long time over hundreds of pads of different sizes beside four damaged slabs", () => {
  const n = 140, plan = build(room("rm", [-59_500, 0], [-58_000, 3_000]), slab("p", [0, 0], [500, 500])), { p, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  const put = (id: string, outline: readonly Vec2[]): void => { els[id] = Object.assign({ ...p }, { id, outline, placement: { ...(p as Slab).placement, outline } }); };
  for (let k = 0; k < 4; k++) put(`host${k}`, [{ x: -55_000, y: k * 800 }, { x: 800 * n - 55_000, y: k * 800 }]);
  for (let i = 0; i < 6 * n; i++) { const x = 800 * (i % n) - 55_000, y = 800 * Math.floor(i / n) - 700; put(`pad${i}`, box([x, y], [x + 350 + i / 3, y + 460])); }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(8_000);
  expect(found).toBe(2_037.3);
}, 90_000);

it("takes no longer than it has to over many detailed buildings without damage", () => {
  const n = 400, curve = (x: number, wide: number) => [...box([x, 0], [x + wide, 5_000]), ...Array.from({ length: n - 1 }, (_, i) => ({ x: x - 500 * Math.sin((Math.PI * (n - i - 1)) / n), y: (5_000 * (n - i - 1)) / n }))];
  const plan = build(slab("a", [0, 0], [5_000, 5_000]), room("r", [0, 0], [5_000, 5_000])), { a, r, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  // The small room shows each slab in use, so its curved one isn't looked at.
  for (const kind of ["slab", "small", "large"]) for (let i = 0; i < 30; i++) {
    const x = i * 9_000, outline = kind === "slab" ? curve(x, 7_000) : kind === "small" ? box([x + 5_100, 100], [x + 6_900, 4_900]) : curve(x, 5_000);
    els[kind + i] = kind === "slab" ? { ...a, id: kind + i, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } } : { ...r, id: kind + i, number: kind + i, outline };
  }
  const start = performance.now();
  withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }));
  expect(performance.now() - start).toBeLessThan(1_500);
});

it("takes no long time over a slab and a room with the same detailed curve", () => {
  const n = 800, curve = Array.from({ length: n - 1 }, (_, i) => ({ x: -500 * Math.sin((Math.PI * (n - i - 1)) / n), y: (4_000 * (n - i - 1)) / n }));
  const plan = bothStoredAs(build(slab("low", [0, 0], [4_000, 4_000]), slab("deck", [0, 0], [4_000, 4_000], { levelId: "L2" }), room("rm", [0, 0], [10_000, 10_000])), "low", [...box([0, 0], [4_000, 4_000]), ...curve]);
  const outline = [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, {}, { x: 5_000, y: 5_000 }, { x: 5_000, y: 10_000 }, { x: 0, y: 10_000 }, ...curve];
  const start = performance.now();
  expect(withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: Object.assign({ ...plan.elements }, { rm: { ...plan.elements["rm"], outline } }) }).totalGfaSqFt)).toBe(185.9);
  expect(performance.now() - start).toBeLessThan(4_000);
});

describe("a deck over a slab that lost a corner", () => {
  const P = SITE_LAYOUT_PARAM, shops = [0, 1, 2, 3].map((i) => slab(`shop${i}`, [-15_000 + 3_000 * i, -4_500], [-12_000 + 3_000 * i, 9_000]));
  const lot = (far: number) => withBounds(build(
    { type: "set_element_values", elementIds: [asElementId("lot")], values: { [P.maxFar]: far, [P.maxImperviousPct]: 100 * (far + 62.5 / 450), [P.minOpenSpacePct]: 100 * (1 - far - 62.5 / 450), [P.parkingRatioPer1000Sf]: 2.6, [P.requiredLoadingSpaces]: 0 } },
    ...shops, slab("low", [0, 0], [5_000, 5_000]), slab("deck", [4_000, 4_000], [10_000, 10_000], { offsetMm: 3_000 }),
    zone("bay", SITE_LAYOUT_CLASS.parkingBay, [0, -5_000], [12_500, 0]), { type: "set_element_values", elementIds: [asElementId("bay")], values: { [P.stallCount]: 5, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 } },
  ), "lot", box([-16_000, -5_000], [14_000, 10_000]));
  const lost = (model: ModelState) => bothStoredAs(model, "low", box([0, 0], [5_000, 5_000]).with(2, {} as Vec2));

  it("counts the area it must have had to reach the deck", () => {
    // The shops are 162 m2. The slab is 12.5 m2 without its corner, and over 20 m2 if it reaches the deck.
    expect(outcome(lot(181.5 / 450), false).found).toMatch(/^FAR, impervious, open space, parking/);
    expect(outcome(lost(lot(181.5 / 450)), false).found).toMatch(/^FAR, impervious, open space, parking/);
  });

  it("leaves the limits open when that is small enough", () => {
    const near = bothStoredAs(lot(184 / 450), "low", [...box([0, 0], [5_000, 5_000]).slice(0, 2), { x: 4_330, y: 4_330 }, { x: 0, y: 5_000 }]);
    expect(outcome(near, false).found).not.toMatch(/FAR|impervious|open space/);
    expect(outcome(lost(near), false).found).not.toMatch(/FAR|impervious|open space/);
  });
});

it("says that the areas can also be too large when the unmeasured slab may be under a deck", () => {
  const plan = smallLot(slab("low", [0, 0], [5_000, 5_000]), slab("deck", [4_000, 4_000], [14_000, 9_000], { offsetMm: 4_000 }));
  const said = (model: ModelState): string => {
    const done = runPackCalc(SET, { calc: "civil.site_statistics", inputs: {}, model });
    return done.ok ? done.run.issues.map((i) => i.message).join("\n") : done.reason;
  };
  expect(said(bothStoredAs(plan, "low", box([0, 0], [5_000, 5_000]).with(2, {} as Vec2)))).toContain('The areas may leave out slab "low", because its outline is damaged. The totals may be short, or too large:');
  expect(said(outlineLost(smallLot(slab("low", [0, 0], [5_000, 5_000])), "low"))).toContain("The totals may be short. Redraw");
});

it("gives no required number of stalls while the floor area isn't certain", () => {
  const P = SITE_LAYOUT_PARAM, plan = build({ type: "set_element_values", elementIds: [asElementId("lot")], values: { [P.parkingRatioPer1000Sf]: 3 } },
    slab("low", [0, 0], [5_000, 5_000]), slab("deck", [0, 0], [10_000, 5_000], { levelId: "L2" }), room("rm", [500, 500], [4_500, 4_500]));
  const rm = plan.elements["rm"], lost = { ...plan, elements: Object.assign({ ...plan.elements }, { rm: { ...rm, outline: [{ x: 500, y: 500 }, {}, {}, {}] } }) };
  const bays = build(zone("bay", SITE_LAYOUT_CLASS.parkingBay, [12_000, 0], [22_000, 5_000]), { type: "set_element_values", elementIds: [asElementId("bay")], values: { [P.stallCount]: 3, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 } });
  const required = (model: ModelState) => withPackSet(SET, () => evaluateCivilSiteStatisticsForm(model, { kind: "civil_site_statistics", template: CIVIL_SITE_STATISTICS_TEMPLATE })).grid.rows.find((row) => row.some((cell) => cell.includes("Parking Stalls")))?.join(" | ");
  const lint = (model: ModelState) => runPackLint(model, SET).filter((f) => f.rule === "civil.parking_ada_compliance").map((f) => f.message).join();
  expect(required(plan)).toContain(">= 1 (");
  expect(lint(plan)).toContain("total 0/1");
  expect(required(lost)).toContain("Not certain (");
  // Also when there are enough stalls for the largest area, and then the damaged room is named.
  const enough = { ...lost, elements: Object.assign({ ...lost.elements }, { bay: bays.elements["bay"] }) };
  expect(required(enough)).toMatch(/Not certain \(.*PASS/);
  expect(withPackSet(SET, () => evaluateSiteStatistics(enough)).doubtCauses).toMatchObject([{ id: "rm" }]);
  expect(lint(lost)).toContain("total 0, required count not certain");
});

it("takes no long time over a tower with openings under many roof panels that lost a corner", () => {
  const plan = build(slab("s", [0, 0], [1_000, 1_000]), room("r", [5_000, 5_000], [12_000, 12_000])), { s, r, L1, L2: _, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  const add = (id: string, level: string, outline: Vec2[], holes: Vec2[][] = []) => {
    els[id] = { ...s, id, outline, partition: { level }, placement: { kind: "area", levelId: level, outline, holes, offsetMm: 0, vertical: "top" } };
  };
  const shafts = Array.from({ length: 72 }, (_, j) => Array.from({ length: 32 }, (_, k) => ({ x: -11_200 + 500 * (j % 8) + 100 * Math.cos((Math.PI * k) / 16), y: 2_000 + 500 * Math.floor(j / 8) + 100 * Math.sin((Math.PI * k) / 16) })));
  for (let i = 0; i <= 40; i++) {
    els[`F${i}`] = { ...L1, id: `F${i}`, name: `F${i}`, elevationMm: i * 3_600 };
    if (i === 40) break;
    els[`room${i}`] = { ...r, id: `room${i}`, number: `room${i}`, partition: { level: `F${i}` }, levelId: `F${i}` };
    add(`floor${i}`, `F${i}`, box([-24_000, -24_000], [24_000, 24_000]), shafts);
  }
  for (let i = 0; i < 640; i++) {
    const x = -24_000 + (i % 40) * 1_200, y = -24_000 + Math.floor(i / 40) * 3_000, outline = box([x, y], [x + 1_199, y + 2_999]);
    add(`panel${i}`, "F40", i < 600 ? outline : outline.with(3, {} as Vec2));
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found).toBe(992_002);
}, 90_000);

it.each([["walls", 600, 600, 104_883.5], ["low partitions", 3_200, 2, 559_378.9]])("takes no long time over open bays between %s that only damaged rooms show in use", (_, n, tall, floorSqFt) => {
  const plan = build(slab("s", [0, 0], [3_000, 6_000]), room("r", [0, 0], [3_000, 6_000]), wall("w", { x: 0, y: 0 }, { x: 0, y: 6_000 }, 3_000)), { s, r, w, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  for (let i = 0; i < n; i++) {
    const x = (i % 100) * 3_000, y = Math.floor(i / 100) * 12_000, outline = box([x + 100, y + 100], [x + 2_900, y + 5_900]);
    els[`slab${i}`] = { ...s, id: `slab${i}`, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } };
    els[`room${i}`] = { ...r, id: `room${i}`, number: `room${i}`, outline: outline.with(3, {} as Vec2) };
    for (const [id, start, end] of [["side", { x, y }, { x, y: y + 6_000 }], ["back", { x, y: y + 6_000 }, { x: x + 3_000, y: y + 6_000 }]] as const) els[id + i] = { ...w, id: id + i, height: i < tall ? 3_000 : 1_200, start, end, placement: { kind: "line", levelId: "L1", start, end, startOffsetMm: 0, endOffsetMm: 0 } };
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found).toBe(floorSqFt);
}, 90_000);

it("takes no long time over a podium under a tower whose floors lost their outlines but not their placements", () => {
  const plan = build(slab("s", [0, 0], [1_000, 1_000]), room("r", [5_000, 5_000], [12_000, 12_000])), { s, r, L1, L2: _, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  const shafts = Array.from({ length: 72 }, (_, j) => Array.from({ length: 32 }, (_, k) => ({ x: -11_200 + 500 * (j % 8) + 100 * Math.cos((Math.PI * k) / 16), y: 2_000 + 500 * Math.floor(j / 8) + 100 * Math.sin((Math.PI * k) / 16) })));
  const add = (id: string, level: string, outline: Vec2[], isLost = false) => {
    els[id] = { ...s, id, outline: isLost ? [] : outline, partition: { level }, placement: { kind: "area", levelId: level, outline, holes: isLost ? shafts : [], offsetMm: 0, vertical: "top" } };
  };
  for (let i = 0; i < 42; i++) {
    els[`F${i}`] = { ...L1, id: `F${i}`, name: `F${i}`, elevationMm: i * 3_600 };
    if (i !== 1) add(`floor${i}`, `F${i}`, box([-24_000, -24_000], [24_000, 24_000]), i > 1);
  }
  els["room"] = { ...r, id: "room", number: "room", partition: { level: "F0" }, levelId: "F0" };
  for (let i = 0; i < 320; i++) {
    const x = -24_000 + (i % 40) * 1_200, y = -24_000 + Math.floor(i / 40) * 6_000;
    add(`panel${i}`, "F1", box([x, y], [x + 1_199, y + 5_999]));
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found).toBe(49_497.9);
}, 90_000);

it("takes no long time over a hotel whose rooms each lie in a damaged space", () => {
  const plan = build(slab("deck", [0, 0], [5_000, 6_000], { offsetMm: 500 }), { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box([6_000, 3_000], [11_500, 7_000]) }] } as Command,
    room("rm", [6_500, 3_000], [8_000, 6_000]), { type: "make_spaces_from_rooms", roomIds: [asElementId("rm")] } as Command);
  const { deck, sp, rm, "space:rm": own, L2, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  // A floor partly over a sunken one. Whether it's a roof there isn't known, as a damaged space beside it may use it.
  els["sp"] = { ...sp, bounds: { kind: "outline", outline: box([6_000, 3_000], [11_500, 7_000]).with(0, {} as Vec2) } };
  els["B"] = { ...L2, id: "B", name: "B", elevationMm: -800 };
  for (const [id, levelId, outline, offsetMm] of [["pit", "B", box([4_000, 0], [7_400, 4_800]), 0], ["deck", "L1", box([0, 0], [5_000, 6_000]), 500]] as const) els[id] = { ...deck, id, outline, partition: { level: levelId }, placement: { kind: "area", levelId, outline, offsetMm, vertical: "top" } };
  for (let f = 0; f < 54; f++) {
    const level = `F${f}`, floor = box([12_000, -25_000], [52_000, 23_000]);
    els[level] = { ...L2, id: level, name: level, elevationMm: 4_000 + f * 3_600 };
    els[`floor${f}`] = { ...deck, id: `floor${f}`, outline: floor, partition: { level }, placement: { kind: "area", levelId: level, outline: floor, offsetMm: 0, vertical: "top" } };
    for (let i = 0; i < 100; i++) {
      const id = `${f}-${i}`, x = 12_000 + (i % 10) * 4_000, y = -25_000 + Math.floor(i / 10) * 4_000 + Math.floor(i / 20) * 2_000, outline = box([x + 100, y + 100], [x + 3_900, y + 3_900]);
      els[`r${id}`] = { ...rm, id: `r${id}`, number: id, levelId: level, outline, areaSqM: 14.44, partition: { level }, placement: { kind: "area", levelId: level, outline, offsetMm: 0 } };
      els[`o${id}`] = { ...own, id: `o${id}`, number: id, levelId: level, bounds: { kind: "rooms", roomIds: [`r${id}`] } };
      els[`s${id}`] = { ...sp, id: `s${id}`, number: id, levelId: level, bounds: { kind: "outline", outline: box([x, y], [x + 4_000, y + 4_000]).with(0, {} as Vec2) } };
    }
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(8_000);
  expect(found).toBe(1_116_500.8);
}, 90_000);

/** A hall of thousands of floor panels under an add-on's roof with detailed skylights, and a damaged room. Going through all of it takes longer than the limit allows. */
function panelHall(): { readonly set: PackSet; readonly plan: ModelState } {
  const plan = build(slab("s", [0, 0], [1_000, 1_000]), room("r", [0, 0], [4_000, 4_000]), { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box([0, 0], [5_000, 5_000]) }] } as Command,
    room("rm", [0, 0], [50_000, 50_000]), { type: "make_spaces_from_rooms", roomIds: [asElementId("rm")] } as Command);
  const { s, r, sp, rm, "space:rm": own, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest, rm, own }, hall = box([-60_000, -60_000], [60_000, 60_000]);
  const holes = Array.from({ length: 200 }, (_, i) => Array.from({ length: 1_200 }, (_, k) => ({ x: -57_000 + (i % 20) * 6_000 + 2_200 * Math.cos((Math.PI * k) / 600), y: -54_000 + Math.floor(i / 20) * 12_000 - 2_200 * Math.sin((Math.PI * k) / 600) })));
  els["roof"] = { id: "roof", kind: "fixture.canopy", version: 1, authoredRev: {}, outline: hall, holes };
  for (let i = 0; i < 6_400; i++) {
    const x = -60_000 + (i % 80) * 1_500, y = -60_000 + Math.floor(i / 80) * 1_500, outline = box([x, y], [x + 1_499, y + 1_499]);
    els[`s${i}`] = { ...s, id: `s${i}`, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } };
  }
  els["r"] = { ...r, outline: box([-60_000, -60_000], [-58_000, -58_000]).with(0, {} as Vec2) };
  els["sp"] = { ...sp, bounds: { kind: "outline", outline: box([-1_000, -1_000], [51_000, 51_000]).with(2, {} as Vec2) } };
  return { set: withCanopy(() => hall), plan: { ...plan, elements: els as ModelState["elements"] } };
}

it("takes no long time over thousands of floor panels under an add-on's roof with detailed skylights", () => {
  const { set, plan } = panelHall(), start = performance.now(), found = withPackSet(set, () => evaluateSiteStatistics(plan).totalGfaSqFt);
  expect(performance.now() - start).toBeLessThan(8_000);
  expect(found).toBe(154_793.7);
}, 90_000);

it("still tells which rooms and spaces are damaged once the work it does reaches its limit", () => {
  const { set, plan } = panelHall(), found = withPackSet(set, () => buildingSlabs(plan));
  // Every panel is in doubt then. A room in a damaged space may add nothing of its own, so the areas need to know of the space.
  expect(found.inDoubt).toHaveLength(6_400);
  expect(found.damagedRooms?.map(({ el }) => el.id)).toEqual(["r", "sp"]);
}, 90_000);

it("takes no long time over thousands of rooms that were cut short, each of which any of thousands of slabs may have held", () => {
  const plan = build(slab("s", [0, 0], [3_200, 6_000]), room("r", [100, 100], [3_100, 2_900])), { s, r, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  for (let i = 0; i < 1_920; i++) {
    const x = (i % 48) * 3_200, y = Math.floor(i / 48) * 7_500, outline = box([x, y], [x + 3_190, y + 5_990]);
    els[`s${i}`] = { ...s, id: `s${i}`, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } };
    for (const j of [0, 1]) els[`r${i}-${j}`] = { ...r, id: `r${i}-${j}`, number: `r${i}-${j}`, outline: box([x + 100, y + j * 3_000 + 100], [x + 3_100, y + j * 3_000 + 2_900]).slice(0, 2) };
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }, { ...limits, maxFar: 0.5 }));
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found).toMatchObject({ totalGfaSqFt: 394_901.5, passFar: false, scope: { far: false } });
}, 90_000);

const at = (x: number, y: number): Vec2 => ({ x, y });
/** A whole deck or floor on one level, and under it slabs that lost their outline but not their placement. */
const overPlaced = (kind: "booths" | "stepped walls" | "empty rooms"): ModelState => {
  const plan = build(slab("s", [0, 0], [1_200, 6_000]), room("r", [0, 0], [3_500, 3_500]), wall("w", at(0, 0), at(0, 4_000), 3_000)), { s, r, w, L1, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest, L1 };
  const slabAt = (id: string, levelId: string, outline: Vec2[], left = outline): void => { els[id] = { ...s, id, outline: left, partition: { level: levelId }, placement: { kind: "area", levelId, outline, offsetMm: 0, vertical: "top" } }; };
  const wallAt = (id: string, levelId: string, start: Vec2, end: Vec2, offsetMm = 0): void => { els[id] = { ...w, id, start, end, partition: { level: levelId }, placement: { kind: "line", levelId, start, end, startOffsetMm: offsetMm, endOffsetMm: offsetMm } }; };
  const roomAt = (id: string, levelId: string, outline: Vec2[]): void => { els[id] = { ...r, id, number: id, levelId, partition: { level: levelId }, outline }; };
  if (kind === "booths") {
    slabAt("hall", "L1", box([0, 0], [330_000, 550_000]), []);
    slabAt("deck", "L2", box([0, 0], [330_000, 550_000]));
    for (let j = 0; j < 10_000; j++) {
      const x = (j % 100) * 3_300, y = Math.floor(j / 100) * 5_500, [a, b, c, d] = box([x, y], [x + 3_000, y + 3_000]);
      if (a && b && c && d) for (const [q, [from, to]] of ([[a, b], [b, c], [c, d]] as const).entries()) wallAt(`w${j}-${q}`, "L1", from, to);
    }
  } else if (kind === "stepped walls") {
    for (let i = 0; i < 800; i++) for (const levelId of ["L1", "L2"]) {
      const x = -48_000 + (i % 80) * 1_200, y = -30_000 + Math.floor(i / 80) * 6_000, outline = box([x, y], [x + 1_199, y + 5_999]);
      slabAt(`${levelId}-${i}`, levelId, outline, levelId === "L1" ? [] : outline);
    }
    for (let k = 0; k < 40; k++) {
      const levelId = `F${k}`;
      els[levelId] = { ...L1, id: levelId, name: levelId, elevationMm: 8_000 + 3_600 * k };
      slabAt(`floor${k}`, levelId, box([-20_000, -25_000], [20_000, 25_000]));
      roomAt(`room${k}`, levelId, box([0, 0], [3_500, 3_500]));
      for (let j = 0; j < 60; j++) { const x = -20_000 + (j % 10) * 4_000, y = -25_000 + Math.floor(j / 10) * 5_000; wallAt(`w${k}-${j}`, levelId, at(x, y), at(x, y + 4_500), j * 5); }
    }
  } else {
    for (let i = 0; i < 5_000; i++) {
      const x = (i % 71) * 3_200, y = Math.floor(i / 71) * 7_500;
      slabAt(`s${i}`, "L1", box([x, y], [x + 3_190, y + 5_990]));
      for (const j of [0, 1]) roomAt(`r${i}-${j}`, "L1", [at(x + 100, y + 100 + j * 3_000)]);
    }
  }
  return { ...plan, elements: els as ModelState["elements"] };
};
it.each([["booths", 1_953_649.7], ["stepped walls", 923_051], ["empty rooms", 1_028_389.4]] as const)("takes no long time over a very large building with %s", (kind, totalGfaSqFt) => {
  const plan = overPlaced(kind), start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics(plan, limits));
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found.totalGfaSqFt).toBe(totalGfaSqFt);
}, 90_000);

it("takes no long time over a tall office full of parts when its sloped ground slab loses a corner", () => {
  const plan = build(slab("s", [0, 0], [40_000, 40_000]), wall("w", at(0, 0), at(40_000, 0), 3_000)), { s, w, L1, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  const shell = box([0, 0], [40_000, 40_000]), core = box([15_000, 15_000], [25_000, 25_000]);
  for (let i = 0; i <= 80; i++) {
    const levelId = i === 0 ? "L1" : i === 1 ? "L2" : `F${i}`, partition = { level: levelId };
    els[levelId] = { ...L1, id: levelId, name: levelId, elevationMm: i * 3_800 };
    els[`s${i}`] = { ...s, id: `s${i}`, partition, outline: i === 0 ? [...shell.slice(0, 2), null, ...shell.slice(3)] : shell, placement: { kind: "area", levelId, outline: shell, offsetMm: 0, vertical: "top", ...(i === 0 ? { slope: { directionDeg: 0, rise: 0.015 } } : {}) } };
    if (i === 80) break;
    for (const [k, ring] of [shell, core].entries()) for (const [j, start] of ring.entries()) {
      const id = `wall-${i}-${k}-${j}`, end = ring[(j + 1) % 4];
      els[id] = { ...w, id, partition, start, end, placement: { kind: "line", levelId, start, end, startOffsetMm: 0, endOffsetMm: 0 } };
    }
    for (let j = 0; j < 2_300; j++) { const id = `part-${i}-${j}`; els[id] = { kind: "part", id, version: 1, authoredRev: {}, partition, classId: "fixture", levelId, typeId: "fixtureType", mark: id, offsetMm: 0, rotationDeg: 0, values: {}, position: at((j % 50) * 800 + 100, Math.floor(j / 50) * 800 + 100) }; }
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }, limits));
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found.totalGfaSqFt).toBe(1_360_558.3);
}, 90_000);

it("leaves a floor area failure open for a damaged roof, also in a hall with so many panels that not each can be worked out", () => {
  const plan = build(slab("low", [0, 42_000], [10_000, 52_000]), room("rm", [500, 42_500], [9_500, 51_500]), slab("deck", [0, 42_000], [10_000, 52_000], { levelId: "L2" }), slab("roof", [0, 42_000], [10_000, 52_000], { levelId: "L2", offsetMm: 3_000 }));
  const els: Record<string, unknown> = { ...plan.elements };
  for (let j = 0; j < 2_500; j++) { const x = -50_000 + (j % 50) * 2_000, y = -60_000 + Math.floor(j / 50) * 2_000, id = `s${j}`, outline = box([x, y], [x + 2_000, y + 2_000]); els[id] = { ...plan.elements.low, id, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } }; }
  const statsOf = (outline: unknown) => withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: { ...els, roof: { ...plan.elements.roof, role: "roof", outline } } as ModelState["elements"] }, { ...limits, maxFar: 10_150 / 14_400 }));
  const strip = box([0, 42_000], [10_000, 44_000]);
  expect(statsOf(strip)).toMatchObject({ passFar: true, scope: { far: true } });
  // The older placement still covers the deck, so that counts as a floor until the roof is redrawn.
  expect(statsOf([...strip.slice(0, 3), null])).toMatchObject({ passFar: false, scope: { far: false }, unmeasured: [{ id: "roof" }] });
}, 90_000);

it("takes no long time over a round hall with one slab that can be measured and hundreds of sloped roof panels that can't", () => {
  const plan = build(slab("s", [0, 0], [10_000, 10_000]), wall("w", at(0, 0), at(10_000, 0), 3_500)), { s, w, ...rest } = plan.elements;
  const on = (i: number, n: number, share = 1): Vec2 => at(50_000 * share * Math.cos((i * 2 * Math.PI) / n), 50_000 * share * Math.sin((i * 2 * Math.PI) / n));
  const outline = Array.from({ length: 16_384 }, (_, i) => on(i, 16_384)), els: Record<string, unknown> = { ...rest, s: { ...s, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } } };
  for (let i = 0; i < 256; i++) { const start = on(i, 256), end = on(i + 1, 256); els[`w${i}`] = { ...w, id: `w${i}`, start, end, placement: { kind: "line", levelId: "L1", start, end, startOffsetMm: 0, endOffsetMm: 0 } }; }
  for (let i = 0; i < 768; i++) {
    const ring = Math.floor(i / 256), share = 1 - ring * 0.12, left = [on(i % 256, 256, share), on((i + 1) % 256, 256, share)];
    els[`panel${i}`] = { ...s, id: `panel${i}`, partition: { level: "L2" }, outline: left, placement: { kind: "area", levelId: "L2", outline: left, offsetMm: 300 * ring, vertical: "top", slope: { directionDeg: (((i % 256) + 0.5) * 360) / 256 + 180, rise: 0.05 } } };
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }, limits));
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found.totalGfaSqFt).toBe(84_539.6);
}, 90_000);

it("takes no long time over a subdivision with 5,000 lots that each have a setback", () => {
  const plan = build(slab("s", [0, 0], [10_000, 10_000]), zone("limit", SITE_LAYOUT_CLASS.setback, [-1_000, -1_000], [11_000, 11_000])), { s, limit, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  if (limit?.kind !== "zone") throw new Error("no setback");
  for (let i = 0; i < 5_000; i++) {
    const x = (i % 50) * 20_000, y = Math.floor(i / 50) * 30_000, outline = box([x + 4_000, y + 7_000], [x + 16_000, y + 21_000]);
    els[`z${i}`] = { ...limit, id: `z${i}`, name: `z${i}`, bounds: { ...limit.bounds, outline: box([x + 3_000, y + 6_000], [x + 17_000, y + 25_000]) } };
    if (i < 600) els[`s${i}`] = { ...s, id: `s${i}`, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } };
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }, limits));
  expect(performance.now() - start).toBeLessThan(15_000);
  expect(found.setbacks.encroachments).toHaveLength(2_999_400);
}, 90_000);

it("takes no long time over a storage site with thousands of units and detailed easements far away from them", () => {
  const plan = build(slab("s", [10_000, 0], [22_000, 12_000]), slab("pad", [7_000, 3_000], [9_500, 6_000]), room("use", [11_000, 1_000], [20_000, 10_000]), room("r", [30_000, 0], [33_000, 4_000]), zone("ez", SITE_LAYOUT_CLASS.easement, [7_400, 3_500], [9_000, 5_400])), { s, r, ez, use } = plan.elements;
  if (ez?.kind !== "zone" || use?.kind !== "room") throw new Error("no easement or room");
  const els: Record<string, unknown> = { ...plan.elements, use: { ...use, outline: use.outline.slice(0, 2) } };
  for (let j = 0; j < 16_384; j++) {
    const x = 30_000 + 3_200 * (j % 128), y = 4_150 * Math.floor(j / 128) + 4_000 * Math.floor(j / 1_024);
    els[`r${j}`] = { ...r, id: `r${j}`, number: String(j), outline: box([x, y], [x + 3_000, y + 4_000]) };
    if (j % 1_024 === 0) { const outline = box([x, y], [x + 409_600, y + 33_200]); els[`s${j}`] = { ...s, id: `s${j}`, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } }; }
  }
  for (let j = 0; j < 80; j++) {
    const side = Array.from({ length: 2_400 }, (_, i) => at(500_000 + 6_000 * j + 500 * Math.sin(i / 50 + j / 5), 500 * i));
    els[`ez${j}`] = { ...ez, id: `ez${j}`, bounds: { ...ez.bounds, outline: [...side, ...side.toReversed().map(({ x, y }) => at(x + 3_000, y))] } };
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }, limits));
  expect(performance.now() - start).toBeLessThan(8_000);
  expect(found.easements[0]).toMatchObject({ buildingConflictIds: ["pad"], conflictIdsInDoubt: ["pad"], leastConflicts: 0 });
  expect(found).toMatchObject({ totalGfaSqFt: 2_343_637.2, scope: { easements: false } });
}, 90_000);

it("takes no long time over a tower with a drawn space and a linked room for each of its thousands of units", () => {
  const plan = build(slab("s", [10_000, 0], [22_000, 12_000]), slab("pad", [7_000, 3_000], [9_500, 6_000]), room("use", [11_000, 1_000], [20_000, 10_000]), room("r", [30_000, 0], [33_000, 4_000]), { type: "make_spaces_from_rooms", roomIds: [asElementId("r")] }), { r, use, L2, "space:r": own } = plan.elements;
  if (use?.kind !== "room") throw new Error("no room");
  const els: Record<string, unknown> = { ...plan.elements, use: { ...use, outline: use.outline.slice(0, 2) } };
  for (let j = 0; j < 102_400; j++) {
    const x = 30_000 + 3_200 * (j % 100), y = 4_150 * Math.floor((j % 1_600) / 100), level = `F${Math.floor(j / 1_600)}`, id = `r${j}`;
    if (j % 1_600 === 0) els[level] = { ...L2, id: level, name: level, elevationMm: 7_000 + (3_500 * j) / 1_600 };
    els[id] = { ...r, id, number: String(j), outline: box([x, y], [x + 3_000, y + 4_000]), partition: { level }, levelId: level };
    els[`link${j}`] = { ...own, id: `link${j}`, levelId: level, bounds: { kind: "rooms", roomIds: [id] } };
    els[`span${j}`] = { ...own, id: `span${j}`, levelId: level, bounds: { kind: "outline", outline: box([x, 80_000 + y], [x + 3_000, 84_000 + y]) } };
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }, limits));
  expect(performance.now() - start).toBeLessThan(10_000);
  expect(found.totalGfaSqFt).toBe(1_630.7);
}, 90_000);

it("checks a subdivision while it is edited without going over the whole model for each lot", () => withPackSet(SET, () => {
  const plan = build(slab("s", [4_000, 5_000], [14_000, 18_000])), { lot, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest };
  if (lot?.kind !== "zone") throw new Error("no lot");
  for (let i = 0; i < 2_048; i++) {
    const x = (i % 64) * 20_000, y = Math.floor(i / 64) * 30_000;
    els[`lot${i}`] = { ...lot, id: `lot${i}`, name: `lot${i}`, bounds: { ...lot.bounds, outline: box([x, y], [x + 18_000, y + 28_000]) } };
    for (let j = 0; j < 64; j++) { const id = `part-${i}-${j}`; els[id] = { kind: "part", id, version: 1, authoredRev: {}, partition: { level: "L1" }, classId: "fixture", levelId: "L1", typeId: "fixtureType", mark: id, offsetMm: 0, rotationDeg: 0, values: {}, position: at(x + 5_000 + (j % 8) * 1_000, y + 6_500 + Math.floor(j / 8) * 1_000) }; }
  }
  const elements = draftElements(els as ModelState["elements"]);
  if (!elements.s) throw new Error("no slab");
  elements.s = { ...elements.s, version: 2 };
  const start = performance.now();
  runPackLint({ ...plan, elements }, SET, { ids: ["s"] });
  expect(performance.now() - start).toBeLessThan(5_000);
}), 90_000);

it("takes no long time over a hall of panels beside six towers with round floors", () => {
  const plan = build(slab("s", [0, 0], [10_000, 10_000]), room("rm", [500, 500], [9_500, 9_500])), { s, rm, L1, ...rest } = plan.elements, els: Record<string, unknown> = { ...rest, L1 };
  for (let i = 0; i < 2_500; i++) {
    const x = (i % 50) * 2_000, y = Math.floor(i / 50) * 2_000, whole = box([x, y], [x + 2_000, y + 2_000]), outline = i === 0 ? [...whole.slice(0, 3), null] : whole;
    els[`s${i}`] = { ...s, id: `s${i}`, outline, placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "top" } };
  }
  for (let i = 0; i < 240; i++) {
    const tower = Math.floor(i / 40), level = `F${i % 40}`, partition = { level }, x = 162_500 + 100_000 * (tower % 3), y = 52_500 + 100_000 * Math.floor(tower / 3);
    const outline = Array.from({ length: 4_096 }, (_, j) => at(x + 37_550 * Math.cos((j * 2 * Math.PI) / 4_096), y + 37_550 * Math.sin((j * 2 * Math.PI) / 4_096)));
    els[level] = { ...L1, id: level, name: level, elevationMm: 8_000 + 3_500 * (i % 40) };
    els[`tower${i}`] = { ...s, id: `tower${i}`, partition, outline, placement: { kind: "area", levelId: level, outline, offsetMm: 0, vertical: "top" } };
    els[`room${i}`] = { ...rm, id: `room${i}`, partition, outline: box([x - 5_000, y - 5_000], [x + 5_000, y + 5_000]) };
  }
  const start = performance.now(), found = withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: els as ModelState["elements"] }, limits));
  expect(performance.now() - start).toBeLessThan(8_000);
  expect(found.totalGfaSqFt).toBe(11_550_886);
}, 90_000);

it("sees every write to a model that is being edited, however often the totals were asked for", () => withPackSet(SET, () => {
  const plan = build(slab("s", [0, 0], [10_000, 10_000]), slab("t", [20_000, 0], [30_000, 10_000])), elements = draftElements(plan.elements), model = { ...plan, elements }, { s, t } = plan.elements;
  if (s?.kind !== "slab" || t?.kind !== "slab") throw new Error("no slab");
  const gfaOf = () => { const seen = new Set(Array.from({ length: 8 }, () => cachedSiteStats(model).totalGfaSqFt)); return [...seen]; };
  const both = gfaOf(), halved = box([0, 0], [10_000, 5_000]);
  expect(both).toEqual([2_152.8]);
  elements.s = { ...s, outline: halved, placement: { kind: "area", levelId: asElementId("L1"), outline: halved, offsetMm: 0, vertical: "top" } };
  expect(gfaOf()).toEqual([1_614.6]);
  Reflect.deleteProperty(elements, "t");
  expect(gfaOf()).toEqual([538.2]);
  elements.t = t;
  elements.s = s;
  expect(gfaOf()).toEqual(both);
}));

it("doesn't take two levels that are no real values for the same one", () => {
  const plan = build(room("r", [1_000, 1_000], [4_000, 4_000]), { type: "make_spaces_from_rooms", roomIds: [asElementId("r")] }), { "space:r": own } = plan.elements;
  const statsOn = (levelId: unknown) => withPackSet(SET, () => evaluateSiteStatistics({ ...plan, elements: { ...plan.elements, "space:r": { ...own, levelId }, span: { ...own, id: "span", levelId, bounds: { kind: "outline", outline: box([0, 0], [5_000, 5_000]) } } } as unknown as ModelState["elements"] }, limits));
  expect(statsOn("L1").totalGfaSqFt).toBe(269.1);
  expect(statsOn(NaN).totalGfaSqFt).toBe(366);
});
