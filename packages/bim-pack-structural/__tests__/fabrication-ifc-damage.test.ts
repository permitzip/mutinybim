// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { unitSystemOf } from "@permitzip/bim-kernel";
import type { FrameCoreResult } from "../src/fabrication/core.js";
import { checkFabricationIfc, IFC_AREAS, type IfcArea } from "../src/fabrication/frame-ifc";
import { framePackage, settle } from "../src/fabrication/frame-package";
import { readFrameJob } from "../src/fabrication/frame-request";
import { expectedInModel } from "../src/fabrication/job-axes";
import { damaged, DAMAGES, type DamageArea } from "./ifc-damage-kit";
import { BUILDING_JOB, steelFrame } from "./steel-frame-kit";

/**
 * A 3D model file with one thing wrong in it is refused, for that reason, by the name of what is wrong. The damages are
 * made in the file's own text by a kit that knows neither the writer nor the checks. With FABRICATION_DAMAGE_OUT set to a
 * folder, each damaged file is written there with what was said of it.
 */
const AREAS: Readonly<Record<DamageArea, IfcArea>> = { file: "standard", geometry: "geometry", material: "material", relationship: "relationships", identity: "identity", information: "information" };
const model = steelFrame(), OUT = process.env.FABRICATION_DAMAGE_OUT;
let core: FrameCoreResult | null = null;
const made = framePackage(model, BUILDING_JOB, { timeStamp: "2026-12-30T00:00:00Z", tamper: (c) => (core = c) });
const given = readFrameJob(BUILDING_JOB, unitSystemOf(model));
if ("problems" in given) throw new Error(given.problems.join("\n"));
const settled = settle(model, given.job, undefined);
if ("problems" in settled) throw new Error(settled.problems.join("\n"));
const expected = expectedInModel(settled.expected, settled.axes);
const steel = (): FrameCoreResult => { if (!core) throw new Error("no steel was made"); return core; };
const check = (text: string) => checkFabricationIfc(text, expected, { steel: steel(), units: unitSystemOf(model), origin: { model: String(model.modelId), revision: Number(model.revision), complete: true, issue: null } });
const keep = (name: string, text: string, said: unknown): void => { if (!OUT) return; mkdirSync(OUT, { recursive: true }); const stem = path.join(OUT, name.replace(/[^a-z0-9]+/gi, "-")); writeFileSync(`${stem}.ifc`, text); writeFileSync(`${stem}.json`, `${JSON.stringify(said, null, 1)}\n`); };

it("passes the file as it was made, and counts all of it", () => {
  if ("problems" in made) throw new Error(made.problems.join("\n"));
  const r = check(steel().ifc);
  expect(r.findings).toEqual([]);
  expect(r.checks).toHaveLength(IFC_AREAS.length);
  for (const c of [...r.entities, ...r.relations]) expect(c).toEqual({ ...c, inFile: c.expected, correct: c.expected });
  // By hand: 15 members. 9 beams with a plate at each end, and 6 bases of a plate and 4 washers.
  const count = Object.fromEntries([...r.entities, ...r.relations].map((c) => [c.what, c.expected]));
  expect(count).toMatchObject({ members: 15, "plates and angles": 9 * 2 + 6 * 5, "anchor rods": 6 * 4, welds: 9 * 2 + 6, "single plate": 18, "column base": 6, "anchor rod": 24, weld: 24, bolts: 18 });
  keep("undamaged", steel().ifc, r);
});

it.each(DAMAGES)("refuses $name", (d) => {
  const text = damaged(steel().ifc, d), r = check(text), area = AREAS[d.area], own = r.findings.filter((q) => q.area === area && q.id.startsWith(d.about));
  keep(d.name, text, { damage: d.name, expectedCheck: area, about: d.about, findings: r.findings });
  expect(own.length ? "found" : r.findings.slice(0, 6)).toBe("found");
  expect(r.checks[IFC_AREAS.indexOf(area)]?.problems.length).toBeGreaterThan(0);
  // What it says of a thing that is there names its line in the file.
  if (d.about && !d.name.includes("not there")) expect(own[0]?.entity).toMatch(/^#\d+ IFC/);
});

it("stops the whole job for one of them", () => {
  const [d] = DAMAGES;
  if (!d) throw new Error("no damages");
  const r = framePackage(model, BUILDING_JOB, { timeStamp: "2026-12-30T00:00:00Z", tamper: (c) => ({ ...c, ifc: damaged(c.ifc, d) }) });
  expect("problems" in r ? r.problems.join("\n") : "made").toMatch(/3D model file, geometry: .*g0:start\/bolt-1 \(#\d+ IFCMECHANICALFASTENER\) starts 1\.969" from its place\. In the file: .* Expected: /);
});

it("says what it does not measure", () => {
  expect(check(steel().ifc).unverified.join("\n")).toMatch(/heads, nuts, washers and threads have no solid/);
});
