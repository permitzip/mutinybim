/**
 * @jest-environment node
 *
 * 45° offsets in height on sanitary pipe (#399). A drop drawn to a height was at 45° already. One the route adds by
 * itself, to meet a fixed end lower than its grade arrives, was a square drop whatever the route asked for.
 */
import { DEFAULT_SETTINGS, executeCommand, slopeInPerFt, straightPiece, validateModel, type Command, type ModelState, type Revision, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { defineScript, routes, runScript, sliceModel, units } from "../src";

installFirstPartyAddOns();
const FT = 304.8;
const IN = 25.4;
type Material = "pvc" | "cast_iron";
type Route = Extract<Command, { type: "route_run" }>;

const commit = (m: ModelState, c: Command): ModelState => {
  const r = executeCommand(m, c);
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
};
const refusal = (m: ModelState, c: Command): string => {
  const r = executeCommand(m, c);
  if (r.ok) throw new Error("expected a refusal");
  return r.error.message;
};
const base = commit({ modelId: "m399", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
const pipe = (nominalIn: number, material: Material) => ({
  type: "route_run" as const, levelId: "L1", domain: "pipe" as const, size: { shape: "pipe" as const, nominalMm: nominalIn * IN, material },
  system: { id: "san", kind: "sanitary" as const, name: "Sanitary" }, slopeInPerFt: 0.25,
});
const made = (m: ModelState) => ({
  segs: Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith("x-")),
  bends: Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("x-")),
});
const degrees = (s: RunSegment) => (Math.atan2(Math.abs(s.end.z - s.start.z), Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y)) * 180) / Math.PI;

/** Level-ish, 45°, level-ish, falling the same way throughout, with 1/8 bends that fit. */
function expectOffset(m: ModelState, flow: "with" | "against" = "with") {
  const { segs, bends } = made(m);
  expect(segs).toHaveLength(3);
  const [before, offset, after] = segs as [RunSegment, RunSegment, RunSegment];
  expect(degrees(offset)).toBeCloseTo(45, 1);
  expect(bends.map((b) => b.angleDeg)).toEqual([45, 45]);
  for (const s of segs) expect(flow === "with" ? s.start.z : s.end.z).toBeGreaterThan(flow === "with" ? s.end.z : s.start.z);
  for (const s of [before, after]) expect(slopeInPerFt(s)).toBeGreaterThan(0.249);
  for (const s of segs) expect(straightPiece(m.elements, s).lengthMm).toBeGreaterThan(-0.5);
  expect(validateModel(m)).toEqual([]);
}

/** Two sanitary runs in line, `apartFt` apart, the lower one `lowerIn` below the open end of the upper. */
function between(nominalIn: number, material: Material, apartFt: number, lowerIn: number) {
  const p = pipe(nominalIn, material);
  let m = commit(base, { ...p, idPrefix: "up", elevationMm: 8 * FT, points: [{ x: -4 * FT, y: 0 }, { x: 0, y: 0 }] });
  const from = (m.elements["up-s1"] as RunSegment).end;
  m = commit(m, { ...p, idPrefix: "low", elevationMm: from.z - lowerIn * IN, points: [{ x: apartFt * FT, y: 0 }, { x: (apartFt + 6) * FT, y: 0 }] });
  const up = { kind: "run_end" as const, elementId: "up-s1", port: "end" as const };
  const low = { kind: "run_end" as const, elementId: "low-s1", port: "start" as const };
  const link = (over: Partial<Route> = {}): Route => ({ ...p, idPrefix: "x", from: up, to: low, points: [], ...over });
  return { m, link, up, low };
}
const PIPES = [[2, "pvc"], [4, "pvc"], [4, "cast_iron"], [6, "cast_iron"]] as const;

describe("a 45° drop drawn to a height keeps its slope", () => {
  const points = [{ x: 0, y: 0 }, { x: 4 * FT, y: 0, elevationMm: 6 * FT }, { x: 12 * FT, y: 0 }];

  it.each(PIPES)("%s in. %s between free ends, and the default is still straight down", (size, material) => {
    const route: Route = { ...pipe(size, material), idPrefix: "x", elevationMm: 8 * FT, points };
    expectOffset(commit(base, { ...route, riseStyle: "45" }));
    const square = { ...route, points: [points[0]!, { ...points[1]!, elevationMm: 5 * FT }, points[2]!] };
    expect(degrees(made(commit(base, square)).segs[1]!)).toBeCloseTo(90, 3);
  });

  it("climbing against the flow", () => {
    expectOffset(commit(base, { ...pipe(4, "pvc"), idPrefix: "x", elevationMm: 6 * FT, flow: "against_points", riseStyle: "45", points: [points[0]!, { ...points[1]!, elevationMm: 8 * FT }, points[2]!] }), "against");
  });

  it("isn't a 45° turn in plan, which leaves the height to the grade", () => {
    const m = commit(base, { ...pipe(4, "pvc"), idPrefix: "x", elevationMm: 8 * FT, riseStyle: "45", points: [{ x: 0, y: 0 }, { x: 5 * FT, y: 0 }, { x: 9 * FT, y: 4 * FT }] });
    expect(made(m).segs.map((s) => slopeInPerFt(s)).every((s) => Math.abs(s - 0.25) < 0.01)).toBe(true);
    expect(made(m).bends.map((b) => b.angleDeg)).toEqual([45]);
  });
});

describe("a drop the route adds itself between two fixed ends", () => {
  it.each(PIPES)("%s in. %s is at 45° when the route asks for that", (size, material) => {
    const { m, link } = between(size, material, 12, 23);
    const next = commit(m, link({ riseStyle: "45" }));
    expectOffset(next);
    // Both runs it joins stayed where they were.
    for (const id of ["up-s1", "low-s1"]) expect([(next.elements[id] as RunSegment).start, (next.elements[id] as RunSegment).end]).toEqual([(m.elements[id] as RunSegment).start, (m.elements[id] as RunSegment).end]);
    expect(made(next).segs[2]!.end).toEqual((m.elements["low-s1"] as RunSegment).start);
  });

  it("drawn from the lower end up", () => {
    const { m, link, up, low } = between(4, "pvc", 12, 23);
    expectOffset(commit(m, link({ riseStyle: "45", flow: "against_points", from: low, to: up })), "against");
  });

  it("after a turn in plan", () => {
    const p = pipe(4, "pvc");
    let m = commit(base, { ...p, idPrefix: "up", elevationMm: 8 * FT, points: [{ x: -4 * FT, y: 0 }, { x: 0, y: 0 }] });
    m = commit(m, { ...p, idPrefix: "low", elevationMm: 8 * FT - 14 * IN, points: [{ x: 4 * FT, y: 12 * FT }, { x: 4 * FT, y: 18 * FT }] });
    const top = (m.elements["up-s1"] as RunSegment).end.z;
    const next = commit(m, { ...p, idPrefix: "x", riseStyle: "45", elevationMm: top, from: { kind: "run_end", elementId: "up-s1", port: "end" }, to: { kind: "run_end", elementId: "low-s1", port: "start" }, points: [{ x: 4 * FT, y: 0 }, { x: 4 * FT, y: 6 * FT, elevationMm: 8 * FT - 14 * IN }] });
    expect(made(next).segs.map((s) => Math.round(degrees(s)))).toEqual([1, 1, 45, 1]);
    expect(validateModel(next)).toEqual([]);
  });

  it("fits a drop too short for two square bends", () => {
    const { m, link } = between(4, "pvc", 20, 14);
    expect(refusal(m, link({ riseStyle: "vertical" }))).toMatch(/two elbows there need/);
    expectOffset(commit(m, link({ riseStyle: "45" })));
  });

  it("is still straight down when the route doesn't ask", () => {
    const { m, link } = between(4, "pvc", 12, 23);
    for (const over of [{}, { riseStyle: "vertical" as const }]) {
      const next = commit(m, link(over));
      expect(degrees(made(next).segs[1]!)).toBeCloseTo(90, 3);
      // Where it always was: two shortest straight pieces from the upper connection.
      expect(made(next).segs[1]!.end.x).toBeCloseTo(2 * DEFAULT_SETTINGS.minStraightMm, 0);
    }
  });
});

describe("a 45° drop that can't be made is refused in words, never made square", () => {
  it("no room along the run", () => {
    const { m, link } = between(4, "pvc", 1.4, 2.7);
    expect(refusal(m, link({ riseStyle: "22.5" }))).toMatch(/22.5° drop there needs about .* of straight run into the connection; there is 1'-4/);
  });

  it("a fixed route height too far above the other end: it asks for a point", () => {
    const { m, link } = between(4, "pvc", 4, 24);
    const elevationMm = (m.elements["up-s1"] as RunSegment).end.z;
    expect(refusal(m, link({ elevationMm, riseStyle: "45" }))).toMatch(/To drop there on a 45° slope, give a point between the two ends its new height/);
    expect(refusal(m, link({ elevationMm }))).not.toMatch(/45° slope, give/);
  });

  it("too little height for a piece of pipe, or for the bends on it", () => {
    const small = between(4, "pvc", 20, 6);
    expect(refusal(small.m, small.link({ riseStyle: "45" }))).toMatch(/A 45° drop there would be .* long; the shortest straight piece is/);
    const { m, link } = between(4, "pvc", 20, 8.5);
    expect(refusal(m, link({ riseStyle: "45" }))).toMatch(/elbows there need .*1\/8 bend/);
  });

  it("a slope this pipe's bends don't make", () => {
    const { m, link } = between(4, "cast_iron", 12, 23);
    const said = executeCommand(m, link({ riseStyle: "22.5" }));
    if (said.ok) expect(degrees(made(said.model).segs[1]!)).toBeCloseTo(22.5, 1);
    else expect(said.error.message).toMatch(/22/);
  });

  it("a far end higher than the drain arrives", () => {
    const { m, link } = between(4, "pvc", 12, -3);
    expect(refusal(m, link({ riseStyle: "45" }))).not.toMatch(/45° drop there/);
  });
});

it("a script's 45° offset between fixed ends reads back from its proposed edits", async () => {
  const { m } = between(4, "pvc", 12, 23);
  const script = defineScript({
    kind: "route", reads: { levels: true, kinds: ["run_segment", "run_fitting", "mep_system"] }, parameters: {},
    run(ctx) {
      routes.along(ctx, {
        id: "x", level: "L1", domain: "pipe", size: routes.pipe(units.in(4), "pvc"), system: { id: "san", kind: "sanitary" }, slope: { rise: units.in(0.25), per: units.ft(1) },
        from: routes.atRunEnd("up-s1", "end"), to: routes.atRunEnd("low-s1", "start"), points: [], riseStyle: "45",
      });
    },
  });
  const out = await runScript(script, { slice: { ...sliceModel(m, script.manifest.reads), features: Object.values(PROTOCOL_FEATURES) }, values: {}, scriptHash: "offset-399" });
  if (out.kind !== "edits") throw new Error(JSON.stringify(out));
  // The saved edits, applied to the model as an apply does.
  expectOffset(out.batches.flatMap((b) => b.commands as Command[]).reduce<ModelState>((state, c) => commit(state, c), JSON.parse(JSON.stringify(m)) as ModelState));
});
