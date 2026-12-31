/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, type Command } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { checkDxf, readNc1, readSheet } from "../src/fabrication/checks";
import type { FrameCoreResult } from "../src/fabrication/core.js";
import { MANIFEST_NAME } from "../src/fabrication/frame-manifest";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { RECORD_NAME, type JobRecord } from "../src/fabrication/frame-record";
import { run } from "./shear-plate-kit";
import { BASE, BUILDING_JOB, COPED, GRIDS, gridFrame, JOB, SPECIFICATIONS, steelFrame } from "./steel-frame-kit";

/** A whole one-story building: its pieces, bases, erection drawings, 3D model and registers, and what a second issue changes. */
const IN = 25.4, DAY = "2026-12-30T00:00:00Z", model = steelFrame({ more: GRIDS });
type Tamper = (c: FrameCoreResult) => FrameCoreResult;
const made = (input: unknown = BUILDING_JOB, m: ModelState = model): FramePackage => {
  const r = framePackage(m, input, { timeStamp: DAY });
  if ("problems" in r) throw new Error(r.problems.join("\n"));
  return r;
};
const refused = (input: unknown, m: ModelState = model, tamper?: Tamper): string => {
  const r = framePackage(m, input, { timeStamp: DAY, ...(tamper ? { tamper } : {}) });
  return "problems" in r ? r.problems.join("\n") : "NOT REFUSED";
};
const data = (p: FramePackage, part: string): string | Uint8Array => { const f = p.files.find((q) => q.name.includes(part)); if (!f) throw new Error(`no ${part}`); return f.data; };
const wordsOn = (p: FramePackage, part: string): readonly string[] => readSheet(data(p, part) as Uint8Array).map((t) => t.text);
const whole = made();

describe("a one-story building", () => {
  it("counts and weighs every piece as the arithmetic says", () => {
    expect(whole.report.complete).toBe(true);
    // 15 members, 18 single plates, 6 base plates and 24 washers. Each column foot is cut back by its 3/4 in plate.
    expect(whole.report.totals).toMatchObject({ pieces: 15 + 18 + 6 + 24, bolts: 3 * 2 * 4 + 4 * 2 * 3 + 2 * 2 * 3, anchorRods: 24, holes: 2 * (24 + 24 + 12) + 24 + 24 });
    const of = (mark: string) => whole.report.pieces.find((p) => p.provisionalMark === mark);
    expect((of("c1")?.lengthMm ?? 0) / IN).toBeCloseTo(13 * 12 - 0.75, 4);
    expect(whole.report.pieces.find((p) => p.piece === "base plate")).toMatchObject({ quantity: 6, grade: "A36" });
    // Steel at 490 lb/ft3 is 7849 kg/m3.
    expect((whole.report.pieces.find((p) => p.piece === "base plate")?.weightKg ?? 0) / (15 * 15 * 0.75 * IN ** 3 * 7849e-9)).toBeCloseTo(1, 2);
    expect(whole.report.pieces.find((p) => p.piece === "plate washer")).toMatchObject({ quantity: 24 });
  });

  it("copes the beam where its design says, in the machine file and in the 3D model", () => {
    const mark = whole.report.pieces.find((p) => p.piece === "beam" && p.quantity === 1 && wordsOn(whole, `beam_${p.provisionalMark}.pdf`).some((t) => t.startsWith("Cope")))?.provisionalMark;
    const web = readNc1(String(data(whole, `beam_${mark}.nc1`))).outlines["v"] ?? [];
    // 3 in along the beam and 1 1/2 in down, at both ends.
    expect(web.some((p) => Math.abs(p.x - 3 * IN) < 0.01)).toBe(true);
    expect(wordsOn(whole, `beam_${mark}.pdf`).filter((t) => t === "Cope 3\" x 1 1/2\", R1/2\"")).toHaveLength(2);
  });

  it("writes the whole set of drawings, files and registers", () => {
    const kinds = new Map<string, number>();
    for (const d of whole.report.drawings) kinds.set(d.kind, (kinds.get(d.kind) ?? 0) + 1);
    expect(Object.fromEntries(kinds)).toEqual({ piece: 11, assembly: 6, plan: 1, elevation: 5, field: 4, anchor: 1 });
    expect(new Set(whole.report.drawings.map((d) => d.number)).size).toBe(28);
    for (const d of whole.report.drawings) expect(whole.files.map((f) => f.name)).toContain(d.file);
    expect([".nc1", ".dxf", ".ifc", ".csv", ".json"].map((e) => whole.files.filter((f) => f.name.endsWith(e)).length)).toEqual([11, 6, 1, 6, 1]);
  });

  it("sets each base out from its own grid lines", () => {
    const words = wordsOn(whole, "anchor-rods");
    for (const place of ["A/1", "A/2", "A/3", "B/1", "B/2", "B/3"]) expect(words.filter((w) => w === place)).toHaveLength(1);
    // 12 in into the concrete, 1 1/2 in of grout, the 3/4 in plate and 3 in above it.
    expect(words).toEqual(expect.arrayContaining(["24", "1'-5 1/4\"", "F1554 Gr 36", "+0'-0 3/4\"", "11\""]));
  });

  it("reports what is left out and what no check covers", () => {
    expect(whole.report.exceptions.filter((x) => x.kind === "missing_input" || x.kind === "withheld")).toEqual([]);
    expect(whole.report.exceptions.map((x) => x.says).join("\n")).toMatch(/No connection strength/);
    const open = made({ ...BUILDING_JOB, bases: BUILDING_JOB.bases.slice(1) });
    expect(open.report).toMatchObject({ complete: false, exceptions: expect.arrayContaining([expect.objectContaining({ kind: "missing_input", about: "c00:base" }), expect.objectContaining({ kind: "withheld", about: "c00" })]) });
    expect(String(data(open, "register_exceptions"))).toMatch(/c00:base/);
  });

  it("says places are from the model's origin when no grid line passes through the columns", () => {
    const p = made(BUILDING_JOB, steelFrame());
    expect(p.report.drawings.some((d) => d.kind === "elevation")).toBe(false);
    expect(wordsOn(p, "anchor-rods")).toContain("Places in brackets are from the origin of the model.");
    expect(p.report.exceptions.some((x) => x.about === "grid lines")).toBe(true);
  });

  it("keeps a deep girder's name off its own top line, and other names off the level's height", () => {
    const words = readSheet(data(whole, "grid-1") as Uint8Array), at = (s: string) => { const w = words.find((t) => t.text === s); if (!w) throw new Error(`no ${s}`); return w; };
    // The level line is 0.8 mm under the level's name, and at the girder's top.
    const top = at("beam tops").y - 0.8, height = at("+12'-0\"");
    expect(at("G0 B6 W18x35").y - top).toBeGreaterThan(0.8);
    expect(height.y - at("B01 B3 W12x26").y).toBeGreaterThan(3);
  });

  it("shows only the levels its members stand on, among all those of a shared model", () => {
    const more: Command[] = ["Ceiling", "Ceiling of another building"].map((name, i) => ({ type: "create_level", levelId: `other-${i}`, name, elevationMm: 3000 + i * 40 }));
    const p = made(BUILDING_JOB, steelFrame({ more: [...GRIDS, ...more] }));
    expect(p.report.drawings).toHaveLength(28);
    for (const d of p.report.drawings.filter((q) => q.kind === "elevation")) expect(wordsOn(p, d.file).join("|")).not.toContain("Ceiling");
  });

  it("goes on to a second anchor rod plan when the table is full", () => {
    const { model: m, members, joints } = gridFrame({ across: 6, up: 4, bayFt: [25, 30], fillers: [] });
    const p = made({ ...JOB, members, joints, columnBases: "in_this_job", specifications: { ...SPECIFICATIONS, base: BASE }, bases: members.filter((id) => id.startsWith("c")).map((column) => ({ column, specification: "base" })) }, m);
    expect(p.report.totals.anchorRods).toBe(35 * 4);
    expect(p.report.drawings.filter((d) => d.kind === "anchor").map((d) => d.number)).toEqual(["AR-1", "AR-2"]);
  });
});

describe("what a base and a cope refuse", () => {
  const base = (change: object) => ({ ...BUILDING_JOB, specifications: { ...BUILDING_JOB.specifications, base: { ...BASE, ...change } } });
  const said = (input: object) => { const r = framePackage(model, input, { timeStamp: DAY }); return "problems" in r ? r.problems.join("\n") : [...r.report.bases, ...r.report.joints].flatMap((b) => b.reasons).join("\n"); };
  it.each<[string, object, RegExp]>([
    ["a size left out", base({ rodEmbedment: undefined }), /rodEmbedment/],
    ["rods off the plate", base({ rodSpacingAcross: 15 * IN }), /plate/],
    ["rods under the column's flange", base({ rodSpacingAlongDepth: 8 * IN, rodSpacingAcross: 6 * IN }), /column|flange|washer/],
    ["a misspelled size", base({ plateLong: 1 }), /plateLong/],
    ["a cope with no size", { ...BUILDING_JOB, specifications: { ...BUILDING_JOB.specifications, coped: { ...COPED, copeDepth: undefined } } }, /copeDepth/],
  ])("%s", (_name, input, why) => expect(said(input)).toMatch(why));
});

describe("planted errors in the building", () => {
  const inFile = (from: RegExp, to: string): Tamper => (c) => ({ ...c, ifc: c.ifc.replace(from, to) }), piece = (kind: string, edit: (p: FrameCoreResult["parts"][number]) => object): Tamper => (c) => { let done = false; return { ...c, parts: c.parts.map((p) => (!done && p.id.includes(kind) ? (done = true, { ...p, ...edit(p) }) : p)) }; };
  const sheets = (kind: string, edit: (list: FrameCoreResult["sheets"]) => FrameCoreResult["sheets"]): Tamper => (c) => ({ ...c, sheets: [...c.sheets.filter((s) => s.kind !== kind), ...edit(c.sheets.filter((s) => s.kind === kind))] });
  it.each<[string, Tamper, RegExp]>([
    ["a rod left out", (c) => ({ ...c, bolts: c.bolts.filter((_b, i) => i !== c.bolts.findIndex((q) => q.kind === "ANCHORBOLT")) }), /rods|bolts/],
    ["a base plate's hole moved", piece(":base", (p) => ({ holes: p.holes.map((h, i) => (i ? h : { ...h, world: [h.world[0] + 0.5, h.world[1], h.world[2]] as const })) })), /base plate at c00 has a hole/],
    ["a cope left out", (c) => ({ ...c, copes: c.copes.slice(1) }), /cope/],
    ["a piece moved in the 3D model", inFile(/(=IFCCARTESIANPOINT\(\()(\d+\.\d*),(\d+\.\d*),(\d+\.\d*)/, "$1$2,$39,$4"), /3D model file/],
    ["a hole gone from the 3D model", inFile(/#\d+=IFCRELVOIDSELEMENT\([^\n]*\n/, ""), /openings in/],
    ["a piece without its label in the 3D model", inFile(/'NOT FOR FABRICATION'\)/, "'RELEASED')"), /3D model file/],
    ["a hole moved in a cutting file", (c) => ({ ...c, pieces: c.pieces.map((p) => ("dxf" in p && p.dxf ? { ...p, dxf: p.dxf.replace(/(CIRCLE\r\n[^]*?\r\n\s*10\r\n)([\d.]+)/, (_m, a: string, v: string) => `${a}${Number(v) + 1}`) } : p)) }), /Cutting file .* hole/],
    ["an elevation left out", sheets("elevation", (l) => l.slice(1)), /has no elevation|drawing register/],
    ["two field sheets that are the same", sheets("field", (l) => l.map((s, i) => (i === 1 ? { ...s, pdf: l[0]?.pdf ?? s.pdf } : s))), /two details|every joint once/],
    ["the anchor rod plan of another job", sheets("anchor", (l) => l.map((s) => ({ ...s, pdf: whole.files.find((f) => f.name.includes("plan-beam"))?.data as Uint8Array }))), /Anchor rod plan: .* does not/],
  ])("stops the whole job for %s", (_name, tamper, why) => expect(refused(BUILDING_JOB, model, tamper)).toMatch(why));

  it("finds a cutting file with no label", () => {
    const p = whole.files.find((f) => f.name.endsWith(".dxf")), e = { lengthMm: 1, heightMm: 1, holes: [], holeMm: 1 } as never;
    expect(checkDxf(String(p?.data).replace(/^999\r\n.*\r\n/, ""), e, "x", "NOT FOR FABRICATION").problems).toContain("is not labeled");
  });
});

describe("a second issue", () => {
  const issue = (revision: string, date: string, note: string) => ({ revision, date, note }), recordOf = (p: FramePackage): JobRecord => JSON.parse(String(data(p, RECORD_NAME)));
  const first = made({ ...BUILDING_JOB, issue: issue("A", "2026-12-30", "First issue") }), previous = recordOf(first), next = { ...BUILDING_JOB, previous, issue: issue("B", "2027-01-05", "F0 is now W14X22") };
  const resized = run(model, { type: "set_element_values", elementIds: [asElementId("f0")], values: { "struct.section": "W14X22" } }), again = made(next, resized);
  const changed = (p: FramePackage, what: "members" | "marks" | "files") => (p.report.changes?.[what] ?? []).filter((x: { change: string }) => x.change !== "unchanged");

  it("gives marks that are kept, and says so", () => {
    expect(first.report.note).toContain("kept");
    expect(wordsOn(first, "beam_b1.pdf")).toEqual(expect.arrayContaining(["b1  rev A", "First issue", "2026-12-30", "NOT FOR FABRICATION"]));
    expect(first.report.changes).toBeNull();
  });

  it("writes an unchanged sheet and machine file again byte for byte", () => {
    const same = made({ ...BUILDING_JOB, previous, issue: issue("B", "2027-01-05", "Nothing changed") });
    expect(same.report.drawings.every((d) => d.state === "unchanged" && d.revision === "A" && d.date === "2026-12-30")).toBe(true);
    for (const f of same.files.filter((q) => /\.(pdf|nc1|dxf)$/.test(q.name))) expect(f.data).toEqual(data(first, f.name));
    expect(changed(same, "members")).toEqual([]);
  });

  it("changes the resized beam and the drawings that show it, and nothing else", () => {
    expect(changed(again, "members")).toEqual([{ id: "f0", change: "changed", what: ["section W12X26 to W14X22", "its own cuts, holes or length"] }]);
    expect(changed(again, "marks").map((m) => ("mark" in m ? m.mark : ""))).toEqual(["b2"]);
    expect(again.report.drawings.filter((d) => d.state === "changed").map((d) => d.number)).toEqual(["b2", "E-1", "E-4", "E-5", "E-9"]);
    expect(again.report.drawings.filter((d) => d.revision === "B")).toHaveLength(5);
    expect(wordsOn(again, "beam_b2.pdf")).toEqual(expect.arrayContaining(["b2  rev B", "First issue", "F0 is now W14X22"]));
    expect(recordOf(again).revisions.map((r) => r.revision)).toEqual(["A", "B"]);
  });

  it("reports a member taken out and one whose ID now names another member", () => {
    const { members, joints } = BUILDING_JOB, p = made({ ...next, members: members.filter((id) => id !== "f1"), joints: joints.filter((j) => j.beam !== "f1") });
    expect(changed(p, "members")).toEqual(expect.arrayContaining([expect.objectContaining({ id: "f1", change: "removed" })]));
    const swapped = { ...previous, members: previous.members.map((m) => (m.id === "f0" ? { ...m, kind: "column" as const } : m)) };
    expect(JSON.stringify(changed(made({ ...next, previous: swapped }), "members"))).toContain("Its ID may have been used again");
  });

  it.each<[string, object, RegExp]>([
    ["a revision given out before", { issue: issue("A", "2027-01-05", "x") }, /revision A was already given out/],
    ["a day before the last issue", { issue: issue("B", "2026-12-01", "x") }, /before revision A/],
    ["another model's record", { previous: { ...previous, model: "other" } }, /another model/],
    ["a damaged record", { previous: { ...previous, marks: "none" } }, /previous/],
    ["a record with no issue", { issue: undefined }, /issue/],
  ])("refuses %s", (_name, change, why) => expect(refused({ ...next, ...change })).toMatch(why));

  it("names every file in the manifest with the revision it belongs to", () => expect(JSON.parse(String(data(again, MANIFEST_NAME))).job.issue).toMatchObject({ revision: "B" }));
});
