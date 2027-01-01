// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { readSheet } from "../src/fabrication/checks";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { ACCESS, BASE, FASTENING, gridFrame, JOB, SPECIFICATIONS } from "./steel-frame-kit";
import { catalogue } from "./mixed-profiles-kit";

/**
 * Beams on rectangular tube columns, HSS8X4X1/4, by a plate welded to the column's wall. A tube has no web to come in to, so a beam
 * stops at the wall it meets: 4 in from the column's middle on the 4 in wide side and 2 in on the 8 in wide one. Every place here is that arithmetic.
 */
const IN = 25.4, TURN = 17, wall = { ...SPECIFICATIONS.flange, support: "column_wall", plateHeight: 9 * IN, boltRows: 3, plateTopBelowBeamTop: 1.625 * IN, firstBoltBelowBeamTop: 3.125 * IN } as const;
const base = { ...BASE, plateLength: 14 * IN, plateWidth: 14 * IN, rodSpacingAlongDepth: 11 * IN, rodSpacingAcross: 9 * IN };
const frame = gridFrame({ across: 2, up: 1, bayFt: [16, 21], fillers: [], turnDeg: TURN, column: "HSS8X4X1/4" });
const columns = frame.members.filter((m) => m.startsWith("c")), job = {
  ...JOB, members: frame.members, specifications: { wall, base }, joints: frame.joints.map((j) => ({ ...j, specification: "wall" })), shapes: { catalogue: catalogue(), tubeWall: "design" },
  columnBases: "in_this_job", bases: columns.map((column) => ({ column, specification: "base" })),
};
const run = (j: unknown = job) => framePackage(frame.model, j, { timeStamp: "2026-12-31T00:00:00Z" });
interface Manifest { readonly pieces: readonly { readonly id: string; readonly lengthMm: number }[]; readonly holes: readonly { readonly joint: string; readonly piece: string; readonly at: readonly number[] }[]; readonly welds: readonly { readonly joint: string; readonly lengthMm: number }[] }

describe("beams on tube columns", () => {
  const p = run(); if ("problems" in p) throw new Error(p.problems.join("\n"));
  const made: FramePackage = p, text = (end: string) => String(made.files.find((f) => f.name.endsWith(end))?.data), m = JSON.parse(text("_job-manifest.json")) as Manifest;

  it("makes the whole job", () => {
    expect(made.report.complete).toBe(true); expect(made.report.joints.map((j) => j.position)).toEqual(made.report.joints.map(() => "column_wall")); expect(text("_register_checks.csv")).not.toMatch(/FAIL/);
    expect(made.report.totals).toMatchObject({ pieces: 6 + 7 + 14 + 6 + 24, bolts: 14 * 3, anchorRods: 24 });
  });

  it("stops each beam half an inch off the wall it meets", () => {
    const long = (id: string) => (m.pieces.find((q) => q.id === id)?.lengthMm ?? 0) / IN;
    expect(long("g00")).toBeCloseTo(21 * 12 - 2 * 4.5, 6); expect(long("b00")).toBeCloseTo(16 * 12 - 2 * 2.5, 6);
  });

  it("drills the beams three inches past the wall, on lines turned with the building", () => {
    const t = (TURN * Math.PI) / 180, at = (x: number, y: number, z: number) => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t), z], top = 12 * 12;
    const holes = (joint: string, piece: string) => m.holes.filter((h) => h.joint === joint && h.piece === piece).map((h) => h.at.map((v) => v / IN)).sort((a, b) => (b[2] ?? 0) - (a[2] ?? 0));
    const same = (got: readonly (readonly number[])[], want: readonly (readonly number[])[]) => { expect(got).toHaveLength(want.length); want.forEach((w, i) => w.forEach((v, k) => expect(got[i]?.[k]).toBeCloseTo(v, 3))); };
    const rows = [0, 1, 2].map((i) => top - 3.125 - 3 * i);
    same(holes("g00:start", "g00"), rows.map((z) => at(0, 7, z))); same(holes("b00:start", "b00"), rows.map((z) => at(5, 0, z))); same(holes("b00:end", "b00"), rows.map((z) => at(16 * 12 - 5, 0, z)));
    expect(m.holes.filter((h) => /^c\d\d$/.test(h.piece))).toEqual([]);
  });

  it("answers for the room round every bolt", () => {
    const r = run({ ...job, specifications: { base, wall: { ...wall, fastening: { ...FASTENING, access: ACCESS } } } }); if ("problems" in r) throw new Error(r.problems.join("\n"));
    expect([...new Set(r.report.joints.map((j) => j.boltAccess?.result))]).toEqual(["PASS"]);
  });

  it("dimensions the rods of two kinds of base plate on one anchor rod plan", () => {
    const wide = { ...base, plateLength: 15 * IN, plateWidth: 15 * IN, rodSpacingAcross: 11 * IN }, r = run({ ...job, specifications: { wall, base, wide }, bases: columns.map((column, i) => ({ column, specification: i < 2 ? "wide" : "base" })) });
    if ("problems" in r) throw new Error(r.problems.join("\n"));
    const words = readSheet(r.files.find((f) => f.name.includes("anchor-rods"))?.data as Uint8Array).map((t) => t.text), count = (word: string) => words.filter((w) => w === word).length;
    // From the center line to a rod, both ways: 5 1/2 in along both plates and across the wide one, and 4 1/2 in across the other.
    expect([count('5 1/2"'), count('4 1/2"')]).toEqual([6, 2]);
  });

  it("refuses a plate too wide for the flat of the wall, and a design for a flange", () => {
    const why = (j: unknown) => { const r = run(j); return "problems" in r ? r.problems.join("\n") : r.report.joints.flatMap((j) => (j.geometry === "ready" ? [] : j.reasons)).join("\n"); };
    expect(why({ ...job, specifications: { base, wall: { ...wall, plateThickness: 1.25 * IN, boltLength: 3 * IN } } })).toMatch(/wider than c\d\d's wall between its corners/);
    expect(why({ ...job, specifications: { base, wall: { ...wall, support: "column_flange" } } })).toMatch(/a design for a column_flange. This joint is a column_wall/);
  });
});
