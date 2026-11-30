/**
 * @jest-environment node
 *
 * A run segment's exported body lies the way the kernel draws the run: the swept profile's own x is the kernel's
 * width axis (`segmentWidthAxis`), so the body, the fittings at its ends and its ports all agree.
 *
 * A level or gently sloped run always did. A flat-sided run (rectangular or flat oval) that is plumb, or steeper
 * than the sweep's own "level and square to travel" rule reached, was written a quarter turn off whenever the
 * kernel's width axis was not along y: a 24 x 8 in duct running north that turns up came out 8 in wide in x and
 * 24 in in y, across the elbow below it. Found while adding port directions (#174, landed in #179).
 */
import { DEFAULT_SETTINGS, RISER_DEFAULT_WIDTH_AXIS, asElementId, asRevision, portWidthAxis, segmentWidthAxis, type BimElement, type ModelState, type RunSegment, type RunSize } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readStep, type ReadEntity, type StepFile } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { num, ref, refs } from "./a13a-ifc-support";

const mockBroken = new Set<string>();

jest.mock("@permitzip/bim-kernel", () => {
  const actual = jest.requireActual<typeof import("@permitzip/bim-kernel")>("@permitzip/bim-kernel");
  return {
    ...actual,
    fittingBody: (...args: Parameters<typeof actual.fittingBody>) => {
      if (mockBroken.has(args[1].id)) throw new Error("the fitting library could not build this shape");
      return actual.fittingBody(...args);
    },
  };
});

const FT = 304.8;
const IN = 25.4;
const PROJECT = { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Synthetic risers" };
const TIME_STAMP = "2026-11-29T00:00:00";
const WIDE: RunSize = { shape: "rect", width: 24 * IN, height: 8 * IN };
const FLAT_OVAL: RunSize = { shape: "oval", width: 24 * IN, height: 8 * IN };
const AIR = { id: "sys-sa", kind: "supply_air", name: "Supply Air 1" };
const Z0 = 10 * FT;

type V3 = readonly [number, number, number];
const v3 = (p: { readonly x: number; readonly y: number; readonly z: number }): V3 => [p.x, p.y, p.z];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => {
  const n = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];

const ofKind = <K extends BimElement["kind"]>(model: ModelState, kind: K) => Object.values(model.elements).filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);

/** A level leg along `heading`, then straight up: a wide flat duct turning into a riser. */
function intoRiser(heading: "north" | "east", size: RunSize = WIDE): ModelState {
  const m = new Log({ modelId: "risers", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  m.ok({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  const corner = heading === "north" ? { x: 0, y: 10 * FT } : { x: 10 * FT, y: 0 };
  m.ok({ type: "route_run", idPrefix: "R", levelId: "lvl-1", domain: "duct", size, elevationMm: Z0, system: AIR, points: [{ x: 0, y: 0 }, corner, { ...corner, elevationMm: Z0 + 8 * FT }] });
  return m.head;
}

const isPlumb = (s: RunSegment) => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) < 1e-6;

function riserOf(model: ModelState): RunSegment {
  const riser = ofKind(model, "run_segment").find(isPlumb);
  if (!riser) throw new Error("no riser");
  return riser;
}

/** A copy of `like` joined to nothing, from `start` to `end`. */
function loose(like: RunSegment, id: string, start: V3, end: V3, size: RunSize = like.size): RunSegment {
  return { ...like, id: asElementId(id), start: { x: start[0], y: start[1], z: start[2] }, end: { x: end[0], y: end[1], z: end[2] }, size, links: {}, branches: [] };
}

function get(file: StepFile, id: number): ReadEntity {
  const e = file.entities.get(id);
  if (!e) throw new Error(`no entity #${id}`);
  return e;
}

function triple(file: StepFile, id: number): V3 {
  const a = get(file, id).args[0];
  const v = a?.kind === "list" ? a.items.map((c) => (c.kind === "number" ? c.value : NaN)) : [];
  return [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? 0];
}

interface Frame {
  readonly origin: V3;
  readonly x: V3;
  readonly y: V3;
  readonly z: V3;
}

const WORLD: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** An IfcAxis2Placement3D inside `parent`, as any IFC reader composes it (Axis and RefDirection default to z and x). */
function axisIn(file: StepFile, parent: Frame, axisId: number): Frame {
  const a = get(file, axisId);
  const lz = unit(a.args[1]?.kind === "ref" ? triple(file, a.args[1].id) : [0, 0, 1]);
  const given: V3 = a.args[2]?.kind === "ref" ? triple(file, a.args[2].id) : [1, 0, 0];
  const lx = unit(add(given, lz, -dot(given, lz)));
  const ly = cross(lz, lx);
  const out = (v: V3): V3 => [0, 1, 2].map((i) => v[0] * (parent.x[i] ?? 0) + v[1] * (parent.y[i] ?? 0) + v[2] * (parent.z[i] ?? 0)) as unknown as V3;
  return { origin: add(parent.origin, out(triple(file, ref(a, 0)))), x: out(lx), y: out(ly), z: out(lz) };
}

function placementFrame(file: StepFile, placementId: number): Frame {
  const lp = get(file, placementId);
  expect(lp.type).toBe("IFCLOCALPLACEMENT");
  return axisIn(file, lp.args[0]?.kind === "ref" ? placementFrame(file, lp.args[0].id) : WORLD, ref(lp, 1));
}

interface Swept {
  /** The profile's frame in world coordinates: x across the profile's XDim, z along the sweep. */
  readonly frame: Frame;
  readonly profile: string;
  readonly xDim: number;
  readonly yDim: number;
  readonly depth: number;
  /** The solid's corners in world coordinates (a circle's as its bounding square). */
  readonly corners: readonly V3[];
}

interface Exported {
  readonly text: string;
  readonly globalIds: Readonly<Record<string, string>>;
  /** The swept solids of an element's body, in the order the file lists them. */
  readonly sweptOf: (id: string) => Swept[];
}

function exported(model: ModelState): Exported {
  const out = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
  const file = readStep(out.text);
  const byGuid = new Map([...file.entities.values()].flatMap((e) => (e.args[0]?.kind === "string" ? [[e.args[0].value, e] as const] : [])));
  const sweptOf = (id: string): Swept[] => {
    const product = byGuid.get(out.report.globalIds[id] ?? "");
    if (!product) throw new Error(`no entity for ${id}`);
    const host = placementFrame(file, ref(product, 5));
    const rep = get(file, refs(get(file, ref(product, 6)), 2)[0] ?? -1);
    return refs(rep, 3).map((solidId) => {
      const solid = get(file, solidId);
      expect(solid.type).toBe("IFCEXTRUDEDAREASOLID");
      // Pushed straight out of the profile's plane.
      expect(triple(file, ref(solid, 2))).toEqual([0, 0, 1]);
      const profile = get(file, ref(solid, 0));
      const frame = axisIn(file, host, ref(solid, 1));
      const depth = num(solid, 3) ?? NaN;
      const round = profile.type === "IFCCIRCLEPROFILEDEF";
      const xDim = round ? (num(profile, 3) ?? NaN) * 2 : (num(profile, 3) ?? NaN);
      const yDim = round ? xDim : (num(profile, 4) ?? NaN);
      const corners = [0, depth].flatMap((along) => [-1, 1].flatMap((sx) => [-1, 1].map((sy) => add(add(add(frame.origin, frame.z, along), frame.x, (sx * xDim) / 2), frame.y, (sy * yDim) / 2))));
      return { frame, profile: profile.type, xDim, yDim, depth, corners };
    });
  };
  return { text: out.text, globalIds: out.report.globalIds, sweptOf };
}

const boxOf = (corners: readonly V3[]) => ({
  min: [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i] ?? NaN))),
  max: [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i] ?? NaN))),
});

/** The box the kernel's duct fills, end to end: its section (width along the kernel's width axis, height square to it and to travel) at both ends. */
function kernelBox(model: ModelState, seg: RunSegment) {
  if (seg.size.shape !== "rect" && seg.size.shape !== "oval") throw new Error("flat-sided runs only");
  const t = unit(add(v3(seg.end), v3(seg.start), -1));
  const w = v3(segmentWidthAxis(model.elements, seg));
  const h = cross(t, w);
  const level = model.elements[seg.levelId];
  const floor = level?.kind === "level" ? level.elevationMm : 0;
  const { width, height } = seg.size;
  return boxOf([seg.start, seg.end].flatMap((p) => [-1, 1].flatMap((sw) => [-1, 1].map((sh) => add(add(add(v3(p), [0, 0, floor]), w, (sw * width) / 2), h, (sh * height) / 2)))));
}

/** The exported body of a flat-sided run is one swept rectangle whose own x is the kernel's width axis, filling the kernel's box. */
function expectBodyAsKernel(model: ModelState, x: Exported, seg: RunSegment): Swept {
  const [body, ...rest] = x.sweptOf(seg.id);
  if (!body) throw new Error(`${seg.id} has no body`);
  expect(rest).toEqual([]);
  expect(body.profile).toBe("IFCRECTANGLEPROFILEDEF");
  if (seg.size.shape !== "rect" && seg.size.shape !== "oval") throw new Error("flat-sided runs only");
  expect(body.xDim).toBeCloseTo(seg.size.width, 6);
  expect(body.yDim).toBeCloseTo(seg.size.height, 6);
  const kernel = v3(segmentWidthAxis(model.elements, seg));
  // 1 when the profile's width lies along the kernel's width axis, 0 when it is a quarter turn off.
  expect(Math.abs(dot(body.frame.x, kernel))).toBeCloseTo(1, 6);
  const got = boxOf(body.corners);
  const want = kernelBox(model, seg);
  for (const i of [0, 1, 2]) {
    expect(got.min[i]).toBeCloseTo(want.min[i] ?? NaN, 3);
    expect(got.max[i]).toBeCloseTo(want.max[i] ?? NaN, 3);
  }
  return body;
}

describe("a flat-sided run's exported body lies along the kernel's width axis", () => {
  it.each([
    ["north", WIDE, 0],
    ["east", WIDE, 1],
    ["north", FLAT_OVAL, 0],
  ] satisfies ["north" | "east", RunSize, 0 | 1][])("a level leg heading %s that turns up: the riser's body is 24 in across the kernel's axis and 8 in the other way (%j)", (heading, size, wide) => {
    const model = intoRiser(heading, size);
    const riser = riserOf(model);
    const kernel = segmentWidthAxis(model.elements, riser);
    expect([Math.abs(kernel.x), Math.abs(kernel.y), Math.abs(kernel.z)].map((c) => Math.round(c * 1e6) / 1e6)).toEqual(wide === 0 ? [1, 0, 0] : [0, 1, 0]);
    const x = exported(model);
    const body = expectBodyAsKernel(model, x, riser);
    const box = boxOf(body.corners);
    const extent = (i: number) => (box.max[i] ?? NaN) - (box.min[i] ?? NaN);
    expect(extent(wide)).toBeCloseTo(24 * IN, 3);
    expect(extent(1 - wide)).toBeCloseTo(8 * IN, 3);
    expect(extent(2)).toBeCloseTo(8 * FT, 3);
    // The level leg below it is as before: width level and square to travel, height up.
    for (const seg of ofKind(model, "run_segment").filter((s) => s.id !== riser.id)) {
      const level = expectBodyAsKernel(model, x, seg);
      expect(level.frame.x[2]).toBeCloseTo(0, 9);
      expect(level.frame.y[2]).toBeCloseTo(1, 9);
    }
  });

  it("a riser joined to nothing takes the kernel's default width axis", () => {
    const base = intoRiser("north");
    const alone = loose(riserOf(base), "alone-riser", [9000, 9000, 0], [9000, 9000, 2000]);
    const down = loose(alone, "alone-drop", [11000, 9000, 2000], [11000, 9000, 0]);
    const model: ModelState = { ...base, elements: { ...base.elements, [alone.id]: alone, [down.id]: down } };
    const x = exported(model);
    for (const seg of [alone, down]) {
      expect(segmentWidthAxis(model.elements, seg)).toEqual(RISER_DEFAULT_WIDTH_AXIS);
      const body = expectBodyAsKernel(model, x, seg);
      const box = boxOf(body.corners);
      expect((box.max[0] ?? NaN) - (box.min[0] ?? NaN)).toBeCloseTo(8 * IN, 3);
      expect((box.max[1] ?? NaN) - (box.min[1] ?? NaN)).toBeCloseTo(24 * IN, 3);
    }
  });

  it("a level run and a sloped run keep their width level and square to travel, height up", () => {
    const base = intoRiser("north");
    const like = riserOf(base);
    const level = loose(like, "level-run", [5000, 0, 3000], [8000, 4000, 3000]);
    const sloped = loose(like, "sloped-run", [5000, 6000, 3000], [8000, 10000, 3600]);
    const model: ModelState = { ...base, elements: { ...base.elements, [level.id]: level, [sloped.id]: sloped } };
    const x = exported(model);
    for (const seg of [level, sloped]) {
      const body = expectBodyAsKernel(model, x, seg);
      expect(body.frame.x[2]).toBeCloseTo(0, 9);
      expect(dot(body.frame.x, [-0.8, 0.6, 0])).toBeCloseTo(1, 9);
      expect(body.frame.y[2]).toBeGreaterThan(0.9);
    }
  });

  it("a run steeper than 64 degrees that is not plumb keeps its width level too, whichever way it heads", () => {
    const base = intoRiser("north");
    const like = riserOf(base);
    const north = loose(like, "steep-north", [5000, 0, 0], [5000, 600, 3000]);
    const east = loose(like, "steep-east", [7000, 0, 0], [7600, 0, 3000]);
    const skew = loose(like, "steep-skew", [9000, 0, 3000], [9300, -400, 0]);
    const model: ModelState = { ...base, elements: { ...base.elements, [north.id]: north, [east.id]: east, [skew.id]: skew } };
    const x = exported(model);
    for (const seg of [north, east, skew]) {
      const body = expectBodyAsKernel(model, x, seg);
      expect(body.frame.x[2]).toBeCloseTo(0, 9);
    }
  });

  it("a round riser is written as before: a circle swept up, with the frame it always had", () => {
    const base = intoRiser("north");
    const round = loose(riserOf(base), "round-riser", [12000, 9000, 0], [12000, 9000, 2000], { shape: "round", diameter: 250 });
    const model: ModelState = { ...base, elements: { ...base.elements, [round.id]: round } };
    const [body, ...rest] = exported(model).sweptOf(round.id);
    expect(rest).toEqual([]);
    expect(body?.profile).toBe("IFCCIRCLEPROFILEDEF");
    expect(body?.xDim).toBe(250);
    expect(body?.depth).toBe(2000);
    expect(body?.frame.origin).toEqual([12000, 9000, 0]);
    expect(body?.frame.z).toEqual([0, 0, 1]);
    expect(body?.frame.x.map((c) => c + 0)).toEqual([0, -1, 0]);
  });

  it("a fitting written as a leg to each port: the leg up into the riser lies along the kernel's width axis at that port", () => {
    const model = intoRiser("north");
    const elbow = ofKind(model, "run_fitting").find((f) => f.fittingType === "elbow");
    const up = elbow?.ports.find((p) => Math.abs(p.direction.z) > 0.999);
    if (!elbow || !up) throw new Error("no elbow into the riser");
    const kernel = portWidthAxis(model.elements, { elementId: elbow.id, port: up.id });
    if (!kernel) throw new Error("the kernel has no width axis at the elbow's port up");
    expect(Math.abs(kernel.x)).toBeCloseTo(1, 6);
    // An elbow's openings are at its own point, so a leg to each has no length: each is moved 200 mm out along the way it faces.
    const ports = elbow.ports.map((p) => ({ ...p, position: { x: p.position.x + 200 * p.direction.x, y: p.position.y + 200 * p.direction.y, z: p.position.z + 200 * p.direction.z } }));
    const moved: ModelState = { ...model, elements: { ...model.elements, [elbow.id]: { ...elbow, ports } } };
    mockBroken.add(elbow.id);
    const errors = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const legs = exported(moved).sweptOf(elbow.id);
      expect(legs).toHaveLength(2);
      const plumb = legs.filter((l) => Math.abs(l.frame.z[2]) > 0.999);
      expect(plumb).toHaveLength(1);
      for (const leg of legs) {
        expect(leg.xDim).toBeCloseTo(24 * IN, 6);
        expect(leg.yDim).toBeCloseTo(8 * IN, 6);
        // Width level and along x for both: the level leg heads north, and the leg up keeps that width.
        expect(Math.abs(dot(leg.frame.x, v3(kernel)))).toBeCloseTo(1, 6);
      }
    } finally {
      errors.mockRestore();
      mockBroken.delete(elbow.id);
    }
  });

  it("a riser read back from the file comes in with the same width and height, and lies the same way once it is joined up", () => {
    const model = intoRiser("north");
    const riser = riserOf(model);
    const out = exported(model);
    const plan = importIfc(out.text, { model: { modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["mechanical"] });
    const back = plan.records.find((r) => r.id === plan.converted.get(out.globalIds[riser.id] ?? ""));
    if (back?.kind !== "run_segment") throw new Error("the riser did not come back as a run segment");
    expect(back.size).toEqual({ shape: "rect", width: 609.6, height: 203.2 });
    expect(isPlumb(back)).toBe(true);
    const records = Object.fromEntries(plan.records.map((r) => [r.id, r]));
    const axis = segmentWidthAxis(records, back);
    expect(Math.abs(dot(v3(axis), v3(segmentWidthAxis(model.elements, riser))))).toBeCloseTo(1, 6);
  });
});

describe("a neighbour that can't be read does not take a healthy run's body out of the file", () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    logged.mockRestore();
    mockBroken.clear();
  });

  /** The same model with stored fields of one record replaced, as a store might hold them. */
  const stored = (model: ModelState, id: string, change: Readonly<Record<string, unknown>>): ModelState => ({ ...model, elements: { ...model.elements, [id]: { ...model.elements[id], ...change } as unknown as BimElement } });
  const elbowsOf = (model: ModelState) => ofKind(model, "run_fitting").filter((f) => f.fittingType === "elbow");
  const unknownWidth = (warnings: readonly string[], id: string) => warnings.filter((w) => w.startsWith(`${id}: `) && w.includes("which way its width lies"));

  it.each([
    ["null", { ports: null }],
    ["undefined", { ports: undefined }],
    ["a port with no direction", null],
  ] satisfies [string, Record<string, unknown> | null][])("a riser joined to an elbow whose stored ports are %s keeps its body, turned the way a riser with nothing to go by is, and the report says so", (_name, change) => {
    const model = intoRiser("north");
    const riser = riserOf(model);
    const [elbow] = elbowsOf(model);
    if (!elbow) throw new Error("no elbow");
    const broken = stored(model, elbow.id, change ?? { ports: elbow.ports.map((p) => ({ id: p.id, position: p.position, size: p.size, link: p.link })) });
    const out = exportIfc({ model: broken, project: PROJECT, timeStamp: TIME_STAMP });
    const [body, ...rest] = exported(broken).sweptOf(riser.id);
    expect(rest).toEqual([]);
    expect(body?.profile).toBe("IFCRECTANGLEPROFILEDEF");
    expect(body?.depth).toBeCloseTo(8 * FT, 6);
    expect(body?.frame.x.map((c) => c + 0)).toEqual([0, -1, 0]);
    expect(out.report.warnings.filter((w) => w.startsWith(`${riser.id}: `) && w.includes("is left out of the file"))).toEqual([]);
    expect(unknownWidth(out.report.warnings, riser.id)).toEqual([`${riser.id}: something it joins could not be read, so which way its width lies is not known and its body may be a quarter turn off. Fix or draw again what it joins, then export again.`]);
    // The level leg has a width of its own and is untouched.
    for (const seg of ofKind(model, "run_segment").filter((s) => s.id !== riser.id)) expect(unknownWidth(out.report.warnings, seg.id)).toEqual([]);
  });

  it("an elbow whose ports have no size still gives the riser its width", () => {
    const model = intoRiser("north");
    const riser = riserOf(model);
    const [elbow] = elbowsOf(model);
    if (!elbow) throw new Error("no elbow");
    const broken = stored(model, elbow.id, { ports: elbow.ports.map((p) => ({ id: p.id, position: p.position, direction: p.direction, link: p.link })) });
    const out = exportIfc({ model: broken, project: PROJECT, timeStamp: TIME_STAMP });
    expectBodyAsKernel(broken, exported(broken), riser);
    expect(unknownWidth(out.report.warnings, riser.id)).toEqual([]);
  });

  it("a fitting written as a leg to each port keeps its legs when the riser it joins runs on into something that can't be read", () => {
    const m = new Log({ modelId: "risers", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
    m.ok({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m.ok({ type: "route_run", idPrefix: "R", levelId: "lvl-1", domain: "duct", size: WIDE, elevationMm: Z0, system: AIR, points: [{ x: 0, y: 0 }, { x: 0, y: 10 * FT }, { x: 0, y: 10 * FT, elevationMm: Z0 + 8 * FT }, { x: 10 * FT, y: 10 * FT, elevationMm: Z0 + 8 * FT }] });
    const model = m.head;
    const riser = riserOf(model);
    const lower = elbowsOf(model).find((f) => f.id === riser.links.start?.elementId);
    const upper = elbowsOf(model).find((f) => f.id === riser.links.end?.elementId);
    if (!lower || !upper) throw new Error("the riser is not between two elbows");
    const ports = lower.ports.map((p) => ({ ...p, position: { x: p.position.x + 200 * p.direction.x, y: p.position.y + 200 * p.direction.y, z: p.position.z + 200 * p.direction.z } }));
    const broken = stored(stored(model, lower.id, { ports }), upper.id, { ports: null });
    mockBroken.add(lower.id);
    const out = exportIfc({ model: broken, project: PROJECT, timeStamp: TIME_STAMP });
    expect(exported(broken).sweptOf(lower.id)).toHaveLength(2);
    expect(out.report.warnings.filter((w) => w.startsWith(`${lower.id}: `) && w.includes("is left out of the file"))).toEqual([]);
    expect(unknownWidth(out.report.warnings, lower.id)).toHaveLength(1);
    // The one that can't be read is still left out by its own writer, and named.
    expect(out.report.warnings.filter((w) => w.startsWith(`${upper.id}: `) && w.includes("left out of the file")).length).toBeGreaterThan(0);
  });
});
