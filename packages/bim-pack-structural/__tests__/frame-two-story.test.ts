/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS, type Command } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { readSheet } from "../src/fabrication/checks";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { frameSolids } from "../src/fabrication/frame-solids";
import { KIND_DESIGNS, KINDS_JOB, kindsFrame } from "./connection-kinds-kit";
import { run } from "./shear-plate-kit";
import { BASE, SPECIFICATIONS } from "./steel-frame-kit";

/**
 * An L-shaped building of two floors on unequal bays, far from the origin and turned 17 degrees. It shares no name, spacing or count
 * with the small building. One corner has no column, and a floor beam reaches a column between its ends.
 */
const FT = 304.8, IN = 25.4, TURN = (17 * Math.PI) / 180, X = [0, 17.25, 42.5] as const, Y = [0, 22, 36.5] as const, FLOORS = [["LOW", 11.5], ["HIGH", 24]] as const;
const at = (x: number, y: number) => ({ x: (-3100 + x * Math.cos(TURN) - y * Math.sin(TURN)) * FT, y: (940 + x * Math.sin(TURN) + y * Math.cos(TURN)) * FT });
const POSTS = X.flatMap((_, i) => Y.flatMap((__, j) => (i === 2 && j === 2 ? [] : [[i, j] as const]))), post = (i: number, j: number) => `post-${i}${j}`;
const steel = (id: string, section: string, more: Record<string, string> = {}) => ({ "struct.section": section, "struct.grade": "A992", mark: id.toUpperCase(), ...more });
const ground = asElementId("GROUND"), joints: { beam: string; end: "start" | "end"; specification: string }[] = [], spans: string[] = [], commands: Command[] = [
  { type: "create_level", levelId: ground, name: "Ground", elevationMm: 100 * FT },
  ...FLOORS.map(([name, up]): Command => ({ type: "create_level", levelId: asElementId(name), name: `${name} FLOOR`, elevationMm: (100 + up) * FT })),
  ...POSTS.map(([i, j]): Command => ({ type: "create_element", elementId: asElementId(post(i, j)), levelId: ground, kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(X[i] ?? 0, Y[j] ?? 0), rotationDeg: 17 }, size: { heightMm: 25 * FT }, values: steel(post(i, j), "W10X33") })),
];
function span(id: string, floor: string, section: string, specification: string, from: readonly [number, number], to: readonly [number, number], more: Record<string, string> = {}): void {
  spans.push(id); joints.push({ beam: id, end: "start", specification }, { beam: id, end: "end", specification });
  commands.push({ type: "create_element", elementId: asElementId(id), levelId: asElementId(floor), kind: "beam", classId: "struct.beam_steel", material: "steel", placement: { kind: "line", start: at(...from), end: at(...to) }, baseOffsetMm: 0, values: steel(id, section, more) });
}
for (const [floor] of FLOORS) {
  const f = floor[0]?.toLowerCase();
  for (const [i, x] of X.entries()) for (const j of i === 2 ? [0] : [0, 1]) span(`${f}g${i}${j}`, floor, "W18X35", "flange", [x, Y[j] ?? 0], [x, Y[j + 1] ?? 0]);
  for (const [j, y] of Y.entries()) for (const i of j === 2 ? [0] : [0, 1]) span(`${f}b${i}${j}`, floor, "W12X26", "web", [X[i] ?? 0, y], [X[i + 1] ?? 0, y]);
  span(`${f}j0`, floor, "W12X26", "girder", [0, 9], [17.25, 9], { "struct.start_support": `${f}g00`, "struct.end_support": `${f}g10` });
}
for (const [i, x] of X.entries()) commands.push({ type: "create_element", elementId: asElementId(`line-${i}`), levelId: ground, kind: "grid", placement: { kind: "line", start: at(x, -5), end: at(x, 41) }, label: String(7 + i) });
for (const [j, y] of Y.entries()) commands.push({ type: "create_element", elementId: asElementId(`line-${"MNP"[j]}`), levelId: ground, kind: "grid", placement: { kind: "line", start: at(-5, y), end: at(47, y) }, label: "MNP"[j] ?? "" });
const model = commands.reduce(run, { modelId: "two-floors", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS } as ModelState);
const JOB2 = { members: [...POSTS.map(([i, j]) => post(i, j)), ...spans], specifications: { ...SPECIFICATIONS, foot: BASE }, joints, bases: POSTS.map(([i, j]) => ({ column: post(i, j), specification: "foot" })), columnBases: "in_this_job", fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" } };
const made = (m: ModelState, job: unknown): FramePackage => { const r = framePackage(m, job, { timeStamp: "2026-12-31T00:00:00Z" }); if ("problems" in r) throw new Error(r.problems.join("\n")); return r; };

describe("an L-shaped building of two floors", () => {
  const p = made(model, JOB2), m = JSON.parse(String(p.files.find((f) => f.name.endsWith("_job-manifest.json"))?.data)) as { readonly holes: readonly { readonly joint: string; readonly piece: string; readonly at: readonly number[] }[]; readonly pieces: readonly { readonly id: string; readonly lengthMm: number }[] };
  const words = (part: string) => p.files.filter((f) => f.name.includes(part)).map((f) => readSheet(f.data as Uint8Array).map((t) => t.text));
  it("makes it whole, with every count from the framing", () => {
    expect(p.report.joints.filter((j) => j.geometry !== "ready")).toEqual([]);
    expect(p.report.complete).toBe(true);
    // On each floor 5 girders, 5 beams and 1 filler, with a plate at each end. Each of the 8 bases has a plate and 4 washers.
    const plates = 2 * 11 * 2 + 8;
    expect(p.report.totals).toMatchObject({ pieces: 8 + 22 + plates + 8 * 4, bolts: 2 * (5 * 2 * 4 + 5 * 2 * 3 + 2 * 3), anchorRods: 32 });
    for (const id of ["post-00", "post-21"]) expect((m.pieces.find((q) => q.id === id)?.lengthMm ?? 0) / IN).toBeCloseTo(25 * 12 - 0.75, 4);
  });

  it("puts the holes of both floors where the building was turned and moved to", () => {
    for (const [f, up] of [["l", 111.5], ["h", 124]] as const) {
      // The girder from (0, 0) to (0, 22): bolts 3 in from the flange of a column 9.73 in deep, the first 4 1/4 in under the top of the steel.
      const got = m.holes.filter((h) => h.joint === `${f}g00:start` && h.piece === `${f}g00`).map((h) => h.at), line = at(0, (9.73 / 2 + 3) / 12);
      expect(got).toHaveLength(4);
      const zs = got.map((q) => (q[2] ?? 0) / IN).sort((a, b) => b - a);
      zs.forEach((z, i) => expect(z).toBeCloseTo(up * 12 - 4.25 - 3 * i, 1));
      // Hole centers are at the middle of the web, on the girder's own line.
      for (const q of got) expect(Math.hypot((q[0] ?? 0) - line.x, (q[1] ?? 0) - line.y)).toBeLessThan(6);
    }
  });

  it("draws each floor on its own plan, with the height of its steel, and every line of posts", () => {
    const plans = words("plan-beam-tops");
    expect(plans.map((w) => w.filter((t) => t.startsWith("B2 W12x26 ")))).toEqual([["B2 W12x26 [+111'-6\"]"], ["B2 W12x26 [+124'-0\"]"]]);
    for (const w of plans) expect(w).toEqual(expect.arrayContaining(["17'-3\"", "25'-3\"", "42'-6\"", "14'-6\"", "36'-6\"", "7", "8", "9", "M", "N", "P"]));
    expect(p.files.filter((f) => /_grid-[789MNP]_E-\d+\.pdf$/.test(f.name))).toHaveLength(6);
  });

  it("leaves out a post nobody asked for, and says which beams have nothing to stand on", () => {
    const r = made(model, { ...JOB2, members: JOB2.members.filter((id) => id !== "post-21"), bases: JOB2.bases.filter((b) => b.column !== "post-21") });
    expect(r.report.complete).toBe(false);
    const open = r.report.joints.filter((j) => j.geometry !== "ready");
    expect(open.map((j) => j.id).sort()).toEqual(["hb11:end", "hg20:end", "lb11:end", "lg20:end"]);
    for (const j of open) expect(j.reasons.join()).toMatch(/post-21|no support|not in this job/i);
    expect(r.report.members.filter((q) => q.state === "withheld").map((q) => q.id).sort()).toEqual(["hb11", "hg20", "lb11", "lg20"]);
  });
});

describe("one joint of every kind", () => {
  it("counts each kind's plates, angles, bolts and welds as its design says", () => {
    const s = frameSolids(kindsFrame(), KINDS_JOB);
    if ("problems" in s) throw new Error(s.problems.join("\n"));
    const at = (joint: string, kind: string) => s.solids.filter((q) => q.connection === joint && q.kind === kind).length;
    expect([s.complete, s.open, s.withheld]).toEqual([true, [], []]);
    // 4 rows on 2 lines; 2 flange plates with 3 rows on 2 lines and a web plate with 4 bolts; a pair of angles with 3 bolts to the beam and 3 on each leg.
    expect([at("kg0:start", "plate"), at("kg0:start", "bolt")]).toEqual([1, KIND_DESIGNS.end_plate.boltRows * 2]);
    expect([at("kg1:start", "plate"), at("kg1:start", "bolt")]).toEqual([3, 2 * 3 * 2 + 4]);
    expect([at("kb00:start", "plate"), at("kb00:start", "bolt")]).toEqual([2, 3 + 2 * 3]);
    expect([at("kf0:end", "plate"), at("kf0:end", "bolt")]).toEqual([2, 2 + 2 * 2]);
  });

  it("covers no bolts that two connections share through one web, and says so for both", () => {
    const r = made(kindsFrame({ tieDrop: [0, 0] }), KINDS_JOB), open = r.report.joints.filter((j) => j.geometry !== "ready");
    expect(r.report.complete).toBe(false);
    // The two ties that meet at each middle column, one from each side of its web.
    expect(open.map((j) => j.id).sort()).toEqual(["kb00:end", "kb01:end", "kb10:start", "kb11:start"]);
    for (const j of open) { expect(j.geometry).toBe("unsupported"); expect(j.reasons.join()).toMatch(/Bolts shared by two connections are not covered/); }
  });
});
