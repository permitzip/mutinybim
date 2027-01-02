// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { framePackage, type FrameOptions, type FramePackage } from "../src/fabrication/frame-package";
import { connectionsFrame, FT, IN, LINKS_JOB, WIDE, type ConnectionsFrameOptions } from "./connections-kit";
import { ACCESS, FASTENING } from "./steel-frame-kit";

/**
 * End plates, clip angles, flange plates and bolted splices, on a frame that shares nothing with the first one. Every
 * place expected here is worked out from the frame's own lines and the stated designs, in inches, by the arithmetic
 * written out below, and never comes from the fabrication code.
 */
type Spec = Readonly<Record<string, unknown>>;
interface Hole { readonly id: string; readonly joint: string; readonly piece: string; readonly diameterMm: number; readonly at: readonly number[]; readonly axis: readonly number[] }
interface Manifest { readonly status: string; readonly pieces: readonly { readonly id: string; readonly kind: string; readonly lengthMm: number; readonly provisionalMark: string | null; readonly state: string; readonly weightKg: number }[]; readonly holes: readonly Hole[]; readonly bolts: readonly { readonly joint: string; readonly placed: string; readonly pieces: readonly string[]; readonly gripMm: number }[]; readonly welds: readonly { readonly joint: string; readonly lengthMm: number; readonly pieces: readonly string[] }[] }
const run = (o: ConnectionsFrameOptions = {}, job: unknown = LINKS_JOB, options: FrameOptions = {}) => framePackage(connectionsFrame(o), job, { timeStamp: "2026-12-31T00:00:00Z", ...options });
const made = (...a: Parameters<typeof run>): FramePackage => { const r = run(...a); if ("problems" in r) throw new Error(r.problems.join("\n")); return r; };
const refused = (...a: Parameters<typeof run>): string => { const r = run(...a); return "problems" in r ? r.problems.join("\n") : `made ${r.files.length} files`; };
const file = (p: FramePackage, name: string): string => { const f = p.files.find((x) => x.name.endsWith(name)); if (typeof f?.data !== "string") throw new Error(`no ${name}`); return f.data; };
const manifestOf = (p: FramePackage): Manifest => JSON.parse(file(p, "_job-manifest.json")) as Manifest;
const withSpecs = (changes: Readonly<Record<string, Spec>>, all: Spec = {}) => ({ ...LINKS_JOB, specifications: Object.fromEntries(Object.entries(LINKS_JOB.specifications).map(([k, v]) => [k, { ...v, ...all, ...changes[k] }])) });

const [A, B] = [0, 21.25 * 12], X = [0, 24.5 * 12, 53 * 12] as const, TOP = 14 * 12, LOW = TOP - 6;
const D = { col: WIDE.W14X90[0], colWeb: WIDE.W14X90[2], colFlange: WIDE.W14X90[3], girder: WIDE.W24X68[0], girderWeb: WIDE.W24X68[2], girderFlange: WIDE.W24X68[3], tie: WIDE.W16X31[0], tieWeb: WIDE.W16X31[2] };
/** Points in inches, in no order, against the holes of one piece at one joint. */
function expectHoles(m: Manifest, joint: string, piece: string, want: readonly (readonly [number, number, number])[]): void {
  const got = m.holes.filter((h) => h.joint === joint && h.piece === piece).map((h) => h.at.map((v) => v / IN)), left = [...got];
  expect(got).toHaveLength(want.length);
  for (const w of want) { const i = left.findIndex((g) => Math.hypot(...w.map((v, k) => v - (g[k] ?? Number.NaN))) < 0.001); expect({ want: w, found: i >= 0, among: i >= 0 ? null : left }).toEqual({ want: w, found: true, among: null }); left.splice(i, 1); }
}
const down = (n: number, from: number) => Array.from({ length: n }, (_, i) => from - 3 * i);
/** What a machine file drills in each face, from its BO blocks. */
const drilled = (nc1: string): Record<string, number> => { const out: Record<string, number> = {}; let on = false; for (const line of nc1.split(/\r?\n/)) { if (/^[A-Z]{2}$/.test(line)) { on = line === "BO"; continue; } const face = /^ {2}([vuoh]) /.exec(line)?.[1]; if (on && face) out[face] = (out[face] ?? 0) + 1; } return out; };

describe("end plates, clip angles, flange plates and splices", () => {
  const p = made(), m = manifestOf(p);
  it("makes the whole job, with every bolt, piece and weld the designs ask for", () => {
    expect(p.report.complete).toBe(true); expect(p.report.joints).toHaveLength(18);
    const count = (joint: string, placed: string) => m.bolts.filter((b) => b.joint === joint && b.placed === placed).length;
    // Rows times lines, by hand: flange plates 2 x 4 x 2 with 5 at the web; clip angles rows x 2 in the field and rows in the shop.
    for (const [joint, field, shop] of [["main-a0:start", 21, 0], ["main-a0:end", 21, 0], ["main-a2:end", 10, 0], ["main-b0:start", 10, 0], ["tie-0:start", 6, 3], ["tie-1:start", 8, 0], ["infill:end", 4, 2], ["main-a1:end:splice", 2 * 2 * 3 * 2 + 5 * 2 * 2, 0], ["post-00:end:splice", 2 * 2 * 3 * 2 + 2 * 1 * 2, 0]] as const) expect({ joint, field: count(joint, "field"), shop: count(joint, "shop") }).toEqual({ joint, field, shop });
    // Four joints with flange plates (three plates each), eight end plates less... each kind counted from the job's own list of joints.
    const kinds = LINKS_JOB.joints.reduce<Record<string, number>>((n, j) => ({ ...n, [j.specification]: (n[j.specification] ?? 0) + 1 }), {}), parts = 3 * (kinds.moment ?? 0) + (kinds.end_flange ?? 0) + (kinds.end_web ?? 0) + 2 * ((kinds.clip_web ?? 0) + (kinds.clip_girder ?? 0)) + 2 * 4;
    expect(m.pieces).toHaveLength(LINKS_JOB.members.length + parts);
    expect(m.welds).toHaveLength(3 * (kinds.moment ?? 0) + (kinds.end_flange ?? 0) + (kinds.end_web ?? 0));
    expect(file(p, "_register_checks.csv")).not.toMatch(/FAIL/);
  });

  it("puts the holes of an end plate in the plate and in the flange behind it", () => {
    const xs = D.col / 2, rows = down(5, TOP + 0.5 - 6.375);
    expectHoles(m, "main-b0:start", "post-01", rows.flatMap((z) => [2.75, -2.75].map((y) => [xs, B + y, z] as const)));
    expectHoles(m, "main-b0:start", "main-b0:start.plate", rows.flatMap((z) => [2.75, -2.75].map((y) => [xs + 0.3125, B + y, z] as const)));
    // Between two flanges, less a plate at each end.
    expect(m.pieces.find((q) => q.id === "main-b0")?.lengthMm).toBeCloseTo((X[1] - D.col - 2 * 0.625) * IN, 3);
    // Around the section: its two flanges' outsides, their edges, and the web, less the curves' corners.
    const [d, bf, tw, tf, k] = WIDE.W24X68, around = 2 * bf + 4 * tf + 2 * (bf - tw - 2 * k) + 2 * (d - 2 * tf - 2 * k) + 2 * Math.PI * k;
    expect((m.welds.find((w) => w.joint === "main-b0:start")?.lengthMm ?? 0) / IN).toBeCloseTo(around, 1);
  });

  it("puts clip angles on both sides of the web and on the column's", () => {
    const rows = down(3, LOW - 3 - 1.5), out = D.colWeb / 2, side = D.tieWeb / 2;
    expectHoles(m, "tie-0:start", "tie-0", rows.map((z) => [0, A + out + 2.25, z] as const));
    expectHoles(m, "tie-0:start", "post-00", rows.flatMap((z) => [1, -1].map((s) => [s * (side + 2.5), A, z] as const)));
    for (const s of [1, -1]) { const id = m.pieces.filter((q) => q.id.startsWith("tie-0:start.angle")).map((q) => q.id).find((i) => m.holes.some((h) => h.piece === i && Math.sign(h.at[0] ?? 0) === s)) ?? ""; expectHoles(m, "tie-0:start", id, rows.flatMap((z) => [[s * (side + 0.1875), A + out + 2.25, z] as const, [s * (side + 2.5), A + out + 0.1875, z] as const])); }
    // A lower beam at a girder's web, held by name.
    const web = D.girderWeb / 2, w = 0.23 / 2;
    expectHoles(m, "infill:start", "main-a0", down(2, TOP - 4 - 3 - 1.5).flatMap((z) => [1, -1].map((s) => [10 * 12 + s * (w + 2.25), A, z] as const)));
    expect(m.pieces.find((q) => q.id === "infill")?.lengthMm).toBeCloseTo((B - A - 2 * (web + 0.5)) * IN, 3);
  });

  it("puts flange plates over and under the beam, with the web's own plate", () => {
    const from = D.col / 2 + 0.5 + 2, xs = [0, 1, 2, 3].map((i) => from + 3 * i), both = (z: number) => xs.flatMap((x) => [2.75, -2.75].map((y) => [x, A + y, z] as const));
    expectHoles(m, "main-a0:start", "main-a0:start.top", both(TOP + 0.375)); expectHoles(m, "main-a0:start", "main-a0:start.bottom", both(TOP - D.girder - 0.375));
    const web = m.holes.filter((h) => h.joint === "main-a0:start" && h.piece === "main-a0" && Math.abs(h.axis[1] ?? 0) > 0.9).map((h) => (h.at[2] ?? 0) / IN).sort((a, b) => b - a);
    web.forEach((z, i) => expect(z).toBeCloseTo(TOP - 5.5 - 3 * i, 3)); expect(web).toHaveLength(5);
    expect(m.welds.filter((w) => w.joint === "main-a0:start").map((w) => w.lengthMm / IN).sort((a, b) => a - b)).toEqual([17, 17, 30].map((v) => expect.closeTo(v, 4)));
  });

  it("splices a girder and a column, with loose plates and the gap taken from both", () => {
    const at = X[1] + 9 * 12, offs = [0, 1, 2].map((i) => 0.25 + 1.5 + 3 * i), xs = [...offs, ...offs.map((v) => -v)];
    expectHoles(m, "main-a1:end:splice", "main-a1:end:splice.ft", xs.flatMap((x) => [2.75, -2.75].map((y) => [at + x, A + y, TOP + 0.3125] as const)));
    expect(m.pieces.find((q) => q.id === "main-a1")?.lengthMm).toBeCloseTo((9 * 12 - D.col / 2 - 0.5 - 0.25) * IN, 3);
    expect(m.bolts.filter((b) => b.joint === "main-a1:end:splice" && b.pieces.length === 3)).toHaveLength(20);
    expect(m.bolts.find((b) => b.joint === "main-a1:end:splice" && b.pieces.length === 3)?.gripMm).toBeCloseTo((D.girderWeb + 0.75) * IN, 3);
    expect([m.pieces.find((q) => q.id === "post-00")?.lengthMm, m.pieces.find((q) => q.id === "post-00-upper")?.lengthMm]).toEqual([expect.closeTo(17 * FT, 3), expect.closeTo(12 * FT, 3)]);
    const loose = m.pieces.filter((q) => q.id.includes(":splice.")); expect(loose).toHaveLength(8);
  });

  it("drills every face a machine file has holes in", () => {
    const of = (id: string, kind: string) => drilled(file(p, `_${kind}_${m.pieces.find((q) => q.id === id)?.provisionalMark}.nc1`));
    // The girder between two columns: two sets of eight in each flange, five at each end of the web, and four of the infill's angles.
    expect(of("main-a0", "beam")).toEqual({ v: 14, o: 16, u: 16 });
    // The spliced column: six in each flange, two in the web, eight of the tie's angles less none, and the girder's plates are welded.
    expect(of("post-00", "column")).toEqual({ v: 6 + 2, o: 6, u: 6 });
    expect(of("main-b0", "beam")).toEqual({ v: 4 });
  });

  it("says what stands where a bolt has to go in", () => {
    const job = withSpecs({}, { fastening: { ...FASTENING, access: ACCESS } }), r = made({}, job), of = (id: string, q: string) => r.report.joints.find((j) => j.id === id)?.boltAccess?.answers.find((a) => a.question === q);
    // The field bolt goes in 2 1/2" off the web's face. The shop bolt's end stands out an angle, a washer and what is left of 2 1/2" past it.
    const grip = D.tieWeb + 0.75, end = 0.375 + 0.125 + (2.5 - grip - 0.125), entry = of("tie-0:start", "entry");
    expect(entry).toMatchObject({ result: "FAIL", part: "a shop bolt at tie-0:start" }); expect((entry?.radial?.available ?? 0) / IN).toBeCloseTo(2.5 - end, 3);
    // Seen from the angle's face, its nut starts 2 1/4" less the angle and half a nut out.
    expect((entry?.axial?.available ?? 0) / IN).toBeCloseTo(2.25 - 0.375 - 0.75, 1);
    expect(r.report.joints.find((j) => j.id === "tie-1:start")).toMatchObject({ geometry: "ready", boltAccess: { result: "PASS" } });
    expect(r.report.complete).toBe(false);
    expect(refused({}, { ...job, output: "complete_job" })).toMatch(/not complete|made/);
  });
});

describe("designs that do not fit, or are not covered", () => {
  const reasons = (job: unknown, o: ConnectionsFrameOptions = {}) => { const r = run(o, job); return "problems" in r ? r.problems.join("\n") : r.report.joints.flatMap((j) => j.reasons.map((w) => `${j.id}: ${w}`)).join("\n"); };
  it.each([
    ["end_flange", { plateAboveBeam: 1.75 * IN, firstRowBelowPlateTop: 6.375 * IN }, /stops above the beam's lower flange/],
    ["end_flange", { plateWidth: 9 * IN }, /not wide enough for the weld/],
    ["end_flange", { plateWidth: 15 * IN }, /wider than post-\d+'s flange/],
    ["end_flange", { boltLength: 1.25 * IN }, /no longer than the steel/],
    ["end_web", { support: "column_flange" }, /its design is for a column_flange|a design for a column_flange/],
    ["clip_web", { angleTopBelowBeamTop: 0.5 * IN }, /run into tie-\d's flange/],
    ["moment", { plateLength: 12 * IN }, /plateLength is not the web design's/],
    ["moment", { boltGauge: 8.25 * IN, plateWidth: 10 * IN, boltEndEdge: 1.5 * IN }, /through the edge of main-/],
    ["splice_beam", { flangePlateWidth: 9.5 * IN }, /wider than the flanges/],
    ["splice_beam", { webPlateHeight: 22 * IN }, /web plates run into the curve/],
  ] as const)("refuses %s changed to %j", (name, change, why) => { expect(reasons(withSpecs({ [name]: change as Spec }))).toMatch(why); });

  it("withholds both members of a splice with no design, and says so", () => {
    const { splice_column: _, ...specifications } = LINKS_JOB.specifications, r = made({}, { ...LINKS_JOB, specifications, splices: LINKS_JOB.splices.filter((s) => s.specification !== "splice_column") });
    expect(r.report.complete).toBe(false);
    const m = manifestOf(r); for (const id of ["post-00", "post-00-upper"]) expect(m.pieces.find((q) => q.id === id)?.state).not.toBe("included");
  });

  it("writes nothing when a file differs from the design", () => {
    expect(refused({}, LINKS_JOB, { tamper: (c) => ({ ...c, pieces: c.pieces.map((q) => ("nc1" in q && q.nc1 && /BO\r?\n {2}o /.test(q.nc1) ? { ...q, nc1: q.nc1.replace(/(BO\r?\n) {2}o [^\n]*\n/, "$1") } : q)) }) })).toMatch(/NC1 file \w+:.*hole/);
    expect(refused({}, LINKS_JOB, { tamper: (c) => ({ ...c, ifc: c.ifc.replace(/IFCMECHANICALFASTENER\([^\n]*\n/, "IFCMECHANICALFASTENER();\n") }) })).toMatch(/3D model|IFC/);
    // Two field sheets that are the same: some joints are drawn twice and others not at all.
    expect(refused({}, LINKS_JOB, { tamper: (c) => { const field = c.sheets.filter((s) => s.kind === "field"); expect(field.length).toBeGreaterThan(1); return { ...c, sheets: c.sheets.map((s) => (s === field[1] ? { ...s, pdf: field[0]?.pdf ?? s.pdf } : s)) }; } })).toMatch(/two details|every joint once/);
  });
});
