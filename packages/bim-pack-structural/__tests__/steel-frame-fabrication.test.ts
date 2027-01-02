/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { FRAME_FABRICATION_EXPORT_TARGET, FRAME_FABRICATION_READ } from "../src/fabrication";
import { readNc1, readSheet } from "../src/fabrication/checks";
import type { FrameCoreResult } from "../src/fabrication/core.js";
import { checkJobFiles, MANIFEST_NAME } from "../src/fabrication/frame-manifest";
import { framePackage, type FrameOptions, type FramePackage } from "../src/fabrication/frame-package";
import { unreadable } from "../src/fabrication/frame-page";
import { gridFrame, JOB, METRIC_JOB, SPECIFICATIONS, steelFrame } from "./steel-frame-kit";

const IN = 25.4, DAY = "2026-12-30T00:00:00Z", model = steelFrame();
const made = (input: unknown = JOB, m: ModelState = model, options: FrameOptions = {}): FramePackage => {
  const r = framePackage(m, input, { timeStamp: DAY, ...options });
  if ("problems" in r) throw new Error(r.problems.join("\n"));
  return r;
};
const refused = (input: unknown, m: ModelState = model, tamper?: (c: FrameCoreResult) => FrameCoreResult): string => {
  const r = framePackage(m, input, { timeStamp: DAY, ...(tamper ? { tamper } : {}) });
  return "problems" in r ? r.problems.join("\n") : "NOT REFUSED";
};
const joint = (p: FramePackage, id: string) => p.report.joints.find((j) => j.id === id);
const assign = (beam: string, end: string, specification: string) => JOB.joints.map((j) => (j.beam === beam && j.end === end ? { ...j, specification } : j));
const without = (beam: string, end: string) => JOB.joints.filter((j) => !(j.beam === beam && j.end === end));
const manifest = (p: FramePackage) => JSON.parse(String(p.files.find((f) => f.name === MANIFEST_NAME)?.data));
const whole = made();

// Every expected number is worked by hand from the published sizes: W10X33 is 9.73 x 7.96 in, W18X35 is 17.7 x 6 in.
describe("a small steel frame", () => {
  it("cuts, counts and weighs every piece as the arithmetic says", () => {
    expect(whole.report.complete).toBe(true);
    expect(whole.report.pieces.map((p) => [p.provisionalMark, p.quantity, Number((p.lengthMm / IN).toFixed(2))])).toEqual([
      ["c1", 6, 156], ["b1", 2, 185], ["b2", 4, 183.04], ["b3", 3, 229.27], ["p1", 6, 12], ["p2", 4, 9], ["p3", 8, 9],
    ]);
    expect(whole.report.totals).toMatchObject({ pieces: 33, bolts: 60, holes: 120, weldLengthMm: 360 * IN });
    expect(whole.report.totals.weightKg * 2.2046226).toBeCloseTo(7129, -1);
    expect(whole.report.assemblies.map((a) => [a.provisionalMark, a.pieces.length, a.quantity])).toEqual([
      ["C1", 4, 2], ["C2", 3, 2], ["C3", 3, 2], ["B1", 1, 2], ["B2", 1, 4], ["B3", 3, 1], ["B4", 2, 2],
    ]);
  });

  it("drills each beam where its design says", () => {
    const nc1 = (mark: string) => readNc1(String(whole.files.find((f) => f.name.endsWith(`_${mark}.nc1`))?.data));
    // Bolt line less the cut back: girder 3 - 0.5; column web 0.145 + 7 - 3.98 - 0.5; girder web 0.15 + 6 - 3 - 0.5.
    for (const [mark, first, rows, length] of [["b3", 2.5, 4, 229.27], ["b2", 2.665, 3, 183.04], ["b1", 2.65, 3, 185]] as const) {
      const at = [...new Set(nc1(mark).holes.map((h) => h.x))].sort((a, b) => a - b);
      expect(at).toHaveLength(2);
      expect(Math.abs((at[0] ?? 0) - first * IN)).toBeLessThan(0.01);
      expect(Math.abs((at[1] ?? 0) - (length - first) * IN)).toBeLessThan(0.01);
      expect(nc1(mark).holes).toHaveLength(2 * rows);
    }
    expect(nc1("c1")).toMatchObject({ quantity: 6, holes: [], order: "NOT FOR FABRICATION" });
  });

  it("writes 14 drawings, 7 NC1 files, 3 cutting files, the 3D model with its identity map, the lists, 6 registers and the manifest, all labeled", () => {
    const names = whole.files.map((f) => f.name);
    expect([".pdf", ".nc1", ".dxf", ".ifc", ".csv", ".json"].map((e) => names.filter((n) => n.endsWith(e)).length)).toEqual([14, 7, 3, 1, 7, 2]);
    for (const f of whole.files) {
      expect(f.name).toMatch(/^NOT-FOR-FABRICATION_/);
      expect(typeof f.data === "string" ? f.data : readSheet(f.data).map((t) => t.text).join("\n")).toMatch(/\.(nc1|ifc|ids)$/.test(f.name) ? /NOT FOR FABRICATION/ : /NOT FOR FABRICATION[^]*provisional/i);
      if (typeof f.data !== "string") expect(readSheet(f.data).map((t) => t.text)).toContain("COLUMN BASE DETAILS ARE MISSING");
    }
  });

  it.each<[string, Parameters<typeof steelFrame>[0], string]>([
    ["turned 30 degrees", { turnDeg: 30 }, "left_from_support"], ["with every beam drawn the other way", { reversed: true }, "left_from_support"], ["turned and reversed, plates on the right", { turnDeg: 30, reversed: true }, "right_from_support"],
  ])("finds the same 18 joints and makes the same pieces %s", (_name, frame, plateSide) => {
    const p = made({ ...JOB, fabricator: { ...JOB.fabricator, plateSide } }, steelFrame(frame));
    const positions = (q: FramePackage) => q.report.joints.map((j) => `${j.support} ${j.position}`).sort();
    expect(positions(p)).toEqual(positions(whole));
    expect(positions(whole).filter((s) => s.endsWith("column_flange"))).toHaveLength(6);
    expect(positions(whole).filter((s) => s.endsWith("column_web"))).toHaveLength(8);
    expect(positions(whole).filter((s) => s.endsWith("girder_web"))).toHaveLength(4);
    expect(p.report.pieces.map((q) => [q.profile, q.quantity, Math.round(q.lengthMm * 100)])).toEqual(whole.report.pieces.map((q) => [q.profile, q.quantity, Math.round(q.lengthMm * 100)]));
    expect(p.report.assemblies.map((a) => a.quantity).sort()).toEqual(whole.report.assemblies.map((a) => a.quantity).sort());
  });

  it("keeps two jobs in different units apart", () => {
    const metric = made(METRIC_JOB), again = made();
    expect(readSheet(metric.files.find((f) => f.name.includes("beam_b3.pdf"))?.data as Uint8Array).some((t) => t.text.includes("\""))).toBe(false);
    expect(again.files).toEqual(whole.files);
  });
});

describe("other frames", () => {
  it.each<[string, Parameters<typeof gridFrame>[0], number, number]>([
    ["one bay with no filler", { across: 1, up: 1, bayFt: [24, 30], fillers: [] }, 8, 1],
    ["four fillers in a 32 ft bay", { across: 4, up: 1, bayFt: [20, 32], fillers: [0.2, 0.4, 0.6, 0.8] }, 39, 1],
    ["six bays with two fillers each", { across: 3, up: 2, bayFt: [25, 30], fillers: [1 / 3, 2 / 3] }, 41, 1],
    ["fillers near a column and in the middle", { across: 2, up: 1, bayFt: [16, 20], fillers: [0.12, 0.5] }, 17, 1],
    ["four bays turned 30 degrees", { across: 2, up: 2, bayFt: [20, 24], fillers: [1 / 3, 2 / 3], turnDeg: 30 }, 29, 1],
    ["five bays in a row", { across: 5, up: 1, bayFt: [16, 20], fillers: [0.35, 0.65] }, 38, 1],
    ["eight bays, on two plans", { across: 8, up: 1, bayFt: [16, 20], fillers: [0.35, 0.65] }, 59, 2],
    ["twelve bays, on three plans", { across: 12, up: 1, bayFt: [16, 20], fillers: [0.35, 0.65] }, 87, 3],
  ])("draws %s with nothing printed over", (_name, grid, members, plans) => {
    const { model: m, members: ids, joints } = gridFrame(grid), p = made({ ...JOB, members: ids, joints }, m), drawn = p.files.filter((f) => f.name.includes("plan-"));
    expect(ids).toHaveLength(members);
    expect(p.report.complete).toBe(true);
    expect(drawn).toHaveLength(plans);
    const words = drawn.flatMap((f) => (typeof f.data === "string" ? [] : readSheet(f.data).map((t) => t.text)));
    if (plans > 1) expect(words).toEqual(expect.arrayContaining(["E-1", "E-2", `PLAN AT BEAM TOPS, 2 OF ${plans}`]));
    // Each member once, whichever plan it is on.
    expect(words.filter((w) => /^[BC]\d+ W\d+x\d+( \[\+12'-0"\])?$/.test(w))).toHaveLength(members);
  });
});

describe("what a frame still needs", () => {
  it("lists every joint of a bare list of members, and refuses nothing", () => {
    const { report, files } = made({ members: JOB.members });
    expect(files).toEqual([]);
    expect(report.joints).toHaveLength(18);
    expect(joint({ report, files }, "f0:start")).toMatchObject({ support: "g0", position: "girder_web", geometry: "missing_input", engineering: "no complete design is stated", release: "not_released" });
    expect(joint({ report, files }, "f0:start")?.reasons.join()).toContain("single_plate specification for a girder_web");
    expect(report.missing).toEqual(["fabricator.source", "fabricator.plateSide", "fabricator.drawingUnits", "fabricator.paper", expect.stringContaining("columnBases")]);
  });

  it("withholds the beam and the support of a joint with no design, and nothing else", () => {
    const p = made({ ...JOB, joints: without("b00", "start") });
    expect(joint(p, "b00:start")).toMatchObject({ geometry: "missing_input", support: "c00" });
    expect(p.report.members.filter((m) => m.state === "withheld").map((m) => m.id)).toEqual(["c00", "b00"]);
    expect(p.report.complete).toBe(false);
    expect(p.report.totals.pieces).toBe(33 - 2 - 1);
    for (const f of p.files.filter((q) => q.name !== MANIFEST_NAME)) expect(f.name).toContain("_PARTIAL_");
    expect(String(p.files.find((f) => f.name.includes("_lists_"))?.data)).toMatch(/PARTIAL: 2 of 15 members withheld, 1 of 18 joints not ready[^]*Withheld: c00[^]*Not ready: b00:start/);
    const plan = readSheet(p.files.find((f) => f.name.includes("plan-"))?.data as Uint8Array).map((t) => t.text);
    expect(plan).toEqual(expect.arrayContaining(["C00 WITHHELD W10x33", "B00 WITHHELD W12x26 [+12'-0\"]"]));
    expect(manifest(p).pieces.filter((q: { state: string }) => q.state === "withheld").map((q: { id: string }) => q.id)).toEqual(["c00", "b00"]);
  });

  it("asks about a girder the model does not name", () => {
    const p = made(JOB, steelFrame({ unnamed: true }));
    expect(joint(p, "f1:start")).toMatchObject({ geometry: "missing_input", support: null });
    expect(joint(p, "f1:start")?.reasons.join()).toMatch(/looks as if f1 meets g1 .*Set struct.start_support/);
    expect(p.report.members.filter((m) => m.state === "withheld").map((m) => m.id)).toEqual(["g1", "f1"]);
  });

  it("asks for a beam that was left out of the job", () => {
    const p = made({ ...JOB, members: JOB.members.filter((id) => id !== "f0"), joints: JOB.joints.filter((j) => j.beam !== "f0") });
    expect(joint(p, "f0:start")?.reasons.join()).toContain("f0 meets g0 but is not in members");
    expect(p.report.members.filter((m) => m.state === "withheld").map((m) => m.id)).toEqual(["g0", "g1"]);
  });

  it.each<[string, object, string, RegExp]>([
    ["a cope", { ...SPECIFICATIONS.girder, cope: "coped" }, "unsupported", /without saying where/],
    ["another kind of connection", { kind: "double_angle" }, "unsupported", /double_angle/],
    ["a size left out", { ...SPECIFICATIONS.girder, weldSize: undefined }, "missing_input", /does not state weldSize/],
    ["holes that would run off the beam", { ...SPECIFICATIONS.girder, boltLineFromSupport: 3.5 * IN, plateWidth: 5.5 * IN }, "unsupported", /beam's end/],
    ["a plate into the girder's flange", { ...SPECIFICATIONS.girder, plateTopBelowBeamTop: 0.25 * IN, firstBoltBelowBeamTop: 1.75 * IN }, "unsupported", /flange/],
  ])("reports %s at its joints", (_name, girder, geometry, why) => {
    const p = made({ ...JOB, specifications: { ...SPECIFICATIONS, girder } });
    expect(joint(p, "f0:start")).toMatchObject({ geometry });
    expect(joint(p, "f0:start")?.reasons.join()).toMatch(why);
    expect(p.report.members.filter((m) => m.state === "withheld").map((m) => m.id)).toEqual(["g0", "g1", "g2", "f0", "f1"]);
  });

  it.each<[string, (place: { readonly start: object; readonly end: { readonly x: number; readonly y: number } }) => object, RegExp]>([
    ["a sloping beam", (p) => ({ ...p, startOffsetMm: 0, endOffsetMm: 100 }), /f1 slopes\. Only a level beam is covered/],
    ["a skewed beam", (p) => ({ ...p, end: { ...p.end, y: p.end.y + 600 } }), /f1 does not meet g\d squarely\. Only a square connection is covered/],
    ["a beam laid on its side", (p) => ({ ...p, rollDeg: 90 }), /f1 is rolled 90 degrees\. Only an upright beam is covered/],
  ])("leaves out %s and what holds it, by name, and draws the rest", (_name, edit, why) => {
    const plain = steelFrame(), f1 = plain.elements["f1"], place = f1?.kind === "beam" ? f1.placement : undefined;
    if (f1?.kind !== "beam" || place?.kind !== "line") throw new Error("no f1");
    const moved = edit(place) as typeof place, p = made(JOB, { ...plain, elements: { ...plain.elements, f1: { ...f1, placement: moved, start: moved.start, end: moved.end } } });
    expect(p.report.complete).toBe(false);
    expect(JSON.stringify([p.report.members, p.report.joints])).toMatch(why);
    expect(p.report.members.filter((m) => m.state === "withheld").map((m) => m.id)).toEqual(["g1", "g2", "f1"]);
    for (const f of p.files.filter((q) => q.name !== MANIFEST_NAME)) expect(f.name).toContain("_PARTIAL_");
  });

  it("reports a member with no grade and takes the one the request gives", () => {
    const bare = steelFrame({ ungraded: "g1" }), p = made(JOB, bare);
    expect(p.report.members.find((m) => m.id === "g1")).toMatchObject({ state: "withheld", reasons: [expect.stringContaining("no grade")] });
    expect(made({ ...JOB, beamGrade: "A992" }, bare).report.complete).toBe(true);
  });

  it("reports a column standing on another", () => {
    const more = [{ type: "create_level", levelId: asElementId("L2"), name: "Level 2", elevationMm: 13 * 304.8 }, { type: "create_element", elementId: asElementId("up"), levelId: asElementId("L2"), kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { heightMm: 3000 }, values: { "struct.section": "W10X33", "struct.grade": "A992" } }] as const;
    expect(made(JOB, steelFrame({ more })).report.members.find((m) => m.id === "c00")?.reasons.join()).toContain("up stands on c00");
  });
});

describe("what a frame refuses", () => {
  it.each<[string, object, RegExp]>([
    ["a member it does not know", { members: [...JOB.members, "nope"] }, /nope is not a beam or column/],
    ["a member twice", { members: [...JOB.members, "g0"] }, /same member twice/],
    ["a design it does not hold", { joints: assign("g0", "start", "other") }, /other, which is not in specifications/],
    ["a design for another position", { joints: assign("g0", "start", "web") }, /g0:start is given web, a design for a column_web/],
    ["two designs for one joint", { joints: [...JOB.joints, { beam: "g0", end: "start", specification: "flange" }] }, /two specifications/],
    ["a misspelled size", { specifications: { ...SPECIFICATIONS, web: { ...SPECIFICATIONS.web, plateWide: 1 } } }, /specifications.web.*plateWide/],
    ["a plate and bolts that disagree", { specifications: { ...SPECIFICATIONS, web: { ...SPECIFICATIONS.web, plateHeight: 10 * IN } } }, /specifications.web: .*plateHeight/],
    ["a size the sheet cannot print", { specifications: { ...SPECIFICATIONS, web: { ...SPECIFICATIONS.web, boltLineFromSupport: 7 * IN + 0.6 } } }, /cannot print it exactly/],
    ["another grade than the model's", { beamGrade: "A36" }, /A992 in the model and A36/],
    ["more than 250 members", { members: Array.from({ length: 251 }, (_, i) => `m${i}`) }, /250 members at most/],
  ])("refuses %s", (_name, change, why) => {
    const r = framePackage(model, { ...JOB, ...change });
    expect("problems" in r ? r.problems.join("\n") : r.report.members.flatMap((m) => m.reasons).join("\n")).toMatch(why);
  });
});

describe("marks", () => {
  const plate = (p: FramePackage, id: string) => manifest(p).pieces.find((q: { id: string }) => q.id === id)?.provisionalMark;
  const assembly = (p: FramePackage, id: string) => manifest(p).assemblies.find((a: { each: { main: string }[] }) => a.each.some((x) => x.main === id))?.provisionalMark;

  it("gives a column with a smaller weld a mark of its own", () => {
    const p = made({ ...JOB, specifications: { ...SPECIFICATIONS, thin: { ...SPECIFICATIONS.flange, weldSize: 0.25 * IN } }, joints: assign("g0", "start", "thin") });
    expect(plate(p, "g0:start.plate")).toBe(plate(p, "g0:end.plate"));
    expect(p.report.assemblies).toHaveLength(8);
    expect(manifest(p).assemblies.find((a: { provisionalMark: string }) => a.provisionalMark === assembly(p, "c00"))?.quantity).toBe(1);
  });

  it("gives a plate, girder and column new marks when one bolt line moves a sixteenth", () => {
    const p = made({ ...JOB, specifications: { ...SPECIFICATIONS, moved: { ...SPECIFICATIONS.flange, boltLineFromSupport: (3 + 1 / 16) * IN } }, joints: assign("g0", "start", "moved") });
    expect(p.report.pieces).toHaveLength(9);
    expect(plate(p, "g0:start.plate")).not.toBe(plate(p, "g0:end.plate"));
    expect(plate(p, "g0")).not.toBe(plate(p, "g2"));
    expect(assembly(p, "c00")).not.toBe(assembly(p, "c21"));
  });
});

describe("planted errors", () => {
  const change = (id: string, edit: (p: FrameCoreResult["parts"][number]) => object) => (c: FrameCoreResult): FrameCoreResult => ({ ...c, parts: c.parts.map((p) => (p.id === id ? { ...p, ...edit(p) } : p)) });
  const shifted = (mm: number) => change("g0:start.plate", (p) => ({ holes: p.holes.map((h, i) => (i ? h : { ...h, world: [h.world[0], h.world[1] + mm, h.world[2]] as const })) }));
  it.each<[string, (c: FrameCoreResult) => FrameCoreResult, RegExp]>([
    ["a plate hole moved half a millimeter", shifted(0.5), /g0:start has a hole missing or out of place/],
    ["a beam a millimeter long", change("g1", (p) => ({ lengthMm: p.lengthMm + 1 })), /g1 is .* long, .* from what the model gives/],
    ["two joints sharing a hole", (c) => ({ ...c, bolts: c.bolts.map((b, i) => (i === 1 ? { ...b, head: c.bolts[0]?.head ?? b.head } : b)) }), /share a hole/],
    ["a bolt left out", (c) => ({ ...c, bolts: c.bolts.slice(1) }), /bolts at .* are not the number/],
    ["a weld on one side", (c) => ({ ...c, welds: c.welds.map((w, i) => (i ? w : { ...w, both: false })) }), /not one fillet on both sides/],
    ["two different beams under one mark", (c) => ({ ...c, marks: c.marks.map((m) => (m.mark === "b1" ? { ...m, count: 3, ids: [...m.ids, "b00"] } : m.mark === "b2" ? { ...m, count: 3, ids: m.ids.filter((id) => id !== "b00") } : m)) }), /share b1 and are not the same piece/],
    ["one beam under two marks", (c) => ({ ...c, marks: c.marks.flatMap((m) => (m.mark === "b2" ? m.ids.map((id, i) => ({ ...m, mark: `b2${i}`, count: 1, ids: [id] })) : [m])) }), /are the same piece/],
    ["pieces that run into each other", (c) => ({ ...c, clashes: [{ a: "b00", b: "g0", depthMm: 4 }] }), /b00 runs .* into g0/],
    ["a wrong quantity in the lists", (c) => ({ ...c, lists: c.lists.replace(/(p1,.*?),6,/, "$1,7,") }), /do not list each piece mark once with its quantity/],
    ["two drawings swapped", (c) => { const own = c.sheets.filter((s) => s.kind === "assembly"); return { ...c, sheets: c.sheets.map((s) => (s.kind === "assembly" ? { ...s, pdf: own[(own.indexOf(s) + 1) % own.length]?.pdf ?? s.pdf } : s)) }; }, /Assembly sheet .* does not print/],
  ])("stops the whole job for %s", (_name, tamper, why) => {
    expect(refused(JOB, model, tamper)).toMatch(why);
    expect(refused({ ...JOB, joints: without("f1", "end") }, model, tamper)).toMatch(why);
  });

  const files = whole.files;
  it("finds nothing wrong with the files as made", () => expect(checkJobFiles(files).problems).toEqual([]));
  it("finds two files swapped after the manifest was written", () => {
    const [a, b] = files.filter((f) => f.name.endsWith(".nc1"));
    expect(checkJobFiles(files.map((f) => (f === a ? { ...f, data: b?.data ?? "" } : f === b ? { ...f, data: a?.data ?? "" } : f))).problems.join()).toMatch(/is not the file the manifest was made with/);
  });
  it.each<[string, (m: ReturnType<typeof manifest>) => void, RegExp]>([
    ["a wrong quantity", (m) => { m.assemblies[0].quantity = 3; }, /wrong quantity/],
    ["a reference to nothing", (m) => { m.bolts[0].joint = "x9:start"; }, /not a joint/],
    ["two bolts in one hole", (m) => { m.bolts[1].holes = m.bolts[0].holes; }, /do not pair up/],
    ["a missing file", (m) => { m.files.pop(); }, /does not name every file/],
    ["a claim to be complete", (m) => { m.joints[0].geometry = "missing_input"; }, /complete when it is not/],
  ])("finds %s in the manifest", (_name, edit, why) => {
    const m = manifest(whole); edit(m);
    expect(checkJobFiles(files.map((f) => (f.name === MANIFEST_NAME ? { ...f, data: JSON.stringify(m) } : f))).problems.join()).toMatch(why);
  });

  it("finds words printed over other words, and struck through", () => {
    const sheet = (rows: string) => new TextEncoder().encode(rows), words = (x: number, s: string) => `BT /F1 1 Tf 2.2 0 0 2.2 ${x} 50 Tm (${s}) Tj ET`;
    expect(unreadable(sheet([words(20, "Top view"), words(60, "Notes"), "10 49 m", "90 49 l", "S"].join("\n")))).toEqual([]);
    expect(unreadable(sheet([words(20, "Top view"), words(22, "Notes")].join("\n")))).toEqual(['prints "Notes" over "Top view"']);
    expect(unreadable(sheet([words(20, "Top view"), "10 50.7 m", "90 50.7 l", "S"].join("\n")))).toEqual(['has a line through "Top view"']);
  });
});

describe("the export", () => {
  const pieces = (input: object) => ({ request1: JSON.stringify(input).match(/.{1,200}/g) ?? [] }), ids = JOB.members.map(asElementId);
  const write = (options: Record<string, unknown>, members = ids, m = model) => FRAME_FABRICATION_EXPORT_TARGET.write({ model: m, project: { id: "p", name: "P" }, scope: { kind: "elements", ids: members }, options: options as never, timeStamp: DAY } as never);
  const partial = { ...JOB, joints: without("b00", "start") };

  it("writes one ZIP for a complete job", () => {
    expect(write(pieces({ ...JOB, output: "complete_job" }))).toMatchObject({ fileName: "NOT-FOR-FABRICATION_steel-frame.zip", summary: "NOT FOR FABRICATION, preview: 33 pieces, 60 bolts, 14 drawings and 7 NC1 files", counts: { drawings: 14, nc1: 7, withheld: 0 } });
  });
  it("writes a partial job only when asked to, and says so", () => {
    expect(() => write(pieces({ ...partial, output: "complete_job" }))).toThrow(/not complete\. b00:start \(missing_input\).*Nothing was written/);
    expect(write(pieces({ ...partial, output: "ready_pieces" }))).toMatchObject({ fileName: "NOT-FOR-FABRICATION_PARTIAL_steel-frame.zip", summary: expect.stringContaining("PARTIAL"), warnings: expect.arrayContaining(["PARTIAL. Withheld: c00, b00"]), counts: { withheld: 2 } });
    expect(() => write(pieces({ members: JOB.members, output: "ready_pieces" }))).toThrow(/No piece is ready/);
  });
  it("refuses other members, a damaged request and one that does not say what to write", () => {
    expect(() => write(pieces({ ...JOB, output: "complete_job" }), ids.slice(1))).toThrow(/job's own members/);
    expect(() => write({ request1: ["{\"members\":"] })).toThrow(/damaged/);
    expect(() => write({})).toThrow(/exportSteelFrameFabrication/);
    expect(() => write(pieces(JOB))).toThrow(/Say output/);
  });
  it("needs every beam, column, level and type before it reports", () => {
    expect(FRAME_FABRICATION_READ.run(model, JOB, { holdsAll: (k: string) => k !== "beam" } as never)).toMatchObject({ refused: expect.stringContaining("\"beam\"") });
    expect(FRAME_FABRICATION_READ.run(model, JOB, { holdsAll: () => true } as never)).toMatchObject({ status: "NOT FOR FABRICATION", complete: true });
  });
});
