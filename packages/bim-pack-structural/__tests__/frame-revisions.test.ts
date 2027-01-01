// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId } from "@permitzip/bim-kernel";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { RECORD_NAME, type JobRecord } from "../src/fabrication/frame-record";
import { KIND_DESIGNS, KINDS_JOB, kindsFrame } from "./connection-kinds-kit";
import { catalogue } from "./mixed-profiles-kit";
import { run } from "./shear-plate-kit";
import { BUILDING_JOB, steelFrame } from "./steel-frame-kit";

/**
 * A second issue after one change of each kind, on a frame with every kind of connection. What may change is written down
 * by hand from the frame: which members the change touches, and which drawings show them.
 */
type Frame = Parameters<typeof kindsFrame>[0];
const made = (frame: Frame, job: unknown): FramePackage => { const p = framePackage(kindsFrame(frame), job, { timeStamp: "2026-12-31T00:00:00Z" }); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
const base = { ...KINDS_JOB, shapes: { catalogue: catalogue() } }, IN = 25.4;
const issue = (revision: string, note: string) => ({ revision, date: revision === "A" ? "2026-12-30" : "2026-12-31", note });
const first = made({}, { ...base, issue: issue("A", "First issue") }), record = first.files.find((f) => f.name.endsWith(RECORD_NAME));
const previous = JSON.parse(String(record?.data)) as JobRecord;
const second = (frame: Frame, job: object = {}) => made(frame, { ...base, ...job, previous, issue: issue("B", "One change") });
const members = (p: FramePackage) => (p.report.changes?.members ?? []).filter((m) => m.change !== "unchanged").map((m) => `${m.id}: ${m.what.join(", ")}`).sort();
const redrawn = (p: FramePackage) => p.report.drawings.filter((d) => d.state !== "unchanged").map((d) => d.number);
const markOf = (p: FramePackage, id: string) => previous.members.find((m) => m.id === id && p)?.mark ?? "";
const kept = (p: FramePackage, id: string, kind: string) => { const name = `${kind}_${markOf(p, id)}.`; const of = (q: FramePackage) => q.files.filter((f) => f.name.includes(name)).map((f) => ({ name: f.name, data: f.data })); expect(of(first).length).toBeGreaterThan(0); expect(of(p)).toEqual(of(first)); };

it("changes nothing when nothing changed", () => {
  const p = second({});
  expect(members(p)).toEqual([]); expect(redrawn(p)).toEqual([]);
});

it("follows a thicker end plate into the girders it shortens, and leaves the other girder and the ties", () => {
  const p = second({}, { specifications: { ...KIND_DESIGNS, end_plate: { ...KIND_DESIGNS.end_plate, plateThickness: 0.625 * IN } } });
  // An end plate is welded to the girder's end, so the girder is cut shorter by the difference at each such end.
  expect(members(p).map((m) => m.split(":")[0])).toEqual(["kg0", "kg2a", "kg2b"]);
  for (const id of ["kg1", "kb00", "kb01", "kb10", "kb11", "kf0"]) kept(p, id, "beam");
  expect(redrawn(p)).toEqual(expect.arrayContaining([markOf(p, "kg0"), markOf(p, "kg2a"), markOf(p, "kg2b")]));
});

it("follows a longer bay into the two ties that span it", () => {
  const p = second({ farFt: 37 }), cut = members(p);
  expect(cut.map((m) => m.split(":")[0])).toEqual(expect.arrayContaining(["kb10", "kb11"]));
  expect(cut.filter((m) => /^(kg0|kg1|kb00|kb01|kf0|kc0|kc1)/.test(m))).toEqual([]);
  for (const id of ["kg0", "kg1", "kf0"]) kept(p, id, "beam");
  const [was, now] = [first, p].map((q) => (JSON.parse(String(q.files.find((f) => f.name.endsWith("_job-manifest.json"))?.data)) as { readonly pieces: readonly { readonly id: string; readonly lengthMm: number }[] }).pieces.find((x) => x.id === "kb10")?.lengthMm ?? 0);
  expect((now ?? 0) - (was ?? 0)).toBeCloseTo(12 * IN, 6);
});

it("gives out no old drawing of a filler whose new shape its connection does not cover", () => {
  const swapped = { sections: { kf0: "C10X15.3" } }, p = second(swapped);
  expect(p.report.complete).toBe(false);
  expect(p.report.joints.filter((j) => j.geometry !== "ready").map((j) => [j.id, j.geometry])).toEqual([["kf0:start", "unsupported"], ["kf0:end", "unsupported"]]);
  // The girders that hold it have its holes to drill, so they wait with it.
  expect(members(p)).toEqual(["kf0: ", "kg0: ", "kg1: "]); expect(p.files.some((f) => f.name.includes(`beam_${markOf(p, "kf0")}.`))).toBe(false);
  // A partial job says so on every sheet, so only the machine files stay as they were.
  for (const id of ["kb00", "kb10", "kg2a"]) { const name = `beam_${markOf(p, id)}.nc1`; expect(p.files.find((f) => f.name.endsWith(name))?.data).toEqual(first.files.find((f) => f.name.endsWith(name))?.data ?? "none"); }
  expect(p.report.joints.find((j) => j.id === "kf0:start")?.reasons.join()).toMatch(/kf0 is a channel, C10X15\.3/);
});

it("takes the old name off steel that is gone, and gives the new steel a new one", () => {
  const p = second({}, { members: KINDS_JOB.members.filter((m) => m !== "kf0"), joints: KINDS_JOB.joints.filter((j) => j.beam !== "kf0") });
  expect(p.report.changes?.members.find((m) => m.id === "kf0")).toMatchObject({ change: "removed" });
  expect(p.report.pieces.map((x) => x.provisionalMark)).not.toContain(markOf(p, "kf0"));
});

it("finds a clear place for the revision triangle where the steel's own lines run close to the cloud", () => {
  const whole = (model: Parameters<typeof framePackage>[0], job: object): FramePackage => { const p = framePackage(model, { ...BUILDING_JOB, ...job }, { timeStamp: "2026-12-31T00:00:00Z" }); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
  const a = whole(steelFrame(), { issue: issue("A", "First issue") }), before: unknown = JSON.parse(String(a.files.find((f) => f.name.endsWith(RECORD_NAME))?.data));
  // A deeper girder moves its plate on a column whose top view is full of hidden lines. The whole set is made only if nothing is printed over.
  const b = whole(run(steelFrame(), { type: "set_element_values", elementIds: [asElementId("g1")], values: { "struct.section": "W21X44" } }), { previous: before, issue: issue("B", "Girder g1 to W21X44") });
  expect(b.report.complete).toBe(true); expect(b.report.changes?.members.find((m) => m.id === "g1")?.change).toBe("changed");
});
