/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, type Command } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { FrameCoreResult } from "../src/fabrication/core.js";
import { scaleOf } from "../src/fabrication/frame-facts";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { drawingOf, printedColumn } from "../src/fabrication/frame-page";
import { run } from "./shear-plate-kit";
import { BASE, BUILDING_JOB, GRIDS, gridFrame, JOB, SPECIFICATIONS, steelFrame } from "./steel-frame-kit";

/** Big buildings on several sheets, what a job leaves unsaid, and errors planted in the finished sheets, which must stop the job. */
type Tamper = (c: FrameCoreResult) => FrameCoreResult;
const DAY = "2026-12-30T00:00:00Z", FT = 304.8, building = steelFrame({ more: GRIDS });
const made = (m: ModelState, input: unknown): FramePackage => { const r = framePackage(m, input, { timeStamp: DAY }); if ("problems" in r) throw new Error(r.problems.join("\n")); return r; };
const refused = (tamper: Tamper, m: ModelState = building, input: unknown = BUILDING_JOB): string => { const r = framePackage(m, input, { timeStamp: DAY, tamper }); return "problems" in r ? r.problems.join("\n") : "NOT REFUSED"; };
const pdf = (p: FramePackage, number: string): Uint8Array => { const file = p.report.drawings.find((d) => d.number === number)?.file, f = p.files.find((q) => q.name === file); if (!f || typeof f.data === "string") throw new Error(`no ${number}`); return f.data; };
const said = (p: FramePackage, number: string): readonly string[] => drawingOf(pdf(p, number)).texts.map((t) => t.text);
const numbers = (p: FramePackage, kind: string): readonly string[] => p.report.drawings.filter((d) => d.kind === kind).map((d) => d.number);

/** A floor of bays with its bases, and grid lines when asked for. */
function floor(across: number, up: number, o: { readonly paper?: string; readonly grids?: boolean } = {}): readonly [ModelState, object] {
  const { model, members, joints } = gridFrame({ across, up, bayFt: [25, 30], fillers: [] }), line = (axis: "x" | "y", i: number): Command => {
    const at = i * (axis === "x" ? 25 : 30) * FT, end = (axis === "x" ? up * 30 : across * 25) * FT + 4 * FT, point = (v: number) => (axis === "x" ? { x: at, y: v } : { x: v, y: at });
    return { type: "create_element", elementId: asElementId(`line-${axis}${i}`), levelId: asElementId("L1"), kind: "grid", placement: { kind: "line", start: point(-4 * FT), end: point(end) }, label: axis === "x" ? String(i + 1) : ("ABCDEFGH"[i] ?? "") };
  };
  const lines = o.grids ? [...Array.from({ length: across + 1 }, (_, i) => line("x", i)), ...Array.from({ length: up + 1 }, (_, i) => line("y", i))] : [];
  return [lines.reduce(run, model), { ...JOB, fabricator: { ...JOB.fabricator, paper: o.paper ?? "ARCH-D" }, members, joints, columnBases: "in_this_job", specifications: { ...SPECIFICATIONS, base: BASE }, bases: members.filter((id) => id.startsWith("c")).map((column) => ({ column, specification: "base" })) }];
}

describe("a building too large for one sheet", () => {
  const [model, job] = floor(10, 2, { grids: true }), p = made(model, job);
  const scales = (kind: string) => p.report.drawings.filter((d) => d.kind === kind).map((d) => scaleOf(said(p, d.number).find((t) => /^(?:PLAN AT|ELEVATION|ANCHOR ROD PLAN)/.test(t))?.split(/\s{2,}/).at(-1) ?? "") ?? Infinity);

  it("draws no plan and no elevation smaller than 1/8 in to the foot, and splits what would be", () => {
    for (const kind of ["plan", "elevation", "anchor"]) expect(Math.max(...scales(kind))).toBeLessThanOrEqual(96);
    expect([numbers(p, "plan"), numbers(p, "anchor")]).toEqual([["E-1", "E-2"], ["AR-1", "AR-2"]]);
    expect(p.report.drawings.filter((d) => d.kind === "elevation").map((d) => d.title)).toEqual(expect.arrayContaining(["ELEVATION ON GRID A, 1 of 2", "ELEVATION ON GRID A, 2 of 2", "ELEVATION ON GRID 1"]));
  });

  it("names every member once over its plans, with its top of steel", () => {
    const names = numbers(p, "plan").flatMap((n) => said(p, n));
    expect(names.filter((t) => /^B\d+ W\d+x\d+ \[\+12'-0"\]$/.test(t))).toHaveLength(10 * 3 + 11 * 2);
    expect(names.filter((t) => /^C\d+ W\d+x\d+$/.test(t))).toHaveLength(33);
    expect(names.filter((t) => t === "T.O. COL +13'-0\"")).toHaveLength(33);
  });

  it("joins the parts by match lines and a key plan", () => {
    expect(said(p, "E-1")).toEqual(expect.arrayContaining(["MATCH LINE, SEE E-2", "KEY PLAN", "E-1", "E-2"]));
    expect(said(p, "E-2")).toEqual(expect.arrayContaining(["MATCH LINE, SEE E-1", "KEY PLAN", "E-1", "E-2"]));
    expect(said(p, "AR-1")).toEqual(expect.arrayContaining(["KEY PLAN", "AR-1", "AR-2"]));
  });

  it("marks every base once over its plans, with the same marks on each", () => {
    const names = numbers(p, "anchor").map((n) => said(p, n));
    expect(names.flat().filter((t) => t === "T.O. PL +0'-0 3/4\"")).toHaveLength(33);
    for (const own of names) expect(own).toEqual(expect.arrayContaining(["BP1", "1'-5 1/4\""]));
  });

  const onPlan = (edit: (c: FrameCoreResult["sheets"][number], number: string) => FrameCoreResult["sheets"][number]): Tamper => (c) => ({ ...c, sheets: c.sheets.map((s) => edit(s, c.drawings.find((d) => d.id === s.id)?.number ?? "")) });
  it.each<[string, Tamper, RegExp]>([
    ["a match line to the wrong drawing", onPlan((s, n) => (n === "E-1" ? { ...s, pdf: swap(s.pdf, "(MATCH LINE, SEE E-2)", "(MATCH LINE, SEE E-9)") } : s)), /E-1 has a match line to E-9, which has none back/],
    ["a part with no key plan", onPlan((s, n) => (n === "E-2" ? { ...s, pdf: swap(s.pdf, "(KEY PLAN)", "(        )") } : s)), /E-2 is one of 2 and has no key plan/],
  ])("refuses %s", (_name, tamper, reason) => expect(refused(tamper, model, job)).toMatch(reason));
});

describe("other buildings in parts", () => {
  it("splits the anchor rod plan of a floor with no grid lines, and dimensions its columns", () => {
    const p = made(...floor(6, 4)), own = numbers(p, "anchor");
    expect(own).toHaveLength(4);
    expect(p.report.totals.anchorRods).toBe(35 * 4);
    expect(own.flatMap((n) => said(p, n)).filter((t) => t === "T.O. PL +0'-0 3/4\"")).toHaveLength(35);
    for (const n of own) expect(said(p, n)).toEqual(expect.arrayContaining(["25'-0\"", "30'-0\"", "KEY PLAN"]));
  });
  it("does the same on small paper", () => {
    const p = made(...floor(4, 2, { paper: "ANSI-B", grids: true }));
    expect(numbers(p, "anchor").flatMap((n) => said(p, n)).filter((t) => t === "T.O. PL +0'-0 3/4\"")).toHaveLength(15);
  });
});

describe("what the job does not state", () => {
  const { base, ...rest } = BUILDING_JOB.specifications, bare = (s: object) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== "fastening" && k !== "rodHardware"));
  const p = made(building, { ...BUILDING_JOB, specifications: { ...Object.fromEntries(Object.entries(rest).map(([k, s]) => [k, bare(s)])), base: bare(base) } });
  it("counts no nut and no washer, says so, and lists each as an open input", () => {
    for (const n of ["E-1", "E-7", "AR-1"]) {
      const c = printedColumn(pdf(p, n), n, "");
      expect(c.rows.flat().filter((t) => /^(?:NUT|WASHER) FOR/.test(t))).toEqual([]);
      expect(c.text).toMatch(/NOT STATED FOR ALL OF THESE, SO NOT COUNTED HERE/);
    }
    expect(p.report.exceptions.filter((x) => x.kind === "not_stated").map((x) => x.says).join("\n")).toMatch(/nutGrade[^]*installation/);
  });
  it("shows no north and asks for it", () => {
    expect(said(p, "E-1")).not.toContain("N");
    expect(said(p, "E-1").join(" ")).toContain("TRUE NORTH: NOT STATED IN THE MODEL");
    expect(p.report.exceptions.find((x) => x.about === "the plans")?.says).toMatch(/set_true_north/);
  });
});

/** Words of a finished sheet changed. An edit that finds nothing stops the test. */
function swap(data: Uint8Array, from: string | RegExp, to: string): Uint8Array {
  const all = Array.from(data, (b) => String.fromCharCode(b)).join(""), next = all.replace(from, to);
  if (next === all) throw new Error(`the edit missed: ${String(from)}`);
  return Uint8Array.from(next, (c) => c.charCodeAt(0));
}

describe("errors planted in finished work", () => {
  const sheet = (number: string, from: string | RegExp, to: string): Tamper => (c) => { const id = c.drawings.find((d) => d.number === number)?.id; return { ...c, sheets: c.sheets.map((s) => (s.id === id ? { ...s, pdf: swap(s.pdf, from, to) } : s)) }; };
  const piece = (mark: string, edit: (p: { readonly pdf: Uint8Array; readonly nc1: string }) => object): Tamper => (c) => ({ ...c, pieces: c.pieces.map((p) => (p.mark === mark && "nc1" in p && p.nc1 !== null ? { ...p, ...edit({ pdf: p.pdf, nc1: p.nc1 }) } : p)) });
  const part = (id: string, edit: (p: FrameCoreResult["parts"][number]) => object): Tamper => (c) => ({ ...c, parts: c.parts.map((p) => (p.id === id ? { ...p, ...edit(p) } : p)) });
  const ends = (text: string, from: string, to: string) => { if (!text.includes(from)) throw new Error(`the edit missed: ${from}`); return text.replace(from, to); };

  it("has nothing planted to begin with", () => expect(refused((c) => c)).toBe("NOT REFUSED"));

  it.each<[string, Tamper, RegExp]>([
    ["a weld symbol with one side left out", sheet("C1", /\(9"\) Tj ET/, "(  ) Tj ET"), /no weld symbol for 5\/16" x 9" on both sides/],
    ["a weld symbol of another size", sheet("C1", /\(1\/4"\) Tj ET/, "(3/8\") Tj ET"), /no weld symbol for the 1\/4" weld around the column's foot/],
    ["nuts missing from a plan", sheet("E-1", /\(60\) Tj ET(?=\n[^\n]*\(NUT FOR)/, "(50) Tj ET"), /the plan drawings bill 50 of NUT FOR/],
    ["washers left off a field connection", sheet("E-7", /\(WASHER FOR/, "(       FOR"), /the field drawings bill \d+ of WASHER FOR/],
    ["too few nuts on the anchor rods", sheet("AR-1", /\(48\) Tj ET/, "(24) Tj ET"), /the anchor drawings bill 24 of NUT FOR/],
    ["a rod's embedment gone from the section", sheet("AR-1", /\(GROUT 1 1\/2"\)/, "(GROUT)"), /no section of a base gives GROUT 1 1\/2"/],
    ["a base plate at another height", sheet("AR-1", "(T.O. PL +0'-0 3/4\")", "(T.O. PL +0'-1 3/4\")"), /does not give the top of 6 plates/],
    ["a wrong top of steel on a plan", sheet("E-1", "(B3 W12x26 [+12'-0\"])", "(B3 W12x26 [+11'-0\"])"), /does not show "B3 W12x26 \[\+12'-0"\]"/],
    ["a wrong top of column on a plan", sheet("E-1", "(T.O. COL +13'-0\")", "(T.O. COL +12'-0\")"), /does not show "C\d W10x33, T.O. COL \+13'-0""/],
    ["a wrong top of column in the table", sheet("E-1", /\(\+13'-0"\) Tj ET/, "(+14'-0\") Tj ET"), /no plan lists c\d\d with its top at \+13'-0"/],
    ["a column's front view on the wrong side", sheet("E-1", /\(LEFT SIDE\)/, "(RIGHT SIDE)"), /does not show the (?:left|right) side of c\d\d as it shows its other columns/],
    ["a beam's end measured from the wrong face", sheet("E-7", /EDGE OF THE SUPPORT'S FLANGE/, "FACE OF THE SUPPORT'S FLANGE"), /a field detail says "BEAM END TO THE FACE OF THE SUPPORT'S FLANGE 1\/2""/],
    ["leveling nuts missing from the section", sheet("AR-1", "(NUTS UNDER THE PLATE: 1)", "(NUTS UNDER THE PLATE: 0)"), /how many nuts go under its plate/],
    ["another member's mark on a plan", sheet("E-1", "(C1 W10x33)", "(C2 W10x33)"), /does not show "C1 W10x33/],
    ["a drawing at another scale than it gives", sheet("E-1", /\(PLAN AT BEAM TOPS \(\+12'-0"\) {2}1\/2" = 1'-0"\)|\(PLAN AT BEAM TOPS \\\(\+12'-0"\\\) {2}1\/2" = 1'-0"\)/, "(PLAN AT BEAM TOPS  1/4\" = 1'-0\")"), /E-1 is not drawn at the 1\/4" = 1'-0"/],
    ["words printed over a member's name", sheet("E-1", /BT (\/F1 1 Tf [^\n]*)\(B3 W12x26/, "BT $1(OVER IT) Tj ET\nBT $1(B3 W12x26"), /prints "[^"]*B3 W12x26|prints "OVER IT/],
    ["a cope of another radius in a machine file", piece("b1", (p) => ({ nc1: ends(p.nc1, "-12.70", "-19.05") })), /b1/],
    ["a hole moved in a machine file and not on its drawing", piece("b1", (p) => ({ nc1: p.nc1.replace(/(BO\r?\n +v +)([\d.]+)/, (_m, a: string, v: string) => a + (Number(v) + 3).toFixed(2)) })), /b1/],
    ["a plate turned over end to end", part("g0:start.plate", (p) => ({ holes: p.holes.map((h, _i, all) => ({ ...h, world: [h.world[0], h.world[1], (all[0]?.world[2] ?? 0) + (all.at(-1)?.world[2] ?? 0) - h.world[2] + 25.4] })) })), /g0:start has a hole missing or out of place/],
    ["a bolt missing from the model's own count", (c) => ({ ...c, bolts: c.bolts.slice(1) }), /not the number/],
  ])("refuses %s", (_name, tamper, reason) => expect(refused(tamper)).toMatch(reason));
});
