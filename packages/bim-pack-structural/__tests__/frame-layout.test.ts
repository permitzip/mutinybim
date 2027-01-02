// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { checkLayouts, layoutOf, nextLarger } from "../src/fabrication/frame-layout";
import { BUILDING_JOB, GRIDS, METRIC_JOB, NORTH, steelFrame } from "./steel-frame-kit";

/** How well the drawings use their paper, measured on the finished PDFs, and faults put into those PDFs that have to be found. */
const model = steelFrame({ more: [...GRIDS, NORTH] });
const made = (fabricator: object = {}): FramePackage => { const p = framePackage(model, { ...BUILDING_JOB, fabricator: { ...BUILDING_JOB.fabricator, ...fabricator } }, { timeStamp: "2026-12-30T00:00:00Z" }); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
const WHOLE = made();
const pdf = (p: FramePackage, name: RegExp): Uint8Array => { const f = p.files.find((x) => name.test(x.name) && x.name.endsWith(".pdf")); if (!f || typeof f.data === "string") throw new Error(`no ${name}`); return f.data; };
const latin = (b: Uint8Array): string => Array.from(b, (c) => String.fromCharCode(c)).join(""), bytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
/** A sheet with something more drawn on it. Printed mm: the bill of materials starts 694.8 mm from the left. */
const plus = (sheet: Uint8Array, drawn: string): Uint8Array => { const s = latin(sheet), at = s.indexOf("\nendstream"); expect(at).toBeGreaterThan(0); return bytes(`${s.slice(0, at)}\n${drawn}${s.slice(at)}`); };
/** The same paper with only this on it. */
const only = (sheet: Uint8Array, drawn: string): Uint8Array => { const s = latin(sheet), from = s.indexOf("stream\n") + 7, first = s.indexOf("\n", from) + 1; return bytes(`${s.slice(0, first)}${drawn}${s.slice(s.indexOf("\nendstream"))}`); };
const problems = (sheet: Uint8Array, kind = "shop") => checkLayouts([{ kind, number: "X", pdf: sheet }]).problems.join("\n");
const BEAM = pdf(WHOLE, /_beam_b1/);

describe("the drawings of the small building", () => {
  it("leaves no main view smaller than its sheet and its other views allow", () => {
    const rows = WHOLE.report.drawings;
    expect(rows).toHaveLength(25);
    expect(rows.filter((r) => r.layout.verdict === "undersized").map((r) => r.number)).toEqual([]);
  });

  it("prints the main view's scale on every sheet, and the drawings register repeats it", () => {
    const register = String(WHOLE.files.find((f) => f.name.endsWith("register_drawings.csv"))?.data);
    for (const r of WHOLE.report.drawings) { expect(r.layout.scale).toMatch(/^(FULL SIZE|(\d+ )?[\d/]+" = 1'-0")$/i); expect(register).toContain(r.number); }
    expect(register).toContain("Next larger scale");
  });

  // The shares the sheets had before this layout, measured the same way: 0.57 and 0.45 of the width for the two field sheets.
  it("gives the field connections most of their sheets, and long members most of the width", () => {
    const by = new Map(WHOLE.report.drawings.map((r) => [r.file, r]));
    for (const [file, r] of by) {
      if (/field-connections-1/.test(file)) expect(r.layout.width).toBeGreaterThan(0.75);
      if (/_beam_|_column_/.test(file)) expect(r.layout.width).toBeGreaterThan(0.6);
    }
  });

  it.each([["11 x 17 inch", BUILDING_JOB, { paper: "ANSI-B" }, 20], ["metric A2", METRIC_JOB, { paper: "A2" }, 15]])("keeps to its rules on %s sheets", (_, job, fabricator, least) => {
    const p = framePackage(model, { ...job, fabricator: { ...job.fabricator, ...fabricator } });
    if ("problems" in p) throw new Error(p.problems.join("\n"));
    expect(p.report.drawings.length).toBeGreaterThan(least);
  });
});

describe("faults put into a finished sheet", () => {
  it("finds none in the sheet as it is", () => { expect(problems(BEAM)).toBe(""); });

  it.each([
    ["a line run into the bill of materials", "0.54 w\n300 300 m\n750 300 l\nS", /draws a line outside its own room/],
    ["a word run into the bill of materials", "BT /F1 1 Tf 4.5 0 0 4.5 660 300 Tm (A NOTE THAT RUNS ON INTO THE BILL) Tj ET", /draws "A NOTE THAT RUNS ON INTO THE BILL" outside its own room/],
    ["letters too small to read", "BT /F1 1 Tf 2 0 0 2 100 300 Tm (TOO SMALL) Tj ET", /letters .* mm high, under 2\.4 mm/],
    ["words that were cut off", "BT /F1 1 Tf 4.5 0 0 4.5 100 60 Tm (AND SO ON...) Tj ET", /cuts off its words at "AND SO ON\.\.\."/],
  ])("finds %s", (_, drawn, says) => { expect(problems(plus(BEAM, drawn))).toMatch(says); });

  it("finds two dimension lines set on each other", () => {
    const tick = (x: number, y: number) => `${x - 1.62} ${y - 1.62} m\n${x + 1.62} ${y + 1.62} l\nS`, line = (y: number) => `0.3 w\n100 ${y} m\n300 ${y} l\nS\n${tick(100, y)}\n${tick(300, y)}`;
    expect(problems(plus(BEAM, `${line(60)}\n${line(75)}`))).toBe("");
    expect(problems(plus(BEAM, `${line(60)}\n${line(63)}`))).toMatch(/two dimension lines/);
  });

  it("calls a small view on an empty sheet undersized, and the same view at the next scales not", () => {
    const view = (scale: string, w: number) => only(BEAM, `BT /F2 1 Tf 5.4 0 0 5.4 60 400 Tm (ELEVATION ${scale} = 1'-0") Tj ET\n0.9 w\n60 200 m\n${60 + w} 200 l\n${60 + w} 230 l\n60 230 l\nh S\n60 210 m\n${60 + w} 210 l\nS`);
    expect(layoutOf(view('3/4"', 200), "shop")).toMatchObject({ verdict: "undersized", scale: '3/4" = 1\'-0"' });
    expect(layoutOf(view('1 1/2"', 400), "shop").verdict).toBe("the next larger scale does not fit");
  });
});

it("knows the scale after each one", () => {
  expect([`ELEVATION 1 1/2" = 1'-0"`, `ELEVATION 1/2" = 1'-0"`, `FACE FULL SIZE`, "PLAN 1:50", "PLAN 1:1"].map(nextLarger)).toEqual([2, 1.5, 1, 1.25, 1]);
});
