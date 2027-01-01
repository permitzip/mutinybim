// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId } from "@permitzip/bim-kernel";
import type { Command } from "@permitzip/bim-kernel/commands";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { FRAME_FABRICATION_EXPORT_TARGET, FRAME_FABRICATION_READ } from "../src/fabrication";
import { boltRoom, type JointClearance } from "../src/fabrication/frame-clearance";
import { checkJobFiles } from "../src/fabrication/frame-manifest";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { printedColumn } from "../src/fabrication/frame-page";
import { RECORD_NAME, type JobRecord } from "../src/fabrication/frame-record";
import { KIND_DESIGNS, KINDS_JOB, kindsFrame } from "./connection-kinds-kit";
import { catalogue } from "./mixed-profiles-kit";
import { run } from "./shear-plate-kit";
import { ACCESS, BUILDING_JOB as WHOLE, FASTENING, gridFrame } from "./steel-frame-kit";

/**
 * What may be called validated: a complete job asked for as one, with room for the bolts at every joint. NOT CHECKED
 * stops it as much as FAIL does, and is never turned into PASS. Anything else is a preview and says so.
 */
const IN = 25.4, LINE = "PREVIEW: ROOM FOR BOLTS NOT CHECKED", MANIFEST = "NOT-FOR-FABRICATION_job-manifest.json", TIME = { timeStamp: "2026-12-30T00:00:00Z" };
/** One bay with a filler: 4 columns on their bases, 2 girders to column flanges, 2 beams to column webs and a filler to the girders. 10 joints. */
const bay = gridFrame({ across: 1, up: 1, bayFt: [16, 20], fillers: [0.5] });
const BUILDING_JOB = { ...WHOLE, members: bay.members, joints: bay.joints, bases: bay.members.filter((id) => id.startsWith("c")).map((column) => ({ column, specification: "base" })) };
type Access = Readonly<Record<string, unknown>> | undefined;
const without = (...keys: readonly string[]): Access => Object.fromEntries(Object.entries(ACCESS).filter(([k]) => !keys.includes(k)));
/** The small building with one access for every design, and another for those named. */
const job = (output: string | undefined, own: Readonly<Record<string, Access>> = {}, more: object = {}, all: Access = ACCESS) => ({ ...BUILDING_JOB, ...more, ...(output ? { output } : {}), specifications: Object.fromEntries(Object.entries(BUILDING_JOB.specifications).map(([name, s]) => { const access = name in own ? own[name] : all; return [name, name === "base" || !access ? s : { ...s, fastening: { ...FASTENING, access } }]; })) });
const FRAME = bay.model;
const attempt = (input: unknown, model: ModelState = FRAME) => framePackage(model, input, TIME);
const made = (input: unknown, model?: ModelState): FramePackage => { const p = attempt(input, model); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
const HOLDS = { complete: true, holdsAll: () => true };
const read = (input: unknown, model: ModelState = FRAME) => FRAME_FABRICATION_READ.run(model, input, HOLDS) as { readonly refused?: string; readonly purpose?: string };
const write = (input: { readonly members: readonly string[] }, model: ModelState = FRAME) => FRAME_FABRICATION_EXPORT_TARGET.write({ model, scope: { kind: "elements", ids: [...input.members] }, options: { request1: [JSON.stringify(input)] }, timeStamp: TIME.timeStamp } as never) as { readonly summary: string; readonly warnings: readonly string[] };
const data = (p: FramePackage, end: string): string => String(p.files.find((f) => f.name.endsWith(end))?.data);
const sheets = (p: FramePackage) => p.files.filter((f) => f.name.endsWith(".pdf")).map((f) => ({ name: f.name, words: printedColumn(f.data as Uint8Array, "", "").text }));
interface Manifest { job: { purpose: string; output: string; complete: boolean; boltRoom: { result: string | null; joints: number; open: { joint: string; result: string; says: string[] }[] } }; joints: { id: string; boltAccess?: { result: string } }[] }
const manifest = (p: FramePackage) => JSON.parse(data(p, "_job-manifest.json")) as Manifest;
/** Every place that speaks of the room for bolts has to say the same of the same joints. */
function agree(p: FramePackage): void {
  const { boltRoom: room, purpose, joints, exceptions } = p.report, m = manifest(p), open = [...room.open.map((j) => j.joint)].sort(), listed = (kind: string) => exceptions.filter((x) => x.kind === kind).flatMap((x) => x.about.split(", "));
  expect(m.job.boltRoom).toEqual(room); expect(m.job.purpose).toBe(purpose);
  expect(joints.filter((j) => j.boltAccess && j.boltAccess.result !== "PASS").map((j) => j.id).sort()).toEqual(open);
  expect([...new Set([...listed("bolt_room_not_checked"), ...listed("no_bolt_room")])].sort()).toEqual(open);
  const rows = data(p, "register_access.csv").split("\r\n").slice(3).filter(Boolean).map((r) => r.split(","));
  expect([...new Set(rows.filter((r) => !/^"?PASS/.test(r[3] ?? "")).map((r) => (r[0] ?? "").replaceAll('"', "")))].sort()).toEqual(open);
  for (const end of ["register_checks.csv", "register_exceptions.csv"]) expect(data(p, end).split("\r\n")[0]).toContain(purpose === "validated" ? "Validated for room for bolts alone. Room for bolts: PASS at all" : "Preview, not validated. Room for bolts:");
  const unchecked = room.open.some((j) => j.result === "NOT CHECKED");
  for (const s of sheets(p)) expect([s.name, s.words.includes(LINE)]).toEqual([s.name, unchecked]);
  for (const s of p.files) expect(s.name).toMatch(/^NOT-FOR-FABRICATION_/);
}

describe("a job asked for as validated", () => {
  it("is validated when every joint has room, and still says NOT FOR FABRICATION", () => {
    const p = made(job("validated_job"));
    expect(p.report).toMatchObject({ purpose: "validated", complete: true, status: "NOT FOR FABRICATION", boltRoom: { result: "PASS", joints: 10, open: [] } });
    agree(p);
    expect(read(job("validated_job"))).toMatchObject({ purpose: "validated" });
    expect(write(job("validated_job")).summary).toMatch(/^NOT FOR FABRICATION, room for bolts validated: /);
    expect(p.report.joints.every((j) => j.release === "not_released")).toBe(true);
  });

  it("is refused for one joint that fails, by its name", () => {
    // A tool 4.3 in across needs 2.275 in around a bolt, and the next bolt leaves 2.25.
    const wide = { ...ACCESS, tool: { ...ACCESS.tool, steps: [{ diameter: 4.3 * IN, length: 3 * IN }] } }, input = job("validated_job", { girder: wide });
    expect(made(input).report).toMatchObject({ purpose: "preview", complete: false, boltRoom: { result: "FAIL" } });
    expect(read(input).refused).toMatch(/^The job is not complete\. .*f000:start \(blocked\): its bolts have no room as stated/);
    expect(() => write(input)).toThrow(/f000:start .*Nothing was written/);
  });

  it("is refused for one joint that is not checked, with what to state", () => {
    const input = job("validated_job", { girder: without("tool") }), p = made(input);
    expect(p.report).toMatchObject({ purpose: "preview", complete: true, boltRoom: { result: "NOT CHECKED" } });
    expect(p.report.boltRoom.open.map((j) => j.joint)).toEqual(expect.arrayContaining(["f000:start", "f000:end"]));
    expect(read(input).refused).toMatch(/^The job cannot be validated, .*f000:start: .*NOT CHECKED\. not stated: access\.tool\. State access\.tool/);
    expect(() => write(input)).toThrow(/cannot be validated.*Nothing was written/);
  });

  it("names every input that is missing, and passes none of them", () => {
    const input = job("validated_job", {}, {}, without("tool", "headSide", "nutHeight", "insertClearance", "steelInPlace")), { boltRoom: room } = made(input).report;
    expect(room.open).toHaveLength(10);
    for (const j of room.open) { expect(j.result).toBe("NOT CHECKED"); for (const key of ["tool", "headSide", "nutHeight", "insertClearance"]) expect(j.says.join(" ")).toContain(key); }
    expect(read(input).refused).toMatch(/And \d+ more\./);
  });

  it("counts a joint nobody looked at as not checked", () => {
    const seen = { joint: "a:start", result: "PASS", answers: [], bolts: [] } as unknown as JointClearance;
    expect(boltRoom([seen], ["a:start"])).toEqual({ result: "PASS", joints: 1, open: [] });
    expect(boltRoom([seen], ["a:start", "b:start"])).toMatchObject({ result: "NOT CHECKED", joints: 2, open: [{ joint: "b:start", result: "NOT CHECKED" }] });
    expect(boltRoom([], [])).toEqual({ result: null, joints: 0, open: [] });
  });
});

describe("a preview", () => {
  it("can still be made with room for bolts open, and says so on every sheet, list and register", () => {
    const input = job("complete_job", { girder: without("tool") }), p = made(input);
    expect(p.report.purpose).toBe("preview"); agree(p);
    expect(read(input)).toMatchObject({ purpose: "preview" });
    const out = write(input);
    expect(out.summary).toMatch(/^NOT FOR FABRICATION, preview: /); expect(out.warnings.join(" ")).toMatch(/Preview, not validated\. Room for bolts: NOT CHECKED at \d+ of 10 joints/);
    expect(data(p, "material-assemblies-bolts-welds.csv")).toContain("Room for bolts NOT CHECKED: f000:start");
  });
  it("is not called validated only because every joint passes", () => {
    for (const output of [undefined, "complete_job", "ready_pieces"]) { const p = made(job(output)); expect(p.report).toMatchObject({ purpose: "preview", boltRoom: { result: "PASS" } }); agree(p); }
  });
  it("leaves out what fails or is not ready, and is never validated", () => {
    const wide = { ...ACCESS, tool: { ...ACCESS.tool, steps: [{ diameter: 4.3 * IN, length: 3 * IN }] } }, p = made(job("ready_pieces", { girder: wide }));
    expect(p.report).toMatchObject({ purpose: "preview", complete: false, boltRoom: { result: "FAIL" } }); agree(p);
    for (const s of sheets(p)) expect(s.words).toContain("PREVIEW: BOLTS WITHOUT ROOM");
    const short = job("validated_job", {}, { joints: BUILDING_JOB.joints.filter((j) => j.beam !== "f000" || j.end !== "end") });
    expect(made(short).report).toMatchObject({ purpose: "preview", complete: false });
    expect(read(short).refused).toMatch(/^The job is not complete/);
  });
  it("cannot be passed off as validated in its manifest", () => {
    const p = made(job("complete_job", { girder: without("tool") })), forged = (change: (m: Manifest) => void) => { const m = manifest(p); change(m); return checkJobFiles(p.files.map((f) => (f.name === MANIFEST ? { ...f, data: JSON.stringify(m) } : f))).problems; };
    expect(forged(() => undefined)).toEqual([]);
    expect(forged((m) => { m.job.purpose = "validated"; m.job.output = "validated_job"; })).toEqual([expect.stringContaining("calls the job validated")]);
    expect(forged((m) => { m.job.boltRoom = { ...m.job.boltRoom, result: "PASS", open: [] }; })).toEqual([expect.stringContaining("sums up the room for bolts differently")]);
  });
});

describe("issues", () => {
  const issue = (revision: string, day = "2026-12-30") => ({ issue: { revision, date: day, note: "Issue" } });
  const record = (p: FramePackage): JobRecord => JSON.parse(data(p, RECORD_NAME)) as JobRecord;
  /** The model with that issue kept in it. */
  const keep = (model: ModelState, p: FramePackage): ModelState => { if (!p.report.keep) throw new Error("nothing to keep"); return run(model, p.report.keep as unknown as Command); };
  const kept = { keepAs: "Frame 1" };

  it("keep what they were given out as, and cannot be promoted under the same revision", () => {
    const first = made(job("complete_job", {}, { ...kept, ...issue("A") })), model = keep(FRAME, first);
    expect(record(first).purpose).toBe("preview");
    expect(attempt(job("validated_job", {}, { ...kept, ...issue("A") }), model)).toEqual({ problems: [expect.stringMatching(/revision A was given out as preview, so it cannot be given out as validated now\. Use a new revision/)] });
    const next = made(job("validated_job", {}, { ...kept, ...issue("B", "2026-12-31") }), model);
    expect(record(next).purpose).toBe("validated"); expect(next.report.purpose).toBe("validated");
  });

  it("from before this rule stay as they are, and are never read as validated", () => {
    const { purpose: _none, ...older } = record(made(job("complete_job", {}, { ...kept, ...issue("A") }))), first = made(job("complete_job", {}, { ...kept, ...issue("A") })).report.keep;
    if (!first) throw new Error("nothing to keep");
    const model = run(FRAME, { ...first, record: older } as never), stored = JSON.stringify(Object.values(model.elements).filter((e) => String(e.kind) === "struct.fabrication_issue"));
    expect(stored).not.toContain('"purpose"');
    expect(attempt(job("validated_job", {}, { ...kept, ...issue("A") }), model)).toEqual({ problems: [expect.stringContaining("before issues said whether room for their bolts was validated")] });
    const next = made(job("validated_job", {}, { ...kept, ...issue("B", "2026-12-31") }), model);
    expect(next.report.purpose).toBe("validated");
    expect(JSON.stringify(Object.values(keep(model, next).elements).filter((e) => String(e.kind) === "struct.fabrication_issue"))).toContain(stored.slice(1, -1));
  });

  it("do not pass their room on to a revision whose bolts moved", () => {
    const snug = { web: { ...ACCESS, tool: { ...ACCESS.tool, steps: [{ diameter: 3.9 * IN, length: 3 * IN }] } } };
    const first = made(job("validated_job", snug, { ...kept, ...issue("A") })), model = keep(FRAME, first), b = job("validated_job", snug, { ...kept, ...issue("B", "2026-12-31") });
    // This tool needs 1.95 + 0.125 in around a bolt. The next one's head leaves 2.25 in at a 3 in pitch and 2 in at 2.75.
    const moved = { ...b, specifications: { ...b.specifications, web: { ...b.specifications.web, boltPitch: 2.75 * IN, plateHeight: 8.5 * IN } } }, p = made(moved, model);
    expect(p.report).toMatchObject({ purpose: "preview", boltRoom: { result: "FAIL" } });
    expect(p.report.changes?.boltAccess).toEqual(expect.arrayContaining([expect.objectContaining({ joint: "b00:start", from: "PASS", to: "FAIL" })]));
    expect(read(moved, model).refused).toContain("b00:start");
    expect(record(first)).toMatchObject({ purpose: "validated" });
    expect(model.elements[asElementId("b00")]).toEqual(FRAME.elements[asElementId("b00")]);
  });
});

it("treats every kind of connection the same way", () => {
  const base = { ...KINDS_JOB, shapes: { catalogue: catalogue() }, output: "validated_job" }, model = kindsFrame(), p = made(base, model), kinds = new Map(p.report.joints.map((j) => [j.specification, j.boltAccess?.result]));
  expect(Object.fromEntries(kinds)).toEqual(Object.fromEntries(["end_plate", "moment", "clip_column", "clip_girder", "splice"].map((k) => [k, "NOT CHECKED"])));
  expect(p.report.purpose).toBe("preview"); agree(p);
  const why = read(base, model).refused ?? "";
  expect(why).toMatch(/cannot be validated/); expect(Object.keys(KIND_DESIGNS)).toEqual(expect.arrayContaining([...kinds.keys()]));
});
