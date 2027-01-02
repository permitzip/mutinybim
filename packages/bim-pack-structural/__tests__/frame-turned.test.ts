// SPDX-License-Identifier: Apache-2.0
import type { ModelState } from "@permitzip/bim-kernel/types";
import { framePackage, type FrameOptions, type FramePackage } from "../src/fabrication/frame-package";
import { connectionsFrame, FT, IN, LINKS_JOB, type ConnectionsFrameOptions } from "./connections-kit";
import { mixedFrame, mixedJob } from "./mixed-profiles-kit";
import { BUILDING_JOB, GRIDS, NORTH, steelFrame } from "./steel-frame-kit";

/**
 * The same made-up building put down elsewhere in the model, turned. Its steel must not change, and every place in its
 * files must be the unturned one moved the same way. That way is written out here, not taken from the program.
 */
const options: FrameOptions = { timeStamp: "2026-12-31T00:00:00Z" };
const build = (o: ConnectionsFrameOptions = {}): FramePackage => { const p = framePackage(connectionsFrame(o), LINKS_JOB, options); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
const text = (p: FramePackage, end: string): string => { const f = p.files.find((x) => x.name.endsWith(end)); if (typeof f?.data !== "string") throw new Error(`no ${end}`); return f.data; };
type P3 = readonly [number, number, number];
interface Placed { readonly id: string; readonly at?: P3; readonly start?: P3; readonly middle?: P3; readonly top?: P3; readonly axis?: P3; readonly axes?: { readonly along: P3 }; readonly provisionalMark?: string | null; readonly weightKg?: number }
interface Manifest { readonly pieces: readonly Placed[]; readonly holes: readonly Placed[]; readonly joints: readonly Placed[]; readonly anchorRods: readonly Placed[] }
const manifestOf = (p: FramePackage): Manifest => JSON.parse(text(p, "_job-manifest.json")) as Manifest;
const TURN = 27.3, AT = [881_234.5, -312_345.25, 3_000] as const, a = (TURN * Math.PI) / 180;
const way = ([x, y, z]: P3): P3 => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z], moved = (p: P3): P3 => { const w = way(p); return [w[0] + AT[0], w[1] + AT[1], w[2] + AT[2]]; };
const apart = (p: P3 | undefined, q: P3 | undefined): number => (p && q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : p === q ? 0 : Infinity);

/** A figure halfway between two hundredths can round either way, which can also change the order of a file's holes, so the words are held against each other in order of size. */
function sameMachineFiles(one: FramePackage, two: FramePackage): void {
  const words = (p: FramePackage, name: string): readonly string[] => { const f = p.files.find((q) => q.name === name); return typeof f?.data === "string" ? f.data.split(/\s+/) : []; };
  const figures = (w: readonly string[]) => w.map(Number).filter((v) => !Number.isNaN(v)).sort((p, q) => p - q), rest = (w: readonly string[]) => w.filter((x) => Number.isNaN(Number(x))).sort();
  for (const { name } of one.files.filter((f) => /\.(nc1|dxf)$/.test(f.name))) {
    const [w, v] = [words(one, name), words(two, name)], [p, q] = [figures(w), figures(v)];
    expect(rest(v)).toEqual(rest(w));
    expect(q).toHaveLength(p.length);
    expect(p.flatMap((x, i) => (Math.abs(x - (q[i] ?? Infinity)) < 0.0101 ? [] : [`${name}: ${x} is ${q[i]}`]))).toEqual([]);
  }
}
/** A whole model, put down turned somewhere else. */
function movedModel(m: ModelState): ModelState {
  const at = <T extends { readonly x: number; readonly y: number }>(p: T): T => { const [x, y] = moved([p.x, p.y, 0]); return { ...p, x, y }; };
  const elements = Object.fromEntries(Object.entries(m.elements).map(([id, e]) => {
    if (e?.kind === "level") return [id, { ...e, elevationMm: e.elevationMm + AT[2] }];
    if (e?.kind === "grid") return [id, { ...e, start: at(e.start), end: at(e.end) }];
    if (e?.kind === "beam" && e.placement?.kind === "line") return [id, { ...e, start: at(e.start), end: at(e.end), placement: { ...e.placement, start: at(e.placement.start), end: at(e.placement.end) } }];
    if (e?.kind === "column" && e.placement?.kind === "point") return [id, { ...e, position: at(e.position), placement: { ...e.placement, position: at(e.placement.position), rotationDeg: e.placement.rotationDeg + TURN } }];
    return [id, e];
  }));
  return { ...m, elements };
}

const plain = build(), turned = build({ turnDeg: TURN, at: AT }), was = manifestOf(plain), is = manifestOf(turned);

it("is the same steel with the same marks and machine files", () => {
  expect(turned.report.complete).toBe(true);
  expect(turned.report.totals).toEqual(plain.report.totals);
  expect(turned.files.map((f) => f.name)).toEqual(plain.files.map((f) => f.name));
  sameMachineFiles(plain, turned);
  expect(is.pieces.map((p) => [p.id, p.provisionalMark])).toEqual(was.pieces.map((p) => [p.id, p.provisionalMark]));
});

it("puts every piece, hole and joint where the building was moved to", () => {
  for (const k of ["pieces", "holes", "joints"] as const) {
    expect(is[k]).toHaveLength(was[k].length);
    was[k].forEach((p, i) => {
      const q = is[k][i];
      for (const f of ["at", "start", "middle"] as const) if (p[f]) expect(apart(q?.[f], moved(p[f]))).toBeLessThan(0.01);
      if (p.axis) expect(apart(q?.axis, way(p.axis))).toBeLessThan(1e-5);
      if (p.axes) expect(apart(q?.axes?.along, way(p.axes.along))).toBeLessThan(1e-5);
    });
  }
});

it("agrees with places worked out by hand", () => {
  // The girder on the far side starts at 0 ft, 21 ft 3 in. Its end plate stands off the 14 in deep column's flange.
  const plate = is.pieces.find((p) => p.id.startsWith("main-b0:start"));
  expect(apart(plate?.middle, moved([7 * IN + 0.3125 * IN, 21.25 * FT, 14 * FT + 0.5 * IN - 12.375 * IN]))).toBeLessThan(0.01);
});

it("draws the turned building square on its sheets, and says how it stands", () => {
  const says = turned.report.warnings.find((w) => w.includes("degrees"));
  expect(says).toMatch(/27\.3 degrees counterclockwise of the model's x/);
  expect(plain.report.warnings.some((w) => w.includes("degrees counter"))).toBe(false);
});

it("turns a job the short way round, and leaves one along the model's y as it is", () => {
  const warned = (turnDeg: number): string => build({ turnDeg }).report.warnings.find((w) => w.includes("degrees")) ?? "";
  expect(warned(90)).toBe("");
  expect(warned(100)).toMatch(/10 degrees counterclockwise/);
});

it.each([["the small building, with its bases and grid lines", () => steelFrame({ more: [...GRIDS, NORTH] }), BUILDING_JOB], ["one of each kind of section, on columns of every kind", () => mixedFrame(), mixedJob()]] as const)("moves %s", (_, model, job) => {
  const make = (m: ModelState): FramePackage => { const p = framePackage(m, job, options); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
  const one = make(model()), two = make(movedModel(model())), [w, v] = [manifestOf(one), manifestOf(two)];
  expect(two.report.totals).toEqual(one.report.totals);
  expect(two.files.map((f) => f.name)).toEqual(one.files.map((f) => f.name));
  sameMachineFiles(one, two);
  for (const k of ["pieces", "holes", "joints", "anchorRods"] as const) w[k].forEach((p, i) => { for (const f of ["at", "start", "middle", "top"] as const) if (p[f]) expect(apart(v[k][i]?.[f], moved(p[f]))).toBeLessThan(0.01); });
});
