/**
 * @jest-environment node
 *
 * A slab whose stored outline lost a corner is never sound. The site calculation gives what it gave before and names
 * the slab, so nothing passes. No truck path passes either, and it keeps the conflicts it had. The model is synthetic.
 */
import { DEFAULT_SETTINGS, asElementId, commandSchema, executeCommand, withUpgradePolicy, type Command, type ElementId, type ModelState, type Primitive, type Revision, type Slab, type Vec2, type ViewElement } from "@permitzip/bim-kernel";
import { PackSet, runPackCalc, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { CIVIL_PACK, CIVIL_SITE_GRAPHICS_ROW, CIVIL_SITE_STATISTICS_TEMPLATE, CREATE_FEATURE_LINE, SITE_LAYOUT_CLASS, SITE_LAYOUT_PARAM, evaluateCivilSiteStatisticsForm, evaluateSiteStatistics, solveVehicleSweptPath, DESIGN_VEHICLES } from "../src";
import { buildingSlabs } from "../src/building-floors";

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
function withBounds(model: ModelState, id: string, outline: Vec2[]): ModelState {
  const el = model.elements[id];
  if (el?.kind !== "zone" && el?.kind !== "space") throw new Error(`no zone or space ${id}`);
  return { ...model, elements: Object.assign({ ...model.elements }, { [id]: { ...el, bounds: { ...el.bounds, outline } } }) };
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
const damagedAs = (model: ModelState, id: string, how: keyof typeof DAMAGE) => store(model, id, (el) => {
  const outline = DAMAGE[how](el.outline);
  return { outline, placement: { ...el.placement, outline } };
});

const EVERY = "FAR, impervious, open space, parking, loading, ADA, setback, easement, check: total, check: ADA, check: loading, check: setback, check: easement";
const FAILS = "INFO, INFO, FAIL, FAIL, FAIL, FAIL, FAIL, FAIL, INFO";
const PASSES = "INFO, INFO, PASS, PASS, PASS, PASS, PASS, PASS, INFO";
/** Failures the sound part of the building proves alone, and the form rows on the lot that breaks every limit. On the lot within the limits, damage to a building slab leaves nothing passed but the accessible stalls. */
const UNSURE = "INFO, INFO, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, CHECK SCOPE, PASS, CHECK SCOPE, INFO";
const LOST = ["two corners", "an empty list"] as const;
const MAIN: readonly (readonly [string, readonly (keyof typeof DAMAGE)[], string, string, string, string])[] = [
  ["roof", ["one corner lost", ...LOST], EVERY, FAILS, "", PASSES],
  ["landing", ["one corner lost", ...LOST], EVERY, FAILS, "totals", UNSURE],
  ["stoop", ["one corner lost", ...LOST], EVERY, FAILS, "totals", UNSURE],
  // The floor above may be the roof of the one that lost its shape, so it doesn't count toward the floor area.
  ["floor", ["one corner lost"], `${EVERY.replace("FAR, ", "")}, totals`, FAILS.replace("FAIL", "CHECK SCOPE"), "totals", UNSURE],
  // With no shape left for it, the shed beside it may be its door pad, which no easement stops.
  ["floor", LOST, "impervious, open space, parking, loading, ADA, totals, check: total, check: ADA, check: loading", "INFO, INFO, CHECK SCOPE, FAIL, FAIL, FAIL, FAIL, CHECK SCOPE, INFO", "totals", UNSURE],
  ["upper", ["one corner lost", ...LOST], EVERY, FAILS, "totals", UNSURE],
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
])("shows what the sound part breaks alone when %s", (name, make) => {
  expect(outcome(make(), false).found).toBe(name.includes("hole") ? "FAR, impervious, open space, parking, loading, unread" : "loading, totals, unread");
});

it.each(["one corner lost", "two corners", "an empty list"] as const)("does not count a roof as evidence of a zoning failure after %s on the floor below", (how) => {
  const P = SITE_LAYOUT_PARAM;
  const set = (id: string, values: Record<string, number>): Command => ({ type: "set_element_values", elementIds: [id], values });
  const sound = withBounds(build(slab("ground", [0, 0], [5_000, 5_000]), slab("deck", [4_000, 4_000], [14_000, 9_000], { offsetMm: 4_000 }),
    zone("bay", SITE_LAYOUT_CLASS.parkingBay, [-4_000, -4_000], [-1_000, 1_000]), set("bay", { [P.stallCount]: 1, [P.adaStallCount]: 1, [P.adaVanStallCount]: 1 }),
    set("lot", { [P.maxFar]: 0.08, [P.maxImperviousPct]: 12, [P.minOpenSpacePct]: 88, [P.parkingRatioPer1000Sf]: 3, [P.requiredLoadingSpaces]: 0 })), "lot", box([-5_000, -5_000], [25_000, 10_000]));
  expect(outcome(sound).form).toBe("INFO, INFO, PASS, PASS, PASS, PASS, PASS, CHECK SCOPE, INFO");
  // Its remaining corners do not reach under the deck, which then looks like a floor.
  const damaged = how === "one corner lost"
    ? bothStoredAs(sound, "ground", box([0, 0], [5_000, 5_000]).map((p, i) => (i === 2 ? null : p)) as Vec2[])
    : damagedAs(sound, "ground", how);
  expect(areas(damaged)).toMatchObject({ floor: 0, pass: false, unread: ["ground"] });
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
  const space = (levelId: string) => ({ type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId, outline: box([1_000, 1_000], [9_000, 4_000]) }] }) as Command;
  const lot = (levelId: string) => damagedAs(smallLot(FLOOR, slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), space(levelId)), "floor", "an empty list");
  expect(outcome(lot("L2"), false).found).toContain("FAR");
  // A space below shows that the lost slab may be in use, which makes the upper one a roof.
  expect(outcome(lot("L1"), false).found).toBe("loading, totals, unread");
});

it("still fails a limit when nothing is in use at the height of a slab with no corners", () => {
  const space = { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L2", outline: box([12_000, 0], [15_000, 3_000]) }] } as Command;
  const lot = smallLot(FLOOR, slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), slab("lost", [0, 0], [10_000, 5_000]), space);
  expect(outcome(damagedAs(lot, "lost", "an empty list"), false).found).toContain("FAR");
});

/** The smallLot with limits between what the sound building measures and what it would with a roof deck counted. */
const between = (lot: ModelState, values: Record<string, number>): ModelState => {
  const parcel = lot.elements[asElementId("lot")];
  if (parcel?.kind !== "zone") throw new Error("Missing parcel");
  return { ...lot, elements: { ...lot.elements, lot: { ...parcel, values: { ...parcel.values, ...values } } } };
};
const LIMIT_NAMES = ["FAR", "impervious", "open space", "parking"] as const;

it("fails no limit for a raised deck over a pad that lost a corner", () => {
  // The pad's sound corners don't reach under the deck, and it is still sorted as a pad.
  const sound = between(smallLot(FLOOR, room("rm", [0, 0], [10_000, 5_000]), slab("pad", [10_100, 0], [12_100, 2_000]), slab("deck", [11_500, 1_500], [16_500, 6_500], { offsetMm: 4_000 })),
    { [SITE_LAYOUT_PARAM.maxFar]: 0.13, [SITE_LAYOUT_PARAM.maxImperviousPct]: 14, [SITE_LAYOUT_PARAM.minOpenSpacePct]: 86, [SITE_LAYOUT_PARAM.parkingRatioPer1000Sf]: 0, [SITE_LAYOUT_PARAM.requiredLoadingSpaces]: 0 });
  const damaged = bothStoredAs(sound, "pad", box([10_100, 0], [12_100, 2_000]).map((p, i) => (i === 2 ? null : p)));
  expect(areas(sound)).toMatchObject({ floor: 50 });
  expect(areas(damaged)).toMatchObject({ floor: 50, pass: false, unread: ["pad"] });
  for (const lot of [sound, damaged]) for (const name of LIMIT_NAMES) expect(outcome(lot, false).found.split(", ")).not.toContain(name);
});

it.each(["one corner lost", "two corners", "an empty list"] as const)("fails no limit for a slab over a basement stored with %s", (how) => {
  const basement = { type: "create_level", levelId: "B1", name: "Basement", elevationMm: -3000 } as Command;
  const below = { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "B1", outline: box([10_000, 0], [13_000, 3_000]) }] } as Command;
  const lot = (min: Pt, max: Pt) => between(smallLot(basement, FLOOR, room("rm", [0, 0], [10_000, 5_000]), slab("cellar", [10_000, 0], [18_000, 5_000], { levelId: "B1" }), below, slab("cover", min, max)),
  { [SITE_LAYOUT_PARAM.maxFar]: 0.21, [SITE_LAYOUT_PARAM.maxImperviousPct]: 11.5, [SITE_LAYOUT_PARAM.minOpenSpacePct]: 88.5, [SITE_LAYOUT_PARAM.parkingRatioPer1000Sf]: 0, [SITE_LAYOUT_PARAM.requiredLoadingSpaces]: 0 });
  // A small slab beside the floor would count as a pad, and a large one as a floor.
  for (const [min, max] of [[[10_100, 0], [12_100, 2_000]], [[10_100, 0], [17_900, 5_000]]] as const) {
    const sound = lot(min, max);
    for (const model of [sound, damagedAs(sound, "cellar", how)]) for (const name of LIMIT_NAMES) expect(outcome(model, false).found.split(", ")).not.toContain(name);
  }
});

it("doesn't trust the height of a slab that lost both its outline and its offset", () => {
  const sound = between(smallLot(slab("ground", [0, 0], [5_000, 5_000], { levelId: "L2", offsetMm: -4_000 }), slab("deck", [0, 0], [10_000, 5_000], { offsetMm: 4_000 })), { [SITE_LAYOUT_PARAM.maxFar]: 0.08 });
  expect(outcome(sound, false).found).not.toContain("FAR");
  const damaged = store(sound, "ground", (el) => ({ outline: [], placement: { ...el.placement, outline: [], offsetMm: null } }));
  expect(outcome(damaged, false).found).not.toContain("FAR");
});

it("passes and fails no limit when the space that shows an upper floor has no outline", () => {
  const space = (spaceId: string, levelId: string) => ({ type: "create_space", spaces: [{ spaceId, number: spaceId, name: spaceId, levelId, outline: box([0, 0], [10_000, 5_000]) }] }) as Command;
  const lot = between(smallLot(FLOOR, slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" }), space("sp", "L2"), space("gr", "L1")), { [SITE_LAYOUT_PARAM.maxFar]: 0.15 });
  expect(outcome(lot, false).found).toContain("FAR");
  // Without the upper floor it is within the limit.
  const { upper: _upper, sp: _sp, ...ground } = lot.elements;
  expect(outcome({ ...lot, elements: ground }, false).found).not.toContain("FAR");
  const unreadable = withBounds(lot, "sp", null as never);
  // The ground floor has a space of its own, so what it proves stays.
  expect(outcome(unreadable, false).found).toBe("impervious, open space, parking, loading, totals, unread");
  expect(areas(unreadable)).toMatchObject({ pass: false, unread: ["sp"] });
});

it.each([
  ["space without an outline", "sp", () => ({ bounds: { kind: "outline", outline: null } })],
  ["space with two corners", "sp", () => ({ bounds: { kind: "outline", outline: box([1_000, 1_000], [9_000, 4_000]).slice(0, 2) } })],
  ["space with an unreadable level", "sp", () => ({ levelId: 1 })],
  ["wall without ends", "wall", () => ({ start: null, end: null })],
] as const)("doesn't count a roof when a %s was the only sign of use below", (_name, id, damage) => {
  const use = id === "sp" ? { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S", levelId: "L1", outline: box([1_000, 1_000], [9_000, 4_000]) }] } as Command
    : { type: "create_element", elementId: "wall", levelId: "L1", kind: "wall", placement: { kind: "line", start: { x: 1_000, y: 2_500 }, end: { x: 9_000, y: 2_500 } }, size: { heightMm: 3_000, thicknessMm: 200 } } as Command;
  const sound = between(smallLot(FLOOR, slab("roof", [0, 0], [10_000, 5_000], { levelId: "L2" }), use), { [SITE_LAYOUT_PARAM.maxFar]: 0.15 });
  expect(outcome(sound, false).found).not.toContain("FAR");
  const element = sound.elements[id];
  if (!element) throw new Error("Missing record");
  const damaged = { ...sound, elements: { ...sound.elements, [id]: { ...element, ...damage() } } } as ModelState;
  expect(areas(damaged)).toMatchObject({ pass: false, unread: [id] });
  expect(outcome(damaged, false).found).not.toContain("FAR");
});

it("reads two sound floors under a slab with no corners and an unreadable level", () => {
  const lot = smallLot(slab("a", [0, 0], [5_000, 5_000]), slab("b", [12_000, 0], [17_000, 5_000]), room("rm", [12_000, 0], [17_000, 5_000]), slab("lost", [0, 0], [5_000, 5_000], { offsetMm: 3_000 }));
  const lost = store(lot, "lost", (el) => ({ outline: [], partition: { level: 1 }, placement: { ...el.placement, levelId: undefined } }));
  // The lost slab may lie under the one with no room on it.
  expect(areas(lost)).toMatchObject({ floor: 25, pass: false, unread: ["lost"] });
});

it("does not infer site failures from a sound building outside the parcel", () => {
  const model = smallLot(slab("other", [35_000, 0], [45_000, 5_000]), FLOOR);
  expect(outcome(bothStoredAs(model, "floor", holed(0)), false).found).toBe("totals, unread");
});

describe("a damaged record of any kind beside a sound floor", () => {
  const P = SITE_LAYOUT_PARAM;
  const space = (spaceId: string, levelId: string, outline: Vec2[]) => ({ type: "create_space", spaces: [{ spaceId, number: spaceId, name: spaceId, levelId, outline }] }) as Command;
  const line = (elementId: string, y: number) => wall(elementId, { x: 1_000, y }, { x: 9_000, y }, 3_000);
  const upper = slab("upper", [0, 0], [10_000, 5_000], { levelId: "L2" });
  /** A model as a damaged file holds it, which no command would store. */
  const withRecord = (model: ModelState, id: string, change: object): ModelState => ({ ...model, elements: Object.assign({ ...model.elements }, { [id]: { ...model.elements[id], ...change } }) });
  const warnings = (model: ModelState): string[] => {
    const done = runPackCalc(SET, { calc: "civil.site_statistics", inputs: {}, model });
    if (!done.ok) throw new Error(done.reason);
    return done.run.issues.map((issue) => issue.message);
  };
  const none = { [P.maxImperviousPct]: 90, [P.minOpenSpacePct]: 0, [P.parkingRatioPer1000Sf]: 0, [P.requiredLoadingSpaces]: 0 };

  it("doesn't count a deck that only the lost corner of a space reaches", () => {
    const notched = [[0, 0], [3, 0], [3, 3], [7, 3], [7, 0], [10, 0], [10, 5], [0, 5]].map(([x = 0, y = 0]) => ({ x: x * 1_000, y: y * 1_000 }));
    const lot = between(smallLot(FLOOR, room("rm", [0, 0], [10_000, 5_000]), slab("deck", [4_000, 0], [7_000, 3_000], { levelId: "L2" }), space("sp", "L2", notched)), { [P.maxFar]: 0.12, [P.parkingRatioPer1000Sf]: 0 });
    expect(areas(lot)).toMatchObject({ floor: 50 });
    const damaged = withBounds(lot, "sp", notched.map((p, i) => (i === 2 ? null : p)) as Vec2[]);
    expect(areas(damaged)).toMatchObject({ floor: 50, pass: false, unread: ["sp"] });
    expect(outcome(damaged, false).found).not.toContain("FAR");
  });

  it.each<[string, string, object]>([
    ["level", "upper", { partition: { level: 1 } }],
    ["height", "raised", { placement: { kind: "area", levelId: "L1", outline: box([0, 0], [10_000, 5_000]), offsetMm: "lost" } }],
  ])("adds no area for a slab with an unreadable %s", (_what, id, change) => {
    const lot = smallLot(FLOOR, room("rm", [0, 0], [10_000, 5_000]), id === "upper" ? upper : slab("raised", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }));
    expect(areas(withRecord(lot, id, change))).toMatchObject({ floor: 50, footprint: 50, pass: false, unread: [id] });
  });

  it.each<[string, string, object]>([
    ["room with no outline", "rm", { outline: null }],
    ["space with no bounds", "sp", { bounds: null }],
    ["space with bounds but no outline", "sp", { bounds: { kind: "outline" } }],
    ["wall with no height", "w", { height: null }],
  ])("counts no roof, and passes nothing, when the only sign of use below is a %s", (_what, id, change) => {
    const use = { rm: room("rm", [0, 0], [10_000, 5_000]), sp: space("sp", "L1", box([0, 0], [10_000, 5_000])), w: line("w", 2_500) }[id];
    if (!use) throw new Error("Missing record");
    const lot = between(smallLot(FLOOR, upper, use), { ...none, [P.maxFar]: 0.15 });
    expect(areas(lot)).toMatchObject({ floor: 50 });
    const damaged = withRecord(lot, id, change);
    expect(areas(damaged)).toMatchObject({ floor: 50, pass: false, unread: [id] });
    expect(outcome(damaged, false).found).toBe("totals, unread");
  });

  it("names a damaged wall on the only floor, which still breaks its limits", () => {
    const damaged = withRecord(smallLot(FLOOR, line("w", 2_500)), "w", { start: null });
    expect(areas(damaged)).toMatchObject({ floor: 50, pass: false, unread: ["w"] });
    expect(outcome(damaged, false).found).toBe("FAR, impervious, open space, parking, loading, unread");
    expect(warnings(damaged)).toContainEqual(expect.stringContaining('may leave out wall "w", because it is damaged. The totals may be short. Repair this and run this again.'));
  });

  it.each<[string, Command, string, object]>([
    ["space with no bounds", space("sp", "L1", box([0, 0], [5_000, 5_000])), "sp", { bounds: null }],
    ["room with an unreadable level", room("rm", [0, 0], [5_000, 5_000]), "rm", { partition: { level: 1 } }],
    ["room with a stored area and a lost corner", room("rm", [0, 0], [5_000, 5_000]), "rm", { areaSqM: 50, outline: [null, ...box([0, 0], [5_000, 5_000]).slice(1)] }],
  ])("reads a building without slabs beside a %s", (_what, record, id, change) => {
    const damaged = withRecord(smallLot(room("sound", [12_000, 0], [17_000, 5_000]), record), id, change);
    expect(areas(damaged)).toMatchObject({ floor: 25, pass: false, unread: [id] });
    expect(outcome(damaged, false).found).toBe("loading, totals, unread");
  });

  it("still reports missing loading spaces when the only slab has no outline", () => {
    expect(outcome(damagedAs(smallLot(FLOOR), "floor", "an empty list"), false).found).toBe("loading, totals, unread");
  });

  it("keeps what an occupied ground floor breaks alone, beside a damaged floor above", () => {
    const damaged = damagedAs(smallLot(FLOOR, room("rm", [0, 0], [10_000, 5_000]), upper), "upper", "one corner lost");
    expect(outcome(damaged, false).found).toBe("FAR, impervious, open space, parking, loading, unread");
  });

  it.each(["setback", "easement"] as const)("finds no %s conflict for a raised deck when a space elsewhere is damaged", (what) => {
    const at = what === "setback" ? zone("line", SITE_LAYOUT_CLASS.setback, [-1_000, -1_000], [10_500, 6_000]) : zone("line", SITE_LAYOUT_CLASS.easement, [12_000, -1_000], [14_000, 6_000]);
    const lot = smallLot(FLOOR, slab("deck", [0, 0], [15_000, 5_000], { offsetMm: 4_000 }), space("sp", "L1", box([1_000, 1_000], [3_000, 3_000])), at);
    for (const model of [lot, withBounds(lot, "sp", box([1_000, 1_000], [3_000, 3_000]).slice(0, 2))]) expect(outcome(model).found).not.toContain(what);
    // A ground floor that crosses it still does.
    const wide = smallLot(slab("wide", [0, 0], [15_000, 5_000]), space("sp", "L1", box([1_000, 1_000], [3_000, 3_000])), at);
    expect(outcome(withBounds(wide, "sp", [])).found).toContain(what);
  });

  const AREA = { kind: "area", levelId: "L1", outline: box([0, 0], [10_000, 5_000]), offsetMm: 0 };
  const LINE = { kind: "line", levelId: "L1", start: { x: 1_000, y: 2_500 }, end: { x: 9_000, y: 2_500 }, startOffsetMm: 0, endOffsetMm: 0 };
  /** The same model through the calculation with its warnings and the printed form. */
  const everywhere = (model: ModelState) => {
    const done = runPackCalc(SET, { calc: "civil.site_statistics", inputs: {}, model });
    if (!done.ok) throw new Error(done.reason);
    return outcome(model);
  };

  it.each<[string, Command[], string, object]>([
    ["slab placement that is text", [FLOOR], "floor", { placement: "bad" }],
    ["slab slope that isn't a number", [FLOOR, room("rm", [0, 0], [10_000, 5_000]), slab("raised", [0, 0], [10_000, 5_000], { offsetMm: 4_000 })], "raised", { placement: { kind: "area", levelId: "L1", outline: box([0, 0], [10_000, 5_000]), offsetMm: 4_000, vertical: "top", slope: { directionDeg: 0, rise: "bad" } } }],
    ["space bounds that are text", [space("sp", "L1", box([0, 0], [5_000, 5_000]))], "sp", { bounds: "none" }],
    ["space bounds that are text, beside a floor", [FLOOR, space("sp", "L1", box([0, 0], [5_000, 5_000]))], "sp", { bounds: "none" }],
    ["a drawn space missing its level", [FLOOR, upper, space("sp", "L2", box([0, 0], [10_000, 5_000]))], "sp", { levelId: undefined }],
    ["a room with a record instead of corners", [FLOOR, room("rm", [0, 0], [5_000, 5_000])], "rm", { outline: { length: 0 } }],
    ["space on no level", [FLOOR, upper, space("sp", "L2", box([0, 0], [10_000, 5_000]))], "sp", { levelId: null }],
    ["slab whose placement lost its height", [FLOOR], "floor", { placement: { ...AREA, offsetMm: undefined } }],
    ["wall whose offsets are null", [FLOOR, line("w", 2_500)], "w", { placement: { ...LINE, startOffsetMm: null, endOffsetMm: null } }],
    ["drawn space with no corners", [FLOOR, upper, space("sp", "L2", box([0, 0], [10_000, 5_000]))], "sp", { bounds: { kind: "outline", outline: [] } }],
    ["slab whose partition names no level", [FLOOR], "floor", { partition: {} }],
    ["slab whose placement has no kind", [FLOOR], "floor", { placement: { ...AREA, kind: null } }],
    ["slab whose placement names a level that isn't there", [FLOOR], "floor", { placement: { ...AREA, levelId: "L9" } }],
    ["wall whose offsets are numbers stored as text", [FLOOR, line("w", 2_500)], "w", { placement: { ...LINE, startOffsetMm: "4000", endOffsetMm: "4000" } }],
    ["wall with no thickness", [FLOOR, line("w", 2_500)], "w", { thickness: {} }],
    ["space whose bounds have no kind", [space("sp", "L1", box([0, 0], [5_000, 5_000]))], "sp", { bounds: { kind: null, outline: box([0, 0], [5_000, 5_000]) } }],
    ["space that follows a room with no id", [room("rm", [0, 0], [5_000, 5_000]), { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S" }] } as Command], "sp", { bounds: { kind: "rooms", roomIds: [null] } }],
    ["space on a level that isn't there", [upper, space("sp", "L1", box([0, 0], [5_000, 5_000]))], "sp", { levelId: "L9" }],
  ])("reads, names and never passes a %s", (_what, commands, id, change) => {
    const damaged = withRecord(smallLot(...commands), id, change);
    expect(areas(damaged)).toMatchObject({ pass: false, unread: [id] });
    expect(areas(damaged).floor).toBeLessThanOrEqual(50);
    expect(everywhere(damaged).found).toContain("unread");
  });

  it("does not count a space on a different level from its saved boundary", () => {
    const outline = box([0, 0], [10_000, 5_000]);
    const lot = smallLot(FLOOR, upper, space("sp", "L2", outline));
    const bounded = (levelId: string) => withRecord(lot, "sp", { bounds: { kind: "bounded", levelId, seed: { x: 1000, y: 1000 }, outline, boundary: [] } });
    expect(areas(bounded("L2")).unread).toEqual([]);
    const damaged = bounded("L1");
    expect(areas(damaged)).toMatchObject({ pass: false, unread: ["sp"] });
    expect(everywhere(damaged).found).toContain("unread");
  });

  it("names a room that lost its outline but kept its area", () => {
    const damaged = withRecord(smallLot(room("rm", [0, 0], [5_000, 5_000])), "rm", { outline: undefined });
    expect(areas(damaged)).toMatchObject({ pass: false, unread: ["rm"] });
  });

  it("reads the level of a slab that stores it only in its placement", () => {
    const { elements, ...rest } = smallLot(FLOOR, upper);
    const { partition: _none, ...bare } = elements["upper"] as Slab;
    // The upper floor is no part of the footprint.
    expect(areas({ ...rest, elements: Object.assign({ ...elements }, { upper: bare }) })).toMatchObject({ floor: 100, footprint: 50, unread: [] });
  });

  const placed = (elementId: string, placement: object) => ({ type: "set_element_placement", elementId, placement }) as Command;
  it("reads a slab where it was moved to, and a wall that follows a path", () => {
    const moved = smallLot(FLOOR, slab("up", [0, 0], [10_000, 5_000]), placed("up", { ...AREA, levelId: "L2", vertical: "top" }));
    // The move leaves the first level's name on the slab.
    expect(moved.elements["up"]).toMatchObject({ partition: { level: "Level 1" }, placement: { levelId: "L2" } });
    expect(areas(moved)).toMatchObject({ floor: 100, footprint: 50, unread: [] });
    // Without its placement, only the old level is left, which says nothing of where it went.
    for (const placement of [null, {}, []]) {
      const lost = { ...moved, elements: Object.assign({ ...moved.elements }, { up: { ...moved.elements["up"], placement } }) };
      expect(areas(lost).unread).toEqual(["up"]);
      expect(areas(lost).floor).toBe(50);
    }
    const bent = { kind: "path", levelId: "L1", start: { x: 1_000, y: 2_500 }, segments: [{ kind: "line", to: { x: 9_000, y: 2_500 } }, { kind: "line", to: { x: 9_000, y: 3_500 } }], offsetMm: 0, lateral: "center" };
    expect(areas(smallLot(FLOOR, line("w", 2_500), placed("w", bent)))).toMatchObject({ floor: 50, unread: [] });
  });

  it("proves nothing by a wall whose height is stored as text", () => {
    const lot = between(smallLot(FLOOR, upper, line("w", 2_500)), { ...none, [P.maxFar]: 0.15 });
    expect(outcome(lot, false).found).toBe("");
    expect(outcome(withRecord(lot, "w", { placement: { ...LINE, startOffsetMm: "4000", endOffsetMm: "4000" } }), false).found).toBe("totals, unread");
  });

  it("keeps a ground obstacle when an unused level has no elevation", () => {
    const lot = withRecord(smallLot(FLOOR), "L2", { elevationMm: null });
    expect(truck(lot, [5_000, -12_000], [5_000, 12_000])).toMatchObject({ status: "CONFLICT", hits: ["floor"] });
  });

  it("places a room by its exact level name even if another level has the same normalized name", () => {
    const lot = smallLot({ ...room("rm", [0, 0], [10_000, 5_000]), levelId: "L2" } as Command);
    const changed = withRecord(withRecord(lot, "L2", { name: "Level 01" }), "rm", { partition: { level: "Level 01" } });
    const { L2, ...rest } = changed.elements;
    if (!L2) throw new Error("Missing upstairs level");
    expect(areas({ ...changed, elements: { L2, ...rest } })).toMatchObject({ floor: 50, footprint: 0, unread: [] });
  });

  it("never puts an upstairs room over a door pad by a ground-level alias", () => {
    const lot = smallLot(FLOOR, room("living", [0, 0], [10_000, 5_000]),
      slab("pad", [10_000, 0], [12_000, 2_000]), { ...room("rm", [10_000, 0], [12_000, 2_000]), levelId: "L2" } as Command);
    const changed = withRecord(withRecord(lot, "L2", { name: "Level 01", elevationMm: "bad" }), "rm", { partition: { level: "Level 01" } });
    const damaged = between(changed, { [P.maxFar]: 0.115 });
    expect(areas(damaged).floor).toBe(50);
    expect(outcome(damaged, false).found).not.toContain("FAR");
  });

  it("keeps a setback violation on the ground when an upper level has no name", () => {
    const lot = smallLot(FLOOR, zone("line", SITE_LAYOUT_CLASS.setback, [-200, -200], [8_000, 5_500]));
    expect(outcome(withRecord(lot, "L2", { name: null }), false).found).toContain("setback");
  });

  it("does not turn one surviving room corner into a setback crossing", () => {
    const lot = smallLot(room("rm", [0, 0], [10_000, 5_000]), zone("line", SITE_LAYOUT_CLASS.setback, [-200, -200], [8_000, 5_500]));
    expect(outcome(withRecord(lot, "rm", { outline: [{ x: 10_000, y: 0 }] }), false).found).not.toContain("setback");
  });

  it("does not judge an easement from a sloping deck with a lost corner and an unresolved top", () => {
    const lot = smallLot(FLOOR, room("living", [0, 0], [10_000, 5_000]), slab("deck", [0, 0], [15_000, 5_000]),
      zone("line", SITE_LAYOUT_CLASS.easement, [12_000, -1_000], [14_000, 6_000]));
    const outline = [{ x: 0, y: 0 }, { x: 15_000, y: 0 }, { x: 15_000, y: 5_000 }, null];
    const damaged = store(lot, "deck", (el) => ({ outline, placement: { ...el.placement, outline, slope: { directionDeg: 0, rise: 0.01 } } }));
    expect(outcome(damaged, false).found).not.toContain("easement");
  });

  it("counts a room once beside a space whose level is gone, and names a damaged room in a suite", () => {
    const suite = space("suite", "L1", box([0, 0], [10_000, 5_000]));
    const linked = (id: string, more: object) => ({ kind: "space", id, version: 1, authoredRev: {}, number: id, name: id, levelId: "L1", bounds: { kind: "rooms", roomIds: ["rm"] }, ...more });
    const lot = withRecord(between(smallLot(room("rm", [0, 0], [10_000, 5_000]), suite), { ...none, [P.maxFar]: 0.15 }), "of", linked("of", {}));
    expect(areas(lot)).toMatchObject({ floor: 50, unread: [] });
    expect(areas(withRecord(lot, "of", { partition: { level: 3 } }))).toMatchObject({ floor: 50, pass: false, unread: ["of"] });
    const lost = withRecord(lot, "of", { levelId: "L9" });
    expect(areas(lost)).toMatchObject({ pass: false, unread: ["of"] });
    expect(outcome(lost, false).found).toBe("totals, unread");
    const nested = withRecord(withRecord(lot, "of", { parentId: "suite" }), "rm", { outline: null });
    expect(areas(nested)).toMatchObject({ floor: 50, pass: false, unread: ["rm"] });
  });

  it("proves no conflict by two corners with no side between them", () => {
    const line2 = [zone("line", SITE_LAYOUT_CLASS.setback, [-200, -200], [8_000, 5_500]), zone("ease", SITE_LAYOUT_CLASS.easement, [9_000, -100], [11_000, 100])];
    const lot = bothStoredAs(smallLot(FLOOR, ...line2), "floor", [{}, { x: 10_000, y: 0 }, {}, { x: 0, y: 5_000 }]);
    expect(outcome(lot, false).found).not.toMatch(/setback|easement/);
  });

  it.each<[string, object]>([["name", { name: null }], ["height", { elevationMm: {} }]])("names a level whose %s can't be read, and passes nothing", (_what, change) => {
    for (const id of ["L1", "L2"]) {
      const damaged = withRecord(smallLot(FLOOR, upper), id, change);
      expect(areas(damaged).pass).toBe(false);
      expect(areas(damaged).unread).toContain(id);
      expect(outcome(damaged, false).found).toContain("unread");
    }
  });

  it("keeps what a sound floor breaks beside a slab whose outline is whole but whose height is lost", () => {
    const lot = smallLot(FLOOR, slab("far", [15_000, 0], [18_000, 3_000]), zone("line", SITE_LAYOUT_CLASS.easement, [9_000, -1_000], [11_000, 6_000]));
    const damaged = withRecord(lot, "far", { placement: { ...AREA, outline: box([15_000, 0], [18_000, 3_000]), offsetMm: "lost" } });
    expect(outcome(damaged).found).toContain("easement");
    expect(outcome(damaged).found).toContain("FAR");
  });

  it("finds no conflict across the notch of a slab that lost a corner there, and keeps one with a side that is left", () => {
    const notched = [[0, 0], [4_000, 0], [4_000, 3_000], [6_000, 3_000], [6_000, 0], [10_000, 0], [10_000, 5_000], [0, 5_000]].map(([x = 0, y = 0]) => ({ x, y }));
    const lost = notched.map((p, i) => (i === 2 ? null : p));
    const beside = (max: Pt) => bothStoredAs(smallLot(FLOOR, zone("line", SITE_LAYOUT_CLASS.easement, [4_500, -1_000], max)), "floor", lost);
    expect(outcome(beside([5_500, 2_500]), false).found).not.toContain("easement");
    expect(outcome(beside([6_500, 2_500]), false).found).toContain("easement");
  });

  it("still finds a floor inside its own walls when a wall elsewhere lost an end", () => {
    const lot = smallLot(FLOOR, slab("deck", [0, 0], [10_000, 5_000], { offsetMm: 4_000 }), ...box([0, 0], [10_000, 5_000]).map((from, i, ring) => wall(`up${i}`, from, ring[(i + 1) % 4] as Vec2, 3_000, 4_000)), line("w", 2_500));
    expect(areas(lot)).toMatchObject({ floor: 100 });
    expect(areas(withRecord(lot, "w", { start: null }))).toMatchObject({ floor: 100, pass: false, unread: ["w"] });
  });

  it("keeps every failure beside a space that is listed but not drawn", () => {
    const lot = smallLot(FLOOR, slab("lost", [12_000, 0], [17_000, 5_000]), { type: "create_space", spaces: [{ spaceId: "sp", number: "S", name: "S" }] } as Command);
    expect(outcome(damagedAs(lot, "lost", "an empty list"), false).found).toBe("FAR, impervious, open space, parking, loading, unread");
  });

  const setback = zone("line", SITE_LAYOUT_CLASS.setback, [-1_000, -1_000], [10_500, 6_000]);
  it("finds no conflict for a door pad that lost the corner by the door", () => {
    const pad = [[10_100, 2_500], [11_500, 1_500], [13_000, 2_500], [11_500, 3_500]].map(([x = 0, y = 0]) => ({ x, y }));
    const lot = bothStoredAs(smallLot(FLOOR, room("rm", [0, 0], [10_000, 5_000]), slab("pad", [10_100, 1_500], [13_000, 3_500]), setback), "pad", pad);
    for (const model of [lot, bothStoredAs(lot, "pad", [null, ...pad.slice(1)])]) expect(outcome(model, false).found).not.toContain("setback");
  });
});
