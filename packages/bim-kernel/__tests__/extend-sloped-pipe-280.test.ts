/**
 * @jest-environment node
 *
 * Extending a sloped pipe by a free end keeps its grade (#280). A level drag of the end used to keep
 * the end's old height, so a drain at its least grade went flatter and the slope check refused it.
 */
import { DEFAULT_SETTINGS, dragLimit, executeCommand, slopeInPerFt, type Command, type ModelState, type RunPoint, type RunSegment } from "../src";

const FT = 304.8;
const SAN = { id: "sys-san", kind: "sanitary" as const, name: "Sanitary" };
const pvc = (nominalIn: number) => ({ shape: "pipe" as const, nominalMm: nominalIn * 25.4, material: "pvc" as const });

function commit(model: ModelState, command: Command): ModelState {
  const r = executeCommand(model, command, { actorId: "slope-280" });
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return r.model;
}
const seg = (m: ModelState, id: string): RunSegment => {
  const el = m.elements[id];
  if (el?.kind !== "run_segment") throw new Error(id);
  return el;
};
const empty = commit({ modelId: "slope-280", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS }, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
/** A 4 in. drain 20 ft long, falling west to east at its least grade, 1/8 in. per ft. */
const drain = (points = [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }], capEnd = false): ModelState =>
  commit(empty, { type: "route_run", idPrefix: "d", levelId: "lvl-1", domain: "pipe", size: pvc(4), elevationMm: -3 * FT, system: SAN, points, slopeInPerFt: 0.125, ...(capEnd ? { capEnd: true } : {}) });
const drag = (grip: "start" | "end", x: number, z = 0, y = 0): Command => ({ type: "drag_run", elementId: "d-s1", grip, delta: { x, y, z } });

describe("extending a sloped pipe by a free end", () => {
  const m = drain();
  const before = seg(m, "d-s1");
  // 1/8 in. per ft over 10 ft is 1.25 in.
  const FALL = 1.25 * 25.4;

  it.each<[string, "start" | "end", number, (s: RunSegment) => RunPoint, number]>([
    ["downstream: the end drops", "end", 10 * FT, (s) => s.end, -FALL],
    ["upstream: the start rises", "start", -10 * FT, (s) => s.start, FALL],
    ["shortened downstream: the end rises", "end", -10 * FT, (s) => s.end, FALL],
  ])("%s", (_, grip, x, at, dz) => {
    const after = seg(commit(m, drag(grip, x)), "d-s1");
    expect(slopeInPerFt(after)).toBeCloseTo(0.125, 3);
    expect(at(after).x - at(before).x).toBeCloseTo(x, 2);
    expect(at(after).z - at(before).z).toBeCloseTo(dz, 1);
    expect(grip === "end" ? after.start : after.end).toEqual(grip === "end" ? before.start : before.end);
  });

  it("many small pulls add up to the same grade", () => {
    let model = m;
    for (let i = 0; i < 20; i++) model = commit(model, drag("end", 0.5 * FT));
    expect(slopeInPerFt(seg(model, "d-s1"))).toBeCloseTo(0.125, 3);
  });

  it("a sideways pull moves the pipe across without lowering either end", () => {
    const moved = seg(commit(m, drag("end", 0, 0, 15 * FT)), "d-s1");
    expect(moved.start).toEqual({ ...before.start, y: 15 * FT });
    expect(moved.end).toEqual({ ...before.end, y: 15 * FT });
  });

  it("a rounded minimum fall is not magnified into a flatter drain", () => {
    const short = drain([{ x: 0, y: 0 }, { x: 2005, y: 0 }]);
    const longer = seg(commit(short, drag("end", 6015)), "d-s1");
    expect(longer.start).toEqual(seg(short, "d-s1").start);
    expect(longer.end.x).toBe(8020);
    expect(longer.start.z - longer.end.z).toBeCloseTo(83.542, 4);
  });

  it("returning to the original span restores the original height", () => {
    let model = m;
    for (let i = 0; i < 10; i++) model = commit(commit(model, drag("end", 100)), drag("end", -100));
    expect(seg(model, "d-s1").end).toEqual(before.end);
  });

  it("the drag limit allows the whole pull", () => {
    expect(dragLimit(m, drag("end", 10 * FT) as Parameters<typeof dragLimit>[1])).toMatchObject({ fraction: 1, binding: null });
  });

  it("a cap on the end moves with it", () => {
    const capped = drain(undefined, true);
    const cap = Object.values(capped.elements).find((el) => el.kind === "run_fitting" && el.fittingType === "cap")!;
    const next = commit(capped, drag("end", 10 * FT));
    expect(slopeInPerFt(seg(next, "d-s1"))).toBeCloseTo(0.125, 3);
    expect(next.elements[cap.id]).toMatchObject({ position: seg(next, "d-s1").end });
  });

  it("keeps a specified level displacement when matching an inline connector", () => {
    const next = commit(m, {
      type: "drag_run", elementId: "d-s1", grip: "end", exactDelta: true, delta: { x: -150, y: 0, z: 0 },
    });
    // The far end absorbs the perpendicular movement to preserve the pipe grade.
    expect(slopeInPerFt(seg(next, "d-s1"))).toBeCloseTo(0.125, 3);
    expect(seg(next, "d-s1").end).toEqual({ ...before.end, x: before.end.x - 150 });
  });

  it("a height given with the pull is used as given", () => {
    expect(seg(commit(m, drag("end", 10 * FT, -4 * FALL)), "d-s1").end.z).toBeCloseTo(before.end.z - 4 * FALL, 2);
  });

  it("a level pipe stays level", () => {
    const water = commit(empty, { type: "route_run", idPrefix: "d", levelId: "lvl-1", domain: "pipe", size: { shape: "pipe", nominalMm: 50.8, material: "copper" }, elevationMm: 2600, system: { id: "cw", kind: "domestic_cold_water", name: "CW" }, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] });
    expect(seg(commit(water, drag("end", 1000)), "d-s1").end.z).toBe(2600);
  });
});

describe("a connected end", () => {
  // Into an elbow, then 20 ft north.
  const m = drain([{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }, { x: 20 * FT, y: 20 * FT }]);

  it("is left to what it joins: the elbow and the pipe beyond move level, as before", () => {
    const next = commit(m, drag("end", 10 * FT));
    expect(seg(next, "d-s2").start.z).toBe(seg(m, "d-s2").start.z);
    expect(slopeInPerFt(seg(next, "d-s2"))).toBeCloseTo(0.125, 3);
  });
  it("its free end still extends at grade", () => {
    const next = commit(m, drag("start", -10 * FT));
    expect(slopeInPerFt(seg(next, "d-s1"))).toBeCloseTo(0.125, 3);
    expect(seg(next, "d-s2")).toEqual(seg(m, "d-s2"));
  });
});
