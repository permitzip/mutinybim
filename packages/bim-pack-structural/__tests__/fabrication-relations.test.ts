// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { unitSystemOf } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { framePackage } from "../src/fabrication/frame-package";
import { settle } from "../src/fabrication/frame-package";
import { jobBolts, jobParts } from "../src/fabrication/frame-parts";
import { fastenedBy, jobRelations, type JobRelations } from "../src/fabrication/frame-relations";
import { readFrameJob } from "../src/fabrication/frame-request";
import { KINDS_JOB, kindsFrame } from "./connection-kinds-kit";
import { catalogue } from "./mixed-profiles-kit";
import { BUILDING_JOB, JOB, steelFrame } from "./steel-frame-kit";

/** What holds what, written down by hand from two frames: single plates and bases on one, every other kind of connection on the other. */
const expectedOf = (model: ModelState, job: unknown) => { const r = readFrameJob(job, unitSystemOf(model)); if ("problems" in r) throw new Error(r.problems.join("\n")); const s = settle(model, r.job, undefined); if ("problems" in s) throw new Error(s.problems.join("\n")); return s.expected; };
const building = expectedOf(steelFrame(), BUILDING_JOB), kinds = expectedOf(kindsFrame(), { ...KINDS_JOB, shapes: { catalogue: catalogue() } });
const one = (r: JobRelations, id: string) => r.relations.find((x) => x.id === id), tally = (r: JobRelations) => Object.fromEntries([...new Set(r.relations.map((x) => x.kind))].map((k) => [k, r.relations.filter((x) => x.kind === k).length]));

it("counts the building's: 108 bolts, rods and welds by 66 relations, and 24 connections", () => {
  const r = jobRelations(building), by = (k: string) => r.relations.filter((x) => x.kind === k).flatMap((x) => x.by);
  // 3 girders at 2 ends of 4 bolts, 4 beams and 2 fillers at 2 ends of 3. 6 bases of 4 rods. A weld for each of 18 plates and 6 bases.
  expect([by("bolts").length, by("anchor rod").length, by("weld").length]).toEqual([3 * 2 * 4 + 6 * 2 * 3, 6 * 4, 18 + 6]);
  // One relation for each group of bolts, and one for each rod and weld.
  expect(tally(r)).toEqual({ "single plate": 18, "column base": 6, bolts: 18, "anchor rod": 24, weld: 24 });
});
it("holds a beam to its support by the plate, its weld and its bolts, and a column to its plate by the weld alone", () => {
  const r = jobRelations(building);
  expect(one(r, "g0:start")).toMatchObject({ relating: "c00", related: "g0", by: ["g0:start.plate", "g0:start/bolt-1", "g0:start/bolt-2", "g0:start/bolt-3", "g0:start/bolt-4", "g0:start/weld"] });
  expect(one(r, "g0:start/bolts")).toMatchObject({ by: ["g0:start/bolt-1", "g0:start/bolt-2", "g0:start/bolt-3", "g0:start/bolt-4"] });
  expect([one(r, "g0:start/bolts")?.relating, one(r, "g0:start/bolts")?.related].sort()).toEqual(["g0", "g0:start.plate"]);
  expect(one(r, "g0:start/weld")).toMatchObject({ relating: "c00", related: "g0:start.plate" });
  expect(one(r, "c00:base")).toMatchObject({ relating: "c00:base.plate", related: "c00", by: ["c00:base/weld"] });
  // The rods go on into concrete that is in no steel file. That is said, and no footing is made up.
  expect(r.open).toEqual(["c00", "c01", "c10", "c11", "c20", "c21"].map((c) => expect.objectContaining({ id: `${c}:base/rods`, missing: ["the footing"] })));
});
it("puts welded plates in the assembly of what they are welded to, and leaves field bolts, washers and rods loose", () => {
  const r = jobRelations(building), held = new Map(r.assemblies.map((a) => [a.main, a.holds]));
  expect(held.get("c00")).toEqual(["c00", "g0:start.plate", "b00:start.plate", "c00:base.plate", "g0:start/weld", "b00:start/weld", "c00:base/weld"].sort((a, b) => (held.get("c00") ?? []).indexOf(a) - (held.get("c00") ?? []).indexOf(b)));
  expect(held.get("b00")).toEqual(["b00"]);
  expect(r.loose.filter((l) => /\/bolt-/.test(l.id))).toHaveLength(60); expect(r.loose.filter((l) => /\/rod-/.test(l.id))).toHaveLength(24); expect(r.loose).toHaveLength(60 + 24 + 24);
  // Everything is in one place.
  const all = [...r.assemblies.flatMap((a) => a.holds), ...r.loose.map((l) => l.id)];
  expect(new Set(all).size).toBe(all.length);
});
it("ties a bolt through several pieces to each in turn, and to none it does not go through", () => {
  const r = jobRelations(kinds), through = jobBolts(kinds).filter((b) => b.through.length > 2);
  // A clip angle on each side of a web, and the splice's plate on each side of one.
  expect(through.length).toBeGreaterThan(0);
  for (const b of through) {
    const row = fastenedBy(b), pairs = r.relations.filter((x) => x.kind === "bolts" && x.by.includes(b.id)).map((x) => [x.relating, x.related]);
    expect(pairs).toEqual(row.slice(1).map((id, i) => [row[i], id]));
    // The web is between the two, so no angle is said to touch the other.
    expect(row).toHaveLength(3); expect(b.through).toContain(row[1]); expect(jobParts(kinds).some((p) => p.id === row[1])).toBe(false);
  }
});
it("has shop bolts and welds leave on the piece they fix, whichever kind of connection it is", () => {
  const r = jobRelations(kinds), on = (id: string) => r.assemblies.find((a) => a.holds.includes(id))?.main, shop = jobBolts(kinds).filter((b) => b.shop);
  expect(shop.length).toBeGreaterThan(0);
  for (const b of shop) expect([b.id, on(b.id)]).toEqual([b.id, b.joint.split(":")[0]]);
  for (const p of jobParts(kinds).filter((q) => q.role === "end plate")) expect([p.id, on(p.id)]).toEqual([p.id, p.joint.split(":")[0]]);
  for (const p of jobParts(kinds).filter((q) => q.role.endsWith("splice plate"))) expect([p.id, on(p.id)]).toEqual([p.id, undefined]);
});
it("is the same connection when its beam is drawn the other way", () => {
  const there = jobRelations(building), back = jobRelations(expectedOf(steelFrame({ reversed: true }), BUILDING_JOB));
  expect(tally(back)).toEqual(tally(there));
  // The end that was the start is at the same column.
  expect(one(back, "g0:end")).toMatchObject({ relating: one(there, "g0:start")?.relating, related: "g0" });
});

describe("a job with steel withheld", () => {
  const job = { ...BUILDING_JOB, joints: BUILDING_JOB.joints.filter((j) => j.beam !== "f0") }, r = jobRelations(expectedOf(steelFrame(), job)), p = framePackage(steelFrame(), job, { timeStamp: "2026-12-30T00:00:00Z" });
  if ("problems" in p) throw new Error(p.problems.join("\n"));
  const ifc = String(p.files.find((f) => f.name.endsWith(".ifc"))?.data), out = new Set(p.report.members.filter((m) => m.state === "withheld").map((m) => m.id));
  it("writes no relation with an end that is not there, and lists each with what it lacks", () => {
    expect(out.size).toBeGreaterThan(0);
    for (const x of r.relations) expect([x.relating, x.related].filter((id) => out.has(id))).toEqual([]);
    const lacking = r.open.filter((o) => !o.id.endsWith("/rods"));
    expect(lacking.length).toBeGreaterThan(0);
    for (const o of lacking) { expect(o.missing.length).toBeGreaterThan(0); expect(o.why).toMatch(/withheld/); for (const id of o.missing) expect(out.has(id)).toBe(true); expect(ifc).not.toContain(`'${o.id}',$`); }
    // Every line a relation names is in the file.
    const lines = new Set([...ifc.matchAll(/^#(\d+)=/gm)].map((m) => m[1]));
    for (const m of ifc.matchAll(/^#\d+=IFCREL.*$/gm)) for (const q of m[0].slice(m[0].indexOf("=")).matchAll(/#(\d+)/g)) expect(lines.has(q[1])).toBe(true);
  });
  it("says it is partial wherever it says what was checked", () => {
    expect(p.report.complete).toBe(false); expect(p.report.modelFile?.scope).toMatch(/^PARTIAL: what is withheld is not in the file and was not checked$/);
    expect(ifc).toContain("PARTIAL: some members are withheld");
    expect(p.report.modelFile?.open.length).toBe(r.open.length);
    expect(JOB.members.length - out.size).toBe(p.report.modelFile?.entities.find((c) => c.what === "members")?.expected);
  });
});
