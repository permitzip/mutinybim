// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { framePackage } from "../src/fabrication/frame-package";
import { BASE, gridFrame, JOB, SPECIFICATIONS } from "./steel-frame-kit";

/** Seven bays by five, 200 members, with every file made and checked. The counts come from the bays alone. */
const [ACROSS, UP, FILLERS] = [7, 5, 2];
const { model, members, joints } = gridFrame({ across: ACROSS, up: UP, bayFt: [22, 27], fillers: [1 / 3, 2 / 3], turnDeg: 8 }), columns = members.filter((m) => m.startsWith("c"));
const make = (options: Parameters<typeof framePackage>[2]) => framePackage(model, { ...JOB, members, joints, specifications: { ...SPECIFICATIONS, base: BASE }, columnBases: "in_this_job", bases: columns.map((column) => ({ column, specification: "base" })) }, options);
const swapped = (pdf: Uint8Array, from: string, to: string): Uint8Array => Uint8Array.from(Array.from(pdf, (b) => String.fromCharCode(b)).join("").replaceAll(from, to), (c) => c.charCodeAt(0));

it("makes every file of a building of 200 members, and counts them as its bays do", () => {
  const p = make({ timeStamp: "2026-12-31T00:00:00Z" });
  if ("problems" in p) throw new Error(p.problems.join("\n"));
  const n = { columns: (ACROSS + 1) * (UP + 1), girders: (ACROSS + 1) * UP, ties: ACROSS * (UP + 1), fillers: ACROSS * UP * FILLERS }, beams = n.girders + n.ties + n.fillers;
  expect(members).toHaveLength(n.columns + beams); expect(p.report.complete).toBe(true);
  // A plate at each end of each beam; under each column a base plate and four washers.
  expect(p.report.totals).toMatchObject({ pieces: n.columns + beams + 2 * beams + 5 * n.columns, bolts: 2 * (4 * n.girders + 3 * n.ties + 3 * n.fillers), anchorRods: 4 * n.columns });
  expect(p.report.pieces.reduce((sum, q) => sum + q.quantity, 0)).toBe(p.report.totals.pieces);
  // The plan is too big for one sheet at a readable scale, so it comes in parts that together show every beam.
  expect(p.report.drawings.filter((d) => d.title.toUpperCase().includes("PLAN")).length).toBeGreaterThan(1);
}, 180_000);

it("writes nothing when a plan in parts does not say where its steel goes on", () => {
  const p = make({ tamper: (c) => ({ ...c, sheets: c.sheets.map((s) => (s.kind === "plan" ? { ...s, pdf: swapped(s.pdf, "MATCH LINE", "OTHER LINE") } : s)) }) });
  expect("problems" in p ? p.problems.join("\n") : "NOT REFUSED").toMatch(/E-\d has \w+ and no match line to E-\d, which has \w+/);
}, 180_000);
