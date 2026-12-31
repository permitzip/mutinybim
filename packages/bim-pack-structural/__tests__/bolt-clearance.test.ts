// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import type { ModelState } from "@permitzip/bim-kernel/types";
import { framePackage, type FrameJointReport } from "../src/fabrication/frame-package";
import { drawingWords } from "../src/fabrication/frame-page";
import { ACCESS, BUILDING_JOB, COPED, FASTENING, SPECIFICATIONS, gridFrame, GRIDS, steelFrame } from "./steel-frame-kit";

/**
 * Every distance expected here is worked out by hand from published section sizes and the stated joint, in inches:
 * W10X33 is 9.73 deep, 7.96 wide, tf 0.435, tw 0.290. W18X35 is 17.7 deep, 6.00 wide, tf 0.425, tw 0.300. W12X26 is 12.2
 * deep, 6.49 wide, tf 0.380, tw 0.230. Bolts are 3/4 x 2 at 3 in, through a 7/16 plate and the beam's web. The hardware
 * and tool sizes are made up for these tests.
 */
const IN = 25.4;
type Access = Readonly<Record<string, unknown>>;
type Spec = Readonly<Record<string, unknown>>;
const withAccess = (access: Access | undefined, more: Spec = {}, fastening: Spec = {}) => ({ ...more, fastening: { ...FASTENING, ...fastening, ...(access ? { access } : {}) } });
interface Case { readonly access?: Access | undefined; readonly spec?: Spec; readonly fastening?: Spec; }
/** The small frame's job with one access for every joint, or for one design and the full one for the rest. */
const job = (o: Case = {}) => { const a = "access" in o ? o.access : ACCESS; return { ...BUILDING_JOB, fabricator: { ...BUILDING_JOB.fabricator, plateSide: "left_from_support" }, specifications: { ...BUILDING_JOB.specifications,
  flange: withAccess(a, { ...SPECIFICATIONS.flange, ...o.spec }, o.fastening), web: withAccess(a, { ...SPECIFICATIONS.web, ...o.spec }, o.fastening), girder: withAccess(a, { ...SPECIFICATIONS.girder, ...o.spec }, o.fastening), coped: withAccess(a, { ...COPED, ...o.spec }, o.fastening) } }; };
const FRAME = steelFrame({ more: GRIDS });
/** The joints alone. With no paper named, no sheet is drawn, and every joint is still worked out. */
const joints = (whole: ReturnType<typeof job>, model: ModelState = FRAME): ReadonlyMap<string, FrameJointReport> => { const { paper: _none, ...fabricator } = whole.fabricator, made = framePackage(model, { ...whole, fabricator }); if ("problems" in made) throw new Error(made.problems.join("\n")); return new Map(made.report.joints.map((j) => [j.id, j])); };
const answer = (j: FrameJointReport | undefined, question: string) => { const a = j?.boltAccess?.answers.find((x) => x.question === question); if (!a) throw new Error(`no ${question}`); return a; };
const results = (j: FrameJointReport | undefined) => ["fit", "entry", "nut", "tool"].map((q) => answer(j, q).result);

const inches = (room: { readonly required: number; readonly available: number } | null) => [(room?.required ?? NaN) / IN, (room?.available ?? NaN) / IN] as const;
/** A round part is measured as one with 48 sides just outside it, so up to 0.002 in nearer than it is. */
const near = (got: readonly [number, number], required: number, available: number) => { expect(Math.abs(got[0] - required)).toBeLessThan(0.0005); expect(available - got[1]).toBeGreaterThan(-0.0005); expect(available - got[1]).toBeLessThan(0.0025); };
const tool = (steps: readonly (readonly [number, number])[], radial = 0.125, axial = 0.5) => ({ ...ACCESS.tool, steps: steps.map(([diameter, length]) => ({ diameter: diameter * IN, length: length * IN })), radialClearance: radial * IN, axialClearance: axial * IN });
/** The small frame with its web bolts as near the column as they can be: 5.145 in from its middle, 1.165 in past its flange tips. */
const close = (length: number, access: Access = {}) => { const all = job({ access: { ...ACCESS, insertClearance: 0.5 * IN, ...access } }); return { ...all, specifications: { ...all.specifications, web: { ...all.specifications.web, plateWidth: 7 * IN, boltLineFromSupport: 5 * IN, boltLength: length * IN } } }; };
/** Two fillers 12 in apart on one girder. Each plate is on the filler's side toward the second filler. */
const pair = gridFrame({ across: 1, up: 1, bayFt: [16, 20], fillers: [0.5, 0.55] });
const pairJob = (access: Access) => ({ ...job({ access }), members: pair.members, joints: pair.joints, columnBases: "not_in_this_job", bases: undefined });
const second = (access: Access) => joints(pairJob(access) as never, pair.model).get("f001:start");

describe("room for field bolts", () => {
  it("passes a bolt that fits, goes in, takes its nut and lets the tool on, with the distances worked out by hand", () => {
    const j = joints(job()).get("b00:start");
    expect(j?.geometry).toBe("ready");
    expect(results(j)).toEqual(["PASS", "PASS", "PASS", "PASS"]);
    near(inches(answer(j, "fit").radial), 0.375, 0.8125 / 2);
    // The next bolt is 3 in away and its head or nut is 0.75 in to its corner.
    near(inches(answer(j, "entry").radial), 0.75 + 0.125, 2.25);
    near(inches(answer(j, "tool").radial), 1 + 0.125, 2.25);
    // The bolt's own length, its head and the clearance.
    expect((answer(j, "entry").axial?.required ?? 0) / IN).toBeCloseTo(2 + 0.5 + 0.125, 6);
    // Past the washer the bolt stands 2 - 0.4375 - 0.23 - 0.125, and the 10 in tool is put on over that.
    expect((answer(j, "tool").axial?.required ?? 0) / IN).toBeCloseTo(0.125 + 1.2075 + 10 + 0.5, 6);
    expect(j?.boltAccess).toMatchObject({ result: "PASS", method: "snug tight, test specification", scenario: expect.stringContaining("with all of this job's steel in place") as string, envelope: expect.stringContaining("synthetic, for tests only, SYNTHETIC-TOOL-1") as string });
    // The coped filler's top bolt is 3.125 in down and 3.15 in from the girder's middle. The girder's flange is 0.425 in thick and 3 in to its tip.
    const coped = joints(job()).get("f1:start");
    near(inches(answer(coped, "tool").radial), 1.625, Math.hypot(3.125 - 0.425, 3.15 - 3));
    expect(answer(coped, "tool").part).toBe("g1, W18X35");
  });

  it("fails a bolt that meets the column's flange on its way in, and passes a shorter one at the same place", () => {
    const long = joints(close(4.5)).get("b00:start"), entry = answer(long, "entry");
    expect(entry).toMatchObject({ result: "FAIL", part: "c00, W10X33", side: "plate", next: expect.stringContaining("connection design") as string });
    near(inches(entry.radial), 1.25, 0.145 + 5 - 7.96 / 2);
    // From the plate's outer face, 0.115 + 0.4375 from the beam's middle, to the inside of the flange at 4.865 - 0.435.
    near(inches(entry.axial), 4.5 + 0.5 + 0.5, 4.43 - 0.5525);
    expect(long?.geometry).toBe("blocked");
    expect(answer(joints(close(2)).get("b00:start"), "entry").result).toBe("PASS");
  });

  it("tells one side from the other: a bolt that fails from the plate's side goes in from the beam's", () => {
    // 3.125 + 0.5 + 0.5 is more than the 3.8775 in there is on the plate's side, and less than the 4.315 in on the web's.
    const from = (headSide: string) => joints(close(3.125, { headSide, tool: tool([[1.75, 1]], 0, 0) })).get("b00:start");
    expect(results(from("plate"))).toEqual(["PASS", "FAIL", "PASS", "PASS"]);
    expect(results(from("beam_web"))).toEqual(["PASS", "PASS", "PASS", "PASS"]);
    near([(answer(from("beam_web"), "entry").axial?.required ?? 0) / IN, (answer(from("beam_web"), "entry").axial?.available ?? 0) / IN], 4.125, 4.43 - 0.115);
  });

  it("finds a tool too long for the room behind it, at the flange", () => {
    // On the web's side there is 4.315 in, and a tool 2.5 in long needs 0.125 + 1.2075 + 2.5 + 0.5 = 4.3325.
    const j = (length: number) => answer(joints(close(2, { tool: tool([[2.2, length]]) })).get("b00:start"), "tool");
    expect(j(2.5)).toMatchObject({ result: "FAIL", part: "c00, W10X33" });
    near(inches(j(2.5).axial), 4.3325, 4.315);
    near(inches(j(2.5).radial), 1.225, 1.165);
    expect(j(2.4).result).toBe("PASS");
  });

  it("finds a tool too wide for the bolts around it, when the bolt itself fits, goes in and takes its nut", () => {
    const wide = joints(job({ access: { ...ACCESS, tool: tool([[4.3, 3]]) } })).get("b00:start");
    expect(results(wide)).toEqual(["PASS", "PASS", "PASS", "FAIL"]);
    near(inches(answer(wide, "tool").radial), 2.275, 2.25);
    expect(answer(wide, "tool").part).toBe("bolt 2 at b00:start");
    expect(results(joints(job({ access: { ...ACCESS, tool: tool([[4.2, 3]]) } })).get("b00:start"))).toEqual(["PASS", "PASS", "PASS", "PASS"]);
  });

  it("finds a plate welded beside the bolts, whichever other steel is up", () => {
    // The first filler's plate stands 12 - 0.5525 in from this one's middle, and the nut is on 0.115 in of web.
    for (const steelInPlace of ["whole_job", "this_joint", undefined]) {
      const a = answer(second({ ...ACCESS, steelInPlace, tool: tool([[2, 4], [3, 6.2]]) }), "tool");
      expect(a).toMatchObject({ result: "FAIL" });
      if (steelInPlace !== "whole_job") { expect(a.part).toBe("the plate at f000:start"); near(inches(a.axial), 0.125 + 1.2075 + 10.2 + 0.5, 12 - 0.5525 - 0.115); }
    }
  });

  it("leaves open what depends on which steel is up first, until that is stated", () => {
    // Only the heads of the first filler's bolts, 0.5 in past its plate, are in this tool's 11.03 in.
    const at = (steelInPlace: string | undefined) => second({ ...ACCESS, steelInPlace, tool: tool([[2, 4], [3, 5.2]]) });
    const open = at(undefined), a = answer(open, "tool");
    expect(a).toMatchObject({ result: "NOT CHECKED", part: expect.stringMatching(/^bolt \d at f000:start$/) as string, why: expect.stringContaining("steelInPlace does not say") as string });
    expect(open?.geometry).toBe("ready");
    expect(answer(at("whole_job"), "tool").result).toBe("FAIL");
    expect(answer(at("this_joint"), "tool").result).toBe("PASS");
    expect(at("this_joint")?.boltAccess?.scenario).toContain("only the two pieces it joins");
  });

  it("never passes what an input is missing for, and names the input", () => {
    const without = (key: string) => { const { [key]: _left, ...rest } = ACCESS as Record<string, unknown>; return joints(job({ access: rest })).get("b00:start"); };
    expect(results(without("tool"))).toEqual(["PASS", "PASS", "PASS", "NOT CHECKED"]);
    expect(answer(without("tool"), "tool").why).toBe("not stated: access.tool");
    expect(results(joints(job({ fastening: { installation: undefined } })).get("b00:start"))).toEqual(["PASS", "PASS", "PASS", "NOT CHECKED"]);
    expect(results(without("headSide"))).toEqual(["PASS", "NOT CHECKED", "NOT CHECKED", "NOT CHECKED"]);
    expect(results(without("nutHeight"))).toEqual(["PASS", "PASS", "NOT CHECKED", "NOT CHECKED"]);
    expect(results(without("insertClearance"))).toEqual(["PASS", "NOT CHECKED", "NOT CHECKED", "PASS"]);
    expect(results(joints(job({ fastening: { washerPlace: "as the erector finds best" } })).get("b00:start"))).toEqual(["PASS", "NOT CHECKED", "NOT CHECKED", "NOT CHECKED"]);
    const none = joints(job({ access: undefined })).get("b00:start");
    expect(results(none)).toEqual(["PASS", "NOT CHECKED", "NOT CHECKED", "NOT CHECKED"]);
    expect(none?.boltAccess).toMatchObject({ result: "NOT CHECKED", envelope: null });
    // A neighbor whose own hardware nobody stated cannot be passed by either.
    const half = job(), at = joints({ ...half, specifications: { ...half.specifications, girder: withAccess(undefined, SPECIFICATIONS.girder) } } as never).get("f0:start");
    expect(at?.boltAccess?.result).toBe("NOT CHECKED");
  });

  it("does not pass beside steel that is not known", () => {
    const j = joints({ ...job(), joints: BUILDING_JOB.joints.filter((q) => q.beam !== "b10") } as never);
    expect(answer(j.get("b00:end"), "tool")).toMatchObject({ result: "NOT CHECKED", why: expect.stringContaining("b10:start is not known yet") as string });
    expect(answer(j.get("b00:start"), "tool").result).toBe("PASS");
  });

  it("fails a bolt too short for its nut", () => {
    const a = answer(joints(job({ spec: { boltLength: 1.5 * IN } })).get("b00:start"), "nut");
    expect(a.result).toBe("FAIL");
    // 0.4375 + 0.23 of steel, a washer and the nut.
    near(inches(a.axial), 0.6675 + 0.125 + 0.75, 1.5);
  });

  it("gives the same distances in a frame that is turned, drawn the other way or mirrored", () => {
    const distances = (whole: ReturnType<typeof job>, model?: ModelState) => [...joints(whole, model)].filter(([k]) => /^[bg]/.test(k)).sort(([a], [b]) => a.localeCompare(b)).map(([, j]) => j.boltAccess?.answers.map((a) => [a.result, ...[a.radial, a.axial].flatMap((r) => [r?.required.toFixed(1), r?.available.toFixed(1)])].join()).join(" | ")).sort();
    const plain = distances(close(4.5));
    expect(plain.some((d) => d?.includes("FAIL"))).toBe(true);
    expect(distances(close(4.5), steelFrame({ turnDeg: 33 }))).toEqual(plain);
    expect(distances(close(4.5), steelFrame({ reversed: true }))).toEqual(plain);
    const right = close(4.5);
    expect(distances({ ...right, fabricator: { ...right.fabricator, plateSide: "right_from_support" } })).toEqual(plain);
  });

  it("answers for every bolt of a group by itself", () => {
    const made = framePackage(FRAME, job()), text = (what: string) => { if ("problems" in made) throw new Error(made.problems[0]); const f = made.files.find((q) => q.name.includes(what)); return typeof f?.data === "string" ? f.data : ""; };
    const rows = text("_register_access").split("\r\n").filter((r) => r.startsWith("g0:start,"));
    expect(rows).toHaveLength(4 * 4);
    expect(new Set(rows.map((r) => r.split(",")[1]))).toEqual(new Set(["1", "2", "3", "4"]));
    expect(JSON.parse(text("manifest")) as unknown).toMatchObject({ joints: expect.arrayContaining([expect.objectContaining({ id: "g0:start", boltAccess: expect.objectContaining({ result: "PASS" }) as unknown })]) as unknown });
  });

  it("refuses sizes no hardware has, and a named tool without its maker's data", () => {
    const why = (access: Access) => { const r = framePackage(FRAME, job({ access: { ...ACCESS, ...access } })); return "problems" in r ? r.problems.join() : ""; };
    expect(why({ nutAcross: 1.5 })).toContain("nutAcross does not go with this bolt's diameter");
    expect(why({ tool: tool([[1.4, 3]]) })).toContain("no wider than the nut");
    expect(why({ tool: { ...ACCESS.tool, name: "Impact wrench" } })).toContain("only with its maker's data");
  });
});

describe("what a bolt with no room does to the files", () => {
  it("holds back the pieces of a joint that fails, and never calls the job complete", () => {
    const all = job(), made = framePackage(FRAME, { ...all, specifications: { ...all.specifications, coped: withAccess({ ...ACCESS, tool: tool([[5.4, 3]]) }, COPED) } });
    if ("problems" in made) throw new Error(made.problems.join("\n"));
    const { report, files } = made;
    expect(report.complete).toBe(false);
    expect(report.joints.filter((j) => j.geometry === "blocked").map((j) => j.id)).toEqual(["f1:start", "f1:end"]);
    expect(report.members.filter((m) => m.state === "withheld").map((m) => m.id).sort()).toEqual(["f1", "g1", "g2"]);
    expect(report.exceptions[0]).toMatchObject({ kind: "no_bolt_room", about: "f1:start", says: expect.stringContaining("Ask the erector") as string });
    expect(files.every((f) => !f.name.endsWith(".pdf") || f.name.includes("PARTIAL"))).toBe(true);
    expect(report.exceptions.filter((x) => x.kind === "withheld").map((x) => x.about).sort()).toEqual(["f1", "g1", "g2"]);
  });

  it("allows a job that was not checked, and says so on the drawings, in the lists and in the issue's record", () => {
    const issue = { revision: "A", date: "2026-12-30", note: "First issue" }, all = { ...job({ access: undefined }), issue }, made = framePackage(FRAME, all);
    if ("problems" in made) throw new Error(made.problems.join("\n"));
    expect(made.report.complete).toBe(true);
    expect(made.report.exceptions.some((x) => x.kind === "bolt_room_not_checked" && x.about.includes("g0:start"))).toBe(true);
    const pdf = made.files.find((f) => f.name.includes("field") && f.name.endsWith(".pdf"));
    expect(drawingWords(pdf?.data as Uint8Array).map((t) => t.text)).toEqual(expect.arrayContaining([expect.stringContaining("ROOM TO TIGHTEN THEM: NOT CHECKED")]));
    const record = made.files.find((f) => f.name.endsWith("job-record.json"))?.data as string, previous: unknown = JSON.parse(record);
    expect(previous).toMatchObject({ boltAccess: expect.arrayContaining([expect.objectContaining({ joint: "g0:start", result: "NOT CHECKED" })]) as unknown });
    // The next issue states the tool, so every answer changes, and the exceptions say so.
    const next = framePackage(FRAME, { ...job(), issue: { revision: "B", date: "2026-12-31", note: "Bolt room" }, previous });
    if ("problems" in next) throw new Error(next.problems.join("\n"));
    expect(next.report.changes?.boltAccess).toHaveLength(18);
    expect(next.report.changes?.boltAccess[0]).toMatchObject({ from: "NOT CHECKED", to: "PASS" });
    expect(next.report.exceptions.some((x) => x.kind === "changed" && x.about === "g0:start" && x.says.includes("was NOT CHECKED in revision A and is PASS now"))).toBe(true);
  });
});
