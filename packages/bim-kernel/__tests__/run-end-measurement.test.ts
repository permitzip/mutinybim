import { asElementId, measureRunEnds, type Level, type ModelState, type RunSegment } from "../src";
import { to } from "@permitzip/bim-units";

const id = asElementId;
const meta = { version: 0, authoredRev: {} };
const level = (name: string, elevationMm: number): Level => ({ ...meta, kind: "level", id: id(name), name, elevationMm });
const one = level("lower", 0);
const two = level("upper", 3500);
const run = (name: string, floor: Level, x: number, z: number): RunSegment => ({
  ...meta, id: id(name), kind: "run_segment", domain: "duct", systemId: id("system"), levelId: floor.id,
  start: { x, y: 0, z }, end: { x, y: 1500, z },
  size: { shape: "round", diameter: 200 }, links: {}, branches: [], flow: 0,
});
const a = run("a", one, 0, 0);
const b = run("b", two, 3000, 500);
const startA = { elementId: a.id, end: "start" } as const;
const startB = { elementId: b.id, end: "start" } as const;
const model: ModelState["elements"] = { [one.id]: one, [two.id]: two, [a.id]: a, [b.id]: b };

it("combines measured plan distance with absolute elevation across storeys without edits", () => {
  const before = JSON.stringify(model);
  const result = measureRunEnds(model, startA, startB);
  if (result.kind !== "measured") throw new Error(result.reason);
  expect(to(result.distance, "mm")).toBe(5000);
  expect(to(result.inPlan, "mm")).toBe(3000);
  expect(to(result.elevationDifference, "mm")).toBe(4000);
  expect(JSON.stringify(model)).toBe(before);
});

it("distinguishes an ambiguous repeated anchor from two real, coincident ends", () => {
  expect(measureRunEnds(model, startA, startA)).toEqual({ kind: "unavailable", reason: "same_anchor" });
  const touching = { ...b, start: a.start, levelId: a.levelId };
  const result = measureRunEnds({ ...model, [b.id]: touching }, startA, startB);
  expect(result.kind === "measured" && to(result.distance, "mm")).toBe(0);
});

it("never backs into a number when a target or its level is gone", () => {
  expect(measureRunEnds({ [one.id]: one, [a.id]: a }, startA, startB)).toEqual({ kind: "unavailable", reason: "missing_run" });
  expect(measureRunEnds({ [one.id]: one, [a.id]: a, [b.id]: b }, startA, startB)).toEqual({ kind: "unavailable", reason: "missing_level" });
  expect(measureRunEnds(model, startA, { elementId: two.id, end: "start" })).toEqual({ kind: "unavailable", reason: "not_run" });
  const broken = { ...b, end: { x: 0, y: 0, z: NaN } };
  expect(measureRunEnds({ ...model, [b.id]: broken }, startA, { ...startB, end: "end" })).toEqual({ kind: "unavailable", reason: "missing_position" });
});
