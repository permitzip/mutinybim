/**
 * @jest-environment node
 *
 * #491: raising one piece of a branch that leaves its trunk through a 45° wye, while the trunk stays. The level leg out of the wye can't
 * change height, but the piece that rises off it can get longer or shorter: the wye slides along the trunk and the leg changes length, so
 * nothing turns. It was refused ("can only slide along its trunk; this would pull it off").
 */
import { collectHeightChange, validateModel, type RunFitting, type RunPoint, type RunSegment } from "../src";
import { element, twoLevels, type Log } from "./a13a-fixtures";

const Z = 2500;
type P = readonly [x: number, y: number, rise?: number];
interface Setup { readonly turn?: number; readonly toTrunk?: boolean; readonly kind?: string }

/** A trunk from 0 to 9 m along x, and a branch off it at 45°. `turn` turns the plan about the origin. A point's `rise` is where a 45° rise starts. */
function branch(points: readonly P[], { turn = 0, toTrunk = false, kind = "vent" }: Setup = {}): Log {
  const m = twoLevels("wye");
  const c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180);
  const at = (x: number, y: number) => ({ x: x * c - y * s, y: x * s + y * c });
  const pipe = { type: "route_run", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material: "pvc" }, insulation: null, system: { id: "sys", kind, name: "Pipe" }, elevationMm: Z };
  m.ok({ ...pipe, idPrefix: "t", points: [at(0, 0), at(9000, 0)] });
  let height = Z + (toTrunk ? 600 : 0);
  const drawn = (toTrunk ? points : [[6000, 0] as P, ...points]).map(([x, y, rise]) => ({ ...at(x, y), elevationMm: (height = rise ?? height) }));
  const tap = { kind: "run_branch", segmentId: "t-s1" };
  m.ok({ ...pipe, idPrefix: "b", riseStyle: "45", points: drawn, ...(toTrunk ? { to: tap } : { from: tap }) });
  return m;
}
/** The rise starts where the branch turns: a leg at 45°, a 60° elbow, a 45° rise square to the trunk, then a level run. */
const ACROSS: readonly P[] = [[5000, 1000, Z + 600], [5000, 5000]];
/** The same branch drawn from its far end to the trunk. */
const ACROSS_BACK: readonly P[] = [[5000, 5000], [5000, 1600, Z], [5000, 1000], [6000, 0]];
/** The same, with the rise running back along the trunk. */
const ALONG: readonly P[] = [[5000, 1000, Z + 600], [1000, 1000]];
/** The rise runs straight on from the leg. */
const STRAIGHT: readonly P[] = [[4500, 1500, Z + 500], [1000, 5000]];

const seg = (m: Log, id: string): RunSegment => {
  const el = element(m.head, id);
  if (el.kind !== "run_segment") throw new Error(`${id} is not a run`);
  return el;
};
const wye = (m: Log): RunFitting => {
  const f = Object.values(m.head.elements).find((el): el is RunFitting => el.kind === "run_fitting" && el.host?.segmentId === "t-s1");
  if (!f) throw new Error("no wye");
  return f;
};
const len = (s: RunSegment) => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y, s.end.z - s.start.z);
const dir = (s: RunSegment): number[] => { const l = len(s); return [(s.end.x - s.start.x) / l, (s.end.y - s.start.y) / l, (s.end.z - s.start.z) / l]; };
const raise = (m: Log, ids: readonly string[], dzMm: number) => ({ type: "move_elements", ids: [...collectHeightChange(m.head.elements, ids).elementIds], delta: { x: 0, y: 0 }, dzMm });
const near = (a: RunPoint, b: RunPoint) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** The runs as they are, less their change counters. */
const runs = (h: Log["head"]) => Object.values(h.elements).flatMap((el): unknown[][] => (el.kind === "run_segment" ? [[el.id, el.start, el.end, el.links, el.branches]] : el.kind === "run_fitting" ? [[el.id, el.position, el.host, el.ports]] : []));

/** Every piece keeps its direction, every joint still meets, the trunk hasn't moved and the wye is on it at 45° to its leg. */
function whole(m: Log, was: Log["head"]): void {
  expect(validateModel(m.head)).toEqual([]);
  expect(m.head.elements["t-s1"]).toEqual(was.elements["t-s1"]);
  for (const el of Object.values(m.head.elements)) {
    const before = was.elements[el.id];
    if (el.kind === "run_segment" && before?.kind === "run_segment") dir(el).forEach((v, i) => expect(v).toBeCloseTo(dir(before)[i]!, 4));
    if (el.kind === "run_fitting") {
      expect(el.ports.map((p) => p.link)).toEqual(before?.kind === "run_fitting" ? before.ports.map((p) => p.link) : null);
      for (const p of el.ports) {
        const s = p.link && m.head.elements[p.link.elementId];
        if (s?.kind === "run_segment") expect(near(p.position, p.link!.port === "start" ? s.start : s.end)).toBeLessThan(0.01);
      }
    }
  }
  expect(wye(m).angleDeg).toBe(45);
}

describe("raising the run past a rise off a 45° wye", () => {
  it.each([[200, 5800, 800], [-200, 6200, 1200], [450, 5550, 550]])("by %i mm slides the wye to %i mm and undoes", (dz, station, reach) => {
    const m = branch(ACROSS);
    const was = m.head;
    m.ok(raise(m, ["b-s3"], dz));
    whole(m, was);
    // 45° everywhere: the wye slides back by the height, and the leg ends that much nearer the trunk.
    expect(wye(m).host?.s).toBeCloseTo(station, 3);
    expect(seg(m, "b-s1").end).toEqual({ x: 5000, y: reach, z: Z });
    expect([seg(m, "b-s3").start.z, seg(m, "b-s3").end.z]).toEqual([Z + 600 + dz, Z + 600 + dz]);
    expect(seg(m, "b-s3").start.y).toBe(1600);
    m.ok({ type: "undo", revision: m.head.revision });
    expect(runs(m.head)).toEqual(runs(was));
  });

  it("slides the wye alone when the rise runs along the trunk: its leg keeps its length", () => {
    const m = branch(ALONG);
    const was = m.head;
    m.ok(raise(m, ["b-s3"], 200));
    whole(m, was);
    expect(wye(m).host?.s).toBeCloseTo(6200, 3);
    expect(len(seg(m, "b-s1"))).toBeCloseTo(len(was.elements["b-s1"] as RunSegment), 2);
  });

  it("leaves the wye where it is when the leg alone can take it up, as before", () => {
    const m = branch(STRAIGHT);
    const was = m.head;
    m.ok(raise(m, ["b-s3"], 200));
    whole(m, was);
    expect(wye(m).host?.s).toBe(6000);
    expect(len(was.elements["b-s1"] as RunSegment) - len(seg(m, "b-s1"))).toBeCloseTo(200, 2);
  });

  it.each([0, 45, 90, 180, 225])("does the same with the plan turned %i degrees, drawn either way", (turn) => {
    for (const toTrunk of [false, true]) {
      const m = branch(toTrunk ? ACROSS_BACK : ACROSS, { turn, toTrunk });
      const was = m.head;
      const top = Object.values(was.elements).flatMap((el) => (el.kind === "run_segment" && el.id !== "t-s1" && Math.min(el.start.z, el.end.z) > Z + 500 ? [el.id] : []));
      expect(top).toHaveLength(1);
      m.ok(raise(m, top, 200));
      whole(m, was);
      expect(wye(m).host?.s).toBeCloseTo(5800, 1);
    }
  });

  it("keeps every fall on a sloped drain", () => {
    const m = branch(ACROSS, { kind: "sanitary" });
    const was = m.head;
    const [leg, trunk] = [seg(m, "b-s1"), seg(m, "t-s1")];
    expect(leg.start.z).not.toBeCloseTo(leg.end.z, 0);
    m.ok(raise(m, ["b-s3"], 200));
    whole(m, was);
    const at = wye(m);
    // Still on the trunk's own line, at the height the trunk has there.
    const t = (at.position.x - trunk.start.x) / (trunk.end.x - trunk.start.x);
    expect(at.position.z).toBeCloseTo(trunk.start.z + t * (trunk.end.z - trunk.start.z), 2);
    expect(at.position.x).toBeLessThan(6000);
  });
});

describe("raising the rising piece itself", () => {
  it.each([["across", ACROSS], ["along", ALONG], ["straight on", STRAIGHT]] as const)("%s gives what raising the run above it gives", (_name, points) => {
    const [a, b] = [branch(points), branch(points)];
    const set = collectHeightChange(a.head.elements, ["b-s2"]);
    expect(set.stretchIds).toEqual(["b-s2"]);
    a.ok(raise(a, ["b-s2"], 200));
    b.ok(raise(b, ["b-s3"], 200));
    expect(runs(a.head)).toEqual(runs(b.head));
  });

  it("finds the wye past more than one level leg", () => {
    const m = branch([[5000, 1000], [5000, 2000, Z + 600], [5000, 6000]]);
    const was = m.head;
    m.ok(raise(m, ["b-s3"], 200));
    whole(m, was);
    expect(wye(m).host?.s).toBe(6000);
    expect(seg(m, "b-s2").end.y).toBe(1800);
  });

  it("reaches a tap past 33 level legs on a long branch", () => {
    const points: P[] = Array.from({ length: 33 }, (_, i) => [5000 - 1000 * Math.floor(i / 2), 1000 + 1000 * Math.ceil(i / 2)]);
    const m = branch([...points, [-11000, 18000, Z + 600], [-11000, 22000]]);
    const was = m.head;
    expect(collectHeightChange(was.elements, ["b-s35"]).stretchIds).toEqual(["b-s35"]);
    m.ok(raise(m, ["b-s35"], 200));
    whole(m, was);
    expect(wye(m).host?.s).toBe(6000);
    expect(seg(m, "b-s34").end.y).toBe(17800);
  });

  it("still takes its own two elbows when nothing holds it", () => {
    const m = twoLevels("free");
    m.ok({ type: "route_run", idPrefix: "f", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material: "pvc" }, insulation: null, system: { id: "sys", kind: "vent", name: "Pipe" }, elevationMm: Z, riseStyle: "45", points: [{ x: 0, y: 0 }, { x: 2000, y: 0, elevationMm: Z + 600 }, { x: 6000, y: 0 }] });
    const set = collectHeightChange(m.head.elements, ["f-s2"]);
    expect(set.stretchIds).toEqual([]);
    expect(set.elementIds).toHaveLength(3);
  });
});

describe("what can't be done", () => {
  /** Refused, with nothing changed. */
  const refused = (m: Log, ids: readonly string[], dz: number): string => {
    const before = m.head;
    const why = m.refused(raise(m, ids, dz));
    expect(m.head).toBe(before);
    return why;
  };

  it.each([[200, "up"], [-200, "down"]])("the level leg out of the wye by %i mm: names the wye and its trunk", (dz, way) => {
    const m = branch(ACROSS);
    const why = refused(m, ["b-s1"], dz);
    expect(why).toContain(`(${wye(m).id}) can only slide along its trunk`);
    expect(why).toContain("(t-s1)");
    expect(why).toContain(`can't go ${way}`);
    expect(why).toContain("past a rise in the branch");
  });

  it("a leg that would have to be shorter than nothing", () => {
    expect(refused(branch(ACROSS), ["b-s3"], 1500)).toContain("(b-s1)");
  });

  it("a wye that would run off the end of its trunk", () => {
    expect(refused(branch(ALONG), ["b-s3"], 3200)).toMatch(/b-f3|t-s1/);
  });

  it("a wye that would run into the next one", () => {
    const m = branch(ALONG);
    m.ok({ type: "route_run", idPrefix: "n", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material: "pvc" }, insulation: null, system: { id: "sys", kind: "vent", name: "Pipe" }, elevationMm: Z, from: { kind: "run_branch", segmentId: "t-s1" }, points: [{ x: 7000, y: 0 }, { x: 6000, y: -1000 }] });
    refused(m, ["b-s3"], 900);
    m.ok(raise(m, ["b-s3"], 200));
  });

  it("a run that ends at a fixed part, which is named", () => {
    const m = branch(ACROSS);
    m.ok({ type: "save_part_types", types: [{ typeId: "t.unit", definition: { familyName: "Unit", typeName: "Plain", category: "plumbing_fixture", typeParams: [], typeValues: {}, instanceParams: [], connectors: [{ id: "in", label: "In", domain: "pipe", systemKind: "vent", position: [0, 0, 0], direction: [0, -1, 0], shape: "round", diameter: 101.6 }], geometry: [{ kind: "box", center: [0, 200, 0], size: [300, 400, 300] }], symbol: [{ kind: "rect", center: [0, 200], size: [300, 400] }], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "test" } } }] });
    const end = seg(m, "b-s3").end;
    m.ok({ type: "place_part", partId: "unit", typeId: "t.unit", levelId: "L1", position: { x: end.x, y: end.y }, offsetMm: end.z });
    m.ok({ type: "connect_runs", a: { elementId: "b-s3", port: "end" }, b: { elementId: "unit", port: "in" } });
    expect(refused(m, ["b-s2"], 200)).toMatch(/unit/i);
  });
});
