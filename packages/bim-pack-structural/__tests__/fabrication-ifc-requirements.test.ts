// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { unitSystemOf } from "@permitzip/bim-kernel";
import { checkInformation, openIfc, type FrameCoreResult } from "../src/fabrication/core.js";
import { steelRequirements, unmetRequirements } from "../src/fabrication/frame-ifc-requirements";
import { framePackage, settle } from "../src/fabrication/frame-package";
import { readFrameJob } from "../src/fabrication/frame-request";
import { StepFile } from "./ifc-damage-kit";
import { BUILDING_JOB, steelFrame } from "./steel-frame-kit";

/** What a file has to say in words, by an open standard's own document. Nothing here looks at a shape. */
const model = steelFrame(), given = readFrameJob(BUILDING_JOB, unitSystemOf(model));
let core: FrameCoreResult | null = null;
framePackage(model, BUILDING_JOB, { timeStamp: "2026-12-30T00:00:00Z", tamper: (c) => (core = c) });
if ("problems" in given) throw new Error(given.problems.join("\n"));
const settled = settle(model, given.job, undefined);
if ("problems" in settled) throw new Error(settled.problems.join("\n"));
const asks = steelRequirements(settled.expected), whole = (): string => { if (!core) throw new Error("no file"); return (core as FrameCoreResult).ifc; };
const unmet = (change: (f: StepFile) => void, requirements = asks) => { const f = new StepFile(whole()); change(f); return unmetRequirements(requirements, openIfc(f.text())); };
const label = (v: string): string => `IFCLABEL('${v}')`;

it("asks about every kind of thing in the file, and finds all of it said", () => {
  const r = checkInformation(asks, openIfc(whole()));
  expect(r.map((s) => [s.name.split(":")[0], s.applicable, s.failures.length])).toEqual([
    ["The project names its model and revision", 1, 0], ["Beams and columns", 15, 0], ["Plates and angles", 48, 0], ["What the shop welds on is in an assembly", 24, 0], ["An assembly has its main piece, mark and weight", 9, 0],
    ["Bolts", 60, 0], ["Anchor rods", 24, 0], ["Welds", 24, 0], ["Holes", 168, 0],
  ]);
});
it.each<[string, (f: StepFile) => void, RegExp]>([
  ["a missing property", (f) => { f.property(f.find("g0"), "SourceElement").args[0] = "'Source'"; }, /Beams and columns.*SourceElement/],
  ["a grade the job does not have", (f) => { for (const [, l] of f.of("IFCMATERIAL")) if (l.args[0] === "'A992'") l.args[0] = "'S355'"; }, /Beams and columns.*A992/],
  ["a bolt of a grade the job does not have", (f) => { f.property(f.find("g0:start/bolt-1"), "Grade").args[2] = label("A490"); }, /Bolts.*Grade/],
  ["a weld in no assembly", (f) => f.forget(f.find("g0:start/weld"), "IFCRELAGGREGATES"), /Welds.*IFCELEMENTASSEMBLY/],
  ["a welded plate in no assembly", (f) => f.forget(f.find("g0:start.plate"), "IFCRELAGGREGATES"), /What the shop welds on/],
  ["a value of another type", (f) => { f.property(f.find("g0:start/bolt-1"), "GripLength").args[2] = label("18.7"); }, /Bolts.*GripLength/],
  ["an empty text", (f) => { f.property(f.find("g0:start.plate"), "DesignDocument").args[2] = label(""); }, /Plates and angles.*DesignDocument/],
  ["a size of nothing", (f) => { f.property(f.find("g0:start/weld"), "WeldSize").args[2] = "IFCLENGTHMEASURE(0.)"; }, /Welds.*WeldSize/],
  ["a project that names no model", (f) => { f.property(f.of("IFCPROJECT")[0]?.[0] ?? "", "SourceModel").args[0] = "'Model'"; }, /The project names/],
])("finds %s", (_, change, says) => {
  expect(unmet(change).map((q) => q.says).join("\n")).toMatch(says);
});
it("does not find steel that is of the wrong size or in the wrong place, which the other checks are for", () => {
  expect(unmet((f) => { f.move(f.find("g0:start/bolt-1"), [0, 0, 50]); const [s] = f.solids(f.find("g0:start.plate")); if (s) f.section(s).args[4] = "15.875"; })).toEqual([]);
});
it("says so where a thing is written as another kind, since nothing is then there to ask", () => {
  expect(unmet((f) => { for (const [, l] of f.of("IFCFASTENER")) l.args[8] = ".GLUE."; }).map((q) => q.says)).toContain('has nothing that "Welds: what they join, their size and design" is about');
});
it("refuses a document it cannot hold this file against, and a file of another standard, and passes neither", () => {
  expect(() => unmetRequirements(asks.replace(/IFC4X3_ADD2/g, "IFC2X3"), openIfc(whole()))).toThrow();
  expect(() => unmetRequirements(asks.replace(/ifcVersion="IFC4X3_ADD2"/g, 'ifcVersion="IFC9"'), openIfc(whole()))).toThrow(/IFC9/);
  expect(() => unmetRequirements("<ids/>", openIfc(whole()))).toThrow();
  expect(() => unmetRequirements(asks.replace("http://standards.buildingsmart.org/IDS\" xmlns:xs", "http://example.org/IDS-2\" xmlns:xs"), openIfc(whole()))).toThrow();
  expect(() => unmet((f) => { f.head = f.head.replace("IFC4X3_ADD2", "IFC2X3"); })).toThrow(/IFC4X3/);
});
it("asks nothing of a kind the job does not have", () => {
  const { bases: _, ...job } = { ...BUILDING_JOB, columnBases: "not_in_this_job" }, r = readFrameJob(job, unitSystemOf(model));
  if ("problems" in r) throw new Error(r.problems.join("\n"));
  const s = settle(model, r.job, undefined);
  if ("problems" in s) throw new Error(s.problems.join("\n"));
  expect(steelRequirements(s.expected)).not.toContain("Anchor rods");
});
