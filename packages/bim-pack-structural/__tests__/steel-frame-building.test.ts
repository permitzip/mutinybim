/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, type Command } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { checkDxf, readNc1, readSheet } from "../src/fabrication/checks";
import { sheetTextWidth, type FrameCoreResult } from "../src/fabrication/core.js";
import { MANIFEST_NAME } from "../src/fabrication/frame-manifest";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { printedColumn } from "../src/fabrication/frame-page";
import { RECORD_NAME, type JobRecord } from "../src/fabrication/frame-record";
import { templatePages } from "../src/fabrication/sheet-template.js";
import { run } from "./shear-plate-kit";
import { BASE, BUILDING_JOB, COPED, GRIDS, steelFrame } from "./steel-frame-kit";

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

  it("welds each plate at a girder along the side against the web, however high up the web it is", () => {
    // The filler's plate is 9 in high and 8 in wide, with its bolts in a line 3 in apart up the free side: 9 in of weld on each face.
    const pages = whole.report.pieces.filter((p) => p.piece === "plate").map((p) => wordsOn(whole, `plate_${p.provisionalMark}.pdf`));
    expect(pages.map((w) => [w.includes("WELDED EDGE"), w.includes("WELDED END")])).toEqual(pages.map(() => [true, false]));
    expect(wordsOn(whole, "plate_p4.pdf")).toEqual(expect.arrayContaining(["WELDED EDGE", "TOP"]));
    // In the 3D model that is two runs straight up, not across the top.
    const ifc = String(data(whole, "model_3D")), line = (id: string) => ifc.split("\n").find((l) => l.startsWith(`${id}=`)) ?? "", all = (l: string) => l.slice(l.indexOf("=")).match(/#\d+/g) ?? [];
    const weld = ifc.split("\n").find((l) => l.includes("=IFCFASTENER(") && l.includes("'Weld f0:start'")) ?? "", solids = all(line(all(line(all(weld)[1] ?? ""))[0] ?? "")).slice(1).map(line);
    expect(solids).toHaveLength(2);
    for (const s of solids) { expect(s).toMatch(/,228\.6\);?$/); expect(line(all(line(all(s)[1] ?? ""))[1] ?? "")).toMatch(/\(0\.,0\.,-?1\.\)/); }
  });

  it("copes the beam where its design says, in the machine file and in the 3D model", () => {
    const mark = whole.report.pieces.find((p) => p.piece === "beam" && p.quantity === 1 && wordsOn(whole, `beam_${p.provisionalMark}.pdf`).some((t) => t.startsWith("COPE")))?.provisionalMark;
    const web = readNc1(String(data(whole, `beam_${mark}.nc1`))).outlines["v"] ?? [];
    // 3 in along the beam and 1 1/2 in down, at both ends.
    expect(web.some((p) => Math.abs(p.x - 3 * IN) < 0.01)).toBe(true);
    expect(wordsOn(whole, `beam_${mark}.pdf`).filter((t) => t === "R1/2\"")).toHaveLength(2);
    // Both ends dimensioned on the drawing, along and down.
    const beam = wordsOn(whole, `beam_${mark}.pdf`);
    expect(beam.filter((t) => t === "1 1/2\"").length).toBeGreaterThanOrEqual(2);
    expect(beam.filter((t) => t === "3\"").length).toBeGreaterThanOrEqual(2);
  });

  it("writes the whole set of drawings, files and registers", () => {
    const kinds = new Map<string, number>();
    for (const d of whole.report.drawings) kinds.set(d.kind, (kinds.get(d.kind) ?? 0) + 1);
    expect(Object.fromEntries(kinds)).toEqual({ piece: 11, assembly: 6, plan: 1, elevation: 5, field: 1, anchor: 1 });
    expect(new Set(whole.report.drawings.map((d) => d.number)).size).toBe(25);
    for (const d of whole.report.drawings) expect(whole.files.map((f) => f.name)).toContain(d.file);
    expect([".nc1", ".dxf", ".ifc", ".ids", ".csv", "_job-manifest.json", "_identity-map.json"].map((e) => whole.files.filter((f) => f.name.endsWith(e)).length)).toEqual([11, 6, 1, 1, 7, 1, 1]);
  });

  it("sets each base out from its own grid lines", () => {
    const words = wordsOn(whole, "anchor-rods");
    for (const place of ["A/1", "A/2", "A/3", "B/1", "B/2", "B/3"]) expect(words.filter((w) => w === place)).toHaveLength(1);
    // 12 in into the concrete, 1 1/2 in of grout, the 3/4 in plate and 3 in above it.
    expect(words).toEqual(expect.arrayContaining(["24", "1'-5 1/4\"", "F1554 Gr 36", "+0'-0 3/4\"", "5 1/2\""]));
  });

  it("leaves a column's base out with the column, where only a beam's design is missing", () => {
    const open = made({ ...BUILDING_JOB, joints: BUILDING_JOB.joints.filter((j) => j.beam !== "b00" || j.end !== "start") });
    expect(open.report.members.filter((m) => m.state === "withheld").map((m) => m.id)).toEqual(["c00", "b00"]);
    // Without the column's own base plate, 4 washers and 4 rods.
    expect(open.report.totals).toMatchObject({ pieces: 63 - 2 - 1 - 5, anchorRods: 20 });
  });

  it("reports what is left out and what no check covers", () => {
    expect(whole.report.exceptions.filter((x) => x.kind === "missing_input" || x.kind === "withheld")).toEqual([]);
    expect(whole.report.exceptions.map((x) => x.says).join("\n")).toMatch(/No connection strength/);
    const open = made({ ...BUILDING_JOB, bases: BUILDING_JOB.bases.slice(1) });
    expect(open.report).toMatchObject({ complete: false, exceptions: expect.arrayContaining([expect.objectContaining({ kind: "missing_input", about: "c00:base" }), expect.objectContaining({ kind: "withheld", about: "c00" })]) });
    expect(String(data(open, "register_exceptions"))).toMatch(/c00:base/);
    // The plates on the column that is held back are shop welded all the same.
    expect(open.files.filter((f) => f.name.includes("field-connections")).flatMap((f) => readSheet(f.data as Uint8Array)).filter((t) => t.text.startsWith("Site weld") || t.text === "7.9375")).toEqual([]);
  });

  it("calls a column by its own name when no grid line passes through it", () => {
    const p = made(BUILDING_JOB, steelFrame());
    expect(p.report.drawings.some((d) => d.kind === "elevation")).toBe(false);
    expect(wordsOn(p, "anchor-rods").join(" ")).toContain("A NAME IN BRACKETS IS THE COLUMN'S OWN IN THE MODEL, WHERE NO TWO GRID LINES CROSS AT IT.");
    expect(p.report.exceptions.some((x) => x.about === "grid lines")).toBe(true);
  });

  it("keeps a deep girder's name off its own top line", () => {
    const words = readSheet(data(whole, "grid-1") as Uint8Array), at = (s: string) => { const w = words.find((t) => t.text === s); if (!w) throw new Error(`no ${s}`); return w; };
    // The level line is 0.8 mm under the level's name, and at the girder's top.
    const top = at("BEAM TOPS").y - 0.8;
    expect(at("B6 W18x35, T.O.S. +12'-0\"").y - top).toBeGreaterThan(0.8);
  });

  it("shows only the levels its members stand on, among all those of a shared model", () => {
    const more: Command[] = ["Ceiling", "Ceiling of another building"].map((name, i) => ({ type: "create_level", levelId: `other-${i}`, name, elevationMm: 3000 + i * 40 }));
    const p = made(BUILDING_JOB, steelFrame({ more: [...GRIDS, ...more] }));
    expect(p.report.drawings).toHaveLength(25);
    for (const d of p.report.drawings.filter((q) => q.kind === "elevation")) expect(wordsOn(p, d.file).join("|")).not.toContain("Ceiling");
  });
});

describe("the sheet every drawing is made on", () => {
  const LB = 2.2046226218, columns = whole.report.drawings.map((d) => ({ ...d, column: printedColumn(whole.files.find((f) => f.name === d.file)?.data as Uint8Array, d.number, d.revision) }));
  const rowOf = (number: string, mark: string) => columns.find((d) => d.number === number)?.column.rows.find((r) => r[0] === mark) ?? [];

  it("has its bill at the top right and its title block at the bottom right, with no drawing in them", () => {
    expect(columns).toHaveLength(25);
    for (const { number, column } of columns) {
      expect({ number, problems: column.problems, pages: column.pages, head: column.rows[0] }).toEqual({ number, problems: [], pages: 1, head: ["BILL OF MATERIALS"] });
      for (const s of ["NOT FOR FABRICATION", "DRAWN BY", "NOT CHECKED", "NOT APPROVED", "PROJECT", "SCALE", "ARCH D"]) expect(column.text).toContain(s);
    }
  });

  it("bills the job's own steel, worked out by hand", () => {
    // A 3/4 in base plate 15 in square is 168.75 cubic inches of steel at 0.2836 lb each.
    const plate = whole.report.pieces.find((p) => p.piece === "base plate")?.provisionalMark ?? "", bill = rowOf(plate, plate);
    expect(bill.slice(1, 5)).toEqual(["6", "PL3/4\"x15\"", "15\"", "A36"]);
    expect(Number(bill[5])).toBeCloseTo(168.75 * 0.2836, 1);
    // 12'-11 1/4" of W10x33.
    expect(Number(rowOf("c1", "c1")[5]) / (33 * 12.9375)).toBeCloseTo(1, 2);
    const pieces = columns.filter((d) => d.kind === "piece").map((d) => d.column.rows.find((r) => r[0] === d.number) ?? []);
    expect(pieces.reduce((n, r) => n + Number(r[1]), 0)).toBe(63);
    expect(pieces.reduce((n, r) => n + Number(r[6]), 0) / (whole.report.totals.weightKg * LB)).toBeCloseTo(1, 3);
    // Every bolt once on the plan, once in the details.
    const bolts = (kind: string, at: number) => columns.filter((d) => d.kind === kind).flatMap((d) => d.column.rows).filter((r) => r[at + 1]?.startsWith("BOLT ")).reduce((n, r) => n + Number(r[at]), 0);
    expect([bolts("plan", 0), bolts("field", 2)]).toEqual([60, 60]);
  });

  it("prints what the job states for its title block and invents nothing else", () => {
    const p = made({ ...BUILDING_JOB, titleBlock: { project: "Sample frame", job: "24-117", drawnBy: "RG" } }), c = printedColumn(data(p, "column_c1.pdf") as Uint8Array, "c1", "");
    expect(c.rows).toEqual(expect.arrayContaining([["Sample frame", "24-117"], ["RG", "NOT CHECKED", "NOT APPROVED"]]));
    expect(columns[0]?.column.rows).toEqual(expect.arrayContaining([["NOT STATED", "NOT CHECKED", "NOT APPROVED"]]));
    expect(refused({ ...BUILDING_JOB, titleBlock: { checkedBy: "RG" } })).toMatch(/checkedBy/);
  });

  it("places a plate on a column flange from the column's center line, and says which face", () => {
    // Half the W18X35's 0.300 in web is 0.15 in, 1/8 in to the nearest sixteenth. The 5 in plate stands 3 + 2 in off the flange.
    const words = wordsOn(whole, "assembly_C3.pdf");
    expect(words.filter((t) => t === "1/8\"")).toHaveLength(2);
    expect(words).toEqual(expect.arrayContaining(["SECTION B-B   3\" = 1'-0\"", "3\"", "2\"", "C.L. COLUMN", "FACE ITS BEAM'S WEB LIES AGAINST, AND ALONG THE MEMBER TO ITS LEFT FACE."]));
  });

  it("goes on to another sheet when a bill is full", () => {
    const rows = Array.from({ length: 150 }, (_, i) => [`p${i + 1}`, "1", `PL1/2"x6" with a long description that turns onto more lines ${i + 1}`, "1'-0\"", "A36", "10.2", "10.2"]);
    const pages = templatePages({ width: 431.8, height: 279.4, bill: { sections: [{ title: "ALL", head: ["MARK", "QTY", "DESCRIPTION", "LENGTH", "GRADE", "LB EA", "LB"], align: ["left", "right", "grow", "right", "left", "right", "right"], rows, total: ["TOTAL", "", "", "", "", "", "1530.0"] }] }, revisions: [], status: { label: "NOT FOR FABRICATION", note: "x", gaps: [] },
      title: { title: "T", kind: "K", number: "Z1", revision: "", date: "", scale: "1", paper: "ANSI B", model: "m", modelRevision: "0" } }, { textWidth: sheetTextWidth, wrapText: (s, h, room, bold, width) => { const out = [""]; for (const w of s.split(" ")) { const next = `${out.at(-1)} ${w}`.trim(); if (width(next, h, bold) > room && out.at(-1)) out.push(w); else out[out.length - 1] = next; } return out; } }) as readonly (readonly { readonly k: string; readonly s?: string; readonly x?: number; readonly y?: number }[])[];
    const texts = pages.map((p) => p.filter((t) => t.k === "text"));
    expect(pages.length).toBeGreaterThan(1);
    expect(texts.map((p) => p.filter((t) => /^\d+ OF \d+$/.test(t.s ?? "")).map((t) => t.s))).toEqual(pages.map((_, i) => [`${i + 1} OF ${pages.length}`]));
    expect(texts.flat().filter((t) => /^p\d+$/.test(t.s ?? "")).map((t) => t.s)).toEqual(rows.map((r) => r[0]));
    expect(texts.flat().filter((t) => t.s === "TOTAL")).toHaveLength(1);
    for (const t of texts.flat()) expect({ t, on: (t.x ?? 0) >= 10 && (t.y ?? 0) >= 10 && (t.y ?? 0) <= 269.4 }).toEqual({ t, on: true });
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
  /** One sheet's own drawing instructions changed; `holds` has to be on it, so an edit that misses is noticed. */
  const onSheet = (number: string, holds: string, edit: (text: string) => string): Tamper => (c) => {
    const id = c.drawings.find((d) => d.number === number)?.id;
    return { ...c, sheets: c.sheets.map((s) => {
      if (s.id !== id) return s;
      const all = Array.from(s.pdf, (b) => String.fromCharCode(b)).join(""), at = all.indexOf("\nstream\n") + 8, text = all.slice(at), next = edit(text);
      if (!text.includes(holds) || next === text) throw new Error("the edit missed");
      return { ...s, pdf: Uint8Array.from(all.slice(0, at) + next, (q) => q.charCodeAt(0)) };
    }) };
  };
  it.each<[string, Tamper, RegExp]>([
    ["a rod left out", (c) => ({ ...c, bolts: c.bolts.filter((_b, i) => i !== c.bolts.findIndex((q) => q.kind === "ANCHORBOLT")) }), /rods|bolts/],
    ["a base plate's hole moved", piece(":base", (p) => ({ holes: p.holes.map((h, i) => (i ? h : { ...h, world: [h.world[0] + 0.5, h.world[1], h.world[2]] as const })) })), /base plate at c00 has a hole/],
    ["a cope left out", (c) => ({ ...c, copes: c.copes.slice(1) }), /cope/],
    ["a piece moved in the 3D model", inFile(/(=IFCCARTESIANPOINT\(\()(\d+\.\d*),(\d+\.\d*),(\d+\.\d*)/, "$1$2,$39,$4"), /3D model file/],
    ["a hole gone from the 3D model", inFile(/#\d+=IFCRELVOIDSELEMENT\([^\n]*\n/, ""), /openings in/],
    ["a piece without its label in the 3D model", inFile(/'NOT FOR FABRICATION'\)/, "'RELEASED')"), /3D model file/],
    ["a hole moved in a cutting file", (c) => ({ ...c, pieces: c.pieces.map((p) => ("dxf" in p && p.dxf ? { ...p, dxf: p.dxf.replace(/(CIRCLE\r\n[^]*?\r\n\s*10\r\n)([\d.]+)/, (_m, a: string, v: string) => `${a}${Number(v) + 1}`) } : p)) }), /Cutting file .* hole/],
    ["an elevation left out", sheets("elevation", (l) => l.slice(1)), /has no elevation|drawing register/],
    ["a field sheet left out", sheets("field", () => []), /every joint once|field/i],
    ["a quantity changed in a bill", onSheet("C1", "(BILL OF MATERIALS)", (t) => t.replace(/\((\d)\) Tj ET(\n[^\n]*\(PL7\/16)/, "(7) Tj ET$2")), /does not bill/],
    ["a weight changed in a bill", onSheet("E-1", "(TOTAL)", (t) => t.replace("(7407.6)", "(7307.6)")), /total that is not the sum/],
    ["a piece drawing with another revision", (c) => ({ ...c, drawings: c.drawings.map((d) => (d.number === "b1" ? { ...d, rev: "C" } : d)) }), /no title block at its bottom right that says b1, revision C/],
    ["a line drawn into the bill", onSheet("E-2", "(BILL OF MATERIALS)", (t) => `50 150 m\n760 150 l\nS\n${t}`), /draws a line into the column/],
    ["words that run into the bill", onSheet("E-2", "(BILL OF MATERIALS)", (t) => `BT /F1 1 Tf 6 0 0 6 640 150 Tm (A long note over the edge) Tj ET\n${t}`), /into the column kept for the bill/],
    ["a weld shorter than its plate in the 3D model", inFile(/(=IFCARBITRARYCLOSEDPROFILEDEF[^\n]*\n(?:[^\n]*\n){0,6}?#\d+=IFCEXTRUDEDAREASOLID\([^\n]*,)228\.6\)/, "$1203.2)"), /weld along the edge of its plate/],
    ["the wrong edge of a plate marked for welding", (c) => ({ ...c, pieces: c.pieces.map((p) => (p.mark === "p4" && "pdf" in p ? { ...p, pdf: Uint8Array.from(Array.from(p.pdf, (b) => String.fromCharCode(b)).join("").replace("(WELDED EDGE)", "(WELDED END)"), (q) => q.charCodeAt(0)) } : p)) }), /does not mark its welded edge/],
    ["a sheet with its label taken off", onSheet("AR-1", "(NOT FOR FABRICATION)", (t) => t.replaceAll("(NOT FOR FABRICATION)", "(FOR CONSTRUCTION)")), /does not say "NOT FOR FABRICATION"/],
    ["a sheet that says it was checked", onSheet("C1", "(NOT CHECKED)", (t) => t.replace("(NOT CHECKED)", "(J. SMITH)")), /does not say NOT CHECKED/],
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
    expect(wordsOn(first, "beam_b1.pdf")).toEqual(expect.arrayContaining(["BEAM b1", "A", "First issue", "2026-12-30", "NOT FOR FABRICATION"]));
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
    expect(again.report.drawings.filter((d) => d.state === "changed").map((d) => d.number)).toEqual(["b2", "E-1", "E-4", "E-5", "E-7"]);
    // The bill grows by an assembly and a revision, and still fits on the plan's one sheet.
    expect(wordsOn(again, "_E-1.pdf")).toContain("1 OF 1");
    expect(again.report.drawings.filter((d) => d.revision === "B")).toHaveLength(5);
    expect(wordsOn(again, "beam_b2.pdf")).toEqual(expect.arrayContaining(["BEAM b2", "B", "First issue", "F0 is now W14X22"]));
    expect(recordOf(again).revisions.map((r) => r.revision)).toEqual(["A", "B"]);
  });

  it("reports a member taken out and one whose ID now names another member", () => {
    const { members, joints } = BUILDING_JOB, p = made({ ...next, members: members.filter((id) => id !== "f1"), joints: joints.filter((j) => j.beam !== "f1") });
    expect(changed(p, "members")).toEqual(expect.arrayContaining([expect.objectContaining({ id: "f1", change: "removed" })]));
    const swapped = { ...previous, members: previous.members.map((m) => (m.id === "f0" ? { ...m, kind: "column" as const } : m)) };
    const reused = made({ ...next, previous: swapped });
    expect(changed(reused, "members")).toEqual(expect.arrayContaining([{ id: "f0", change: "new", what: [] }]));
    expect(JSON.stringify(reused.report)).toContain("its ID was used again since the last issue");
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
