// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `structural.exportShearPlateFabrication` and the steel frame functions from a script: one queued export with
 * the checked report, refusals that queue nothing, and finding it by what a
 * person asks for. The drawings and checks are tested in the Structural add-on.
 */
import { STRUCTURAL_PACK } from "@permitzip/bim-pack-structural";
import { PackSet, bindModelPacks } from "@permitzip/bim-pack";
import { asElementId, asRevision, DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, withUpgradePolicy } from "@permitzip/bim-kernel";
import type { Command } from "@permitzip/bim-kernel/commands";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { building, defineScript, runScript, searchReference, sliceModel, structural, units, type BasePlateSpecification, type EndPlateSpecification, type ScriptContext, type ShearPlateFabricationReport, type ShearPlateFabricationSpec, type SinglePlateSpecification, type SteelFrameFabricationReport, type SteelFrameJob } from "../src";

const packs = PackSet.create([STRUCTURAL_PACK]), { in: inch, ft } = units;
const connection = {
  source: "Synthetic", columnFace: "flange", plateSide: { x: 0, y: 1 },
  plate: { thickness: inch(7 / 16), width: inch(5), height: inch(9), grade: "A36", topBelowBeamTop: inch(3) },
  bolts: { diameter: inch(3 / 4), hole: inch(13 / 16), grade: "A325", length: inch(2), rows: 3, pitch: inch(3), verticalEdge: inch(1.5), lineFromColumn: inch(3), firstBelowBeamTop: inch(4.5) },
  weld: { type: "fillet_both_sides", size: inch(5 / 16) }, beamEndGap: inch(0.5), drawingUnits: "feet_inches", paper: "ANSI-B",
} as const;

/** A model with a column of its own, which a script that leaves columns out of its reads doesn't get. */
function withOtherColumn(): ModelState {
  const levelId = asElementId("L0");
  const commands: Command[] = [
    { type: "create_level", levelId, name: "Yard", elevationMm: 0 },
    { type: "create_element", elementId: asElementId("far"), levelId, kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 90000, y: 0 } }, size: { heightMm: 4000 }, values: { "struct.section": "W10X33" } },
  ];
  return commands.reduce<ModelState>((model, command) => {
    const r = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!r.ok) throw new Error(r.error.message);
    return r.model;
  }, { modelId: "kit-steel", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
}

async function request(change: Partial<ShearPlateFabricationSpec>, kinds = ["beam", "column", "element_type"]) {
  const model = withOtherColumn();
  bindModelPacks(model.modelId, packs);
  let report: ShearPlateFabricationReport | undefined;
  const script = defineScript({
    kind: "layout", reads: { levels: true, kinds }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const [startColumn, endColumn] = [0, 20].map((x) => building.column(ctx, { level, at: { x: ft(x), y: ft(0) }, section: "W10X33", grade: "A992", height: ft(14), rotationDeg: 90 }));
      const beam = building.beam(ctx, { level, from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, section: "W18X35", grade: "A992", baseOffset: ft(12), mark: "B1" });
      report = structural.exportShearPlateFabrication(ctx, { ...connection, beam, startColumn: startColumn ?? "", endColumn: endColumn ?? "", ...change });
    },
  });
  try {
    return { report, output: await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE]), values: {}, scriptHash: "steel", packs }), after: report };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

describe("shear plate fabrication files from a script", () => {
  it("queues one file and returns the checked report", async () => {
    const r = await request({ fileName: "for the shop.zip", label: "B1" });
    expect(r.error).toBeUndefined();
    expect(r.output).toMatchObject({ exports: [{ target: "struct.shear_plate_fabrication", fileName: "NOT-FOR-FABRICATION_for-the-shop.zip", label: "NOT FOR FABRICATION: B1", options: { plateHeight: 228.6, boltRows: 3, holeDiameter: 20.6375 } }] });
    expect(r.after).toMatchObject({ status: "NOT FOR FABRICATION", bolts: { count: 6 }, pieces: [{ provisionalMark: "b1", lengthMm: 5823.458 }, { provisionalMark: "p1", quantity: 2 }] });
    expect(r.after?.files).toHaveLength(6);
  });

  it.each<[string, Partial<ShearPlateFabricationSpec>, RegExp]>([
    ["a contradiction", { plate: { ...connection.plate, height: inch(10) } }, /plateHeight/],
    ["a missing part", { bolts: undefined as never }, /give plate, bolts, weld and plateSide/],
    ["a misspelled size", { plate: { ...connection.plate, thick: inch(1) } as never }, /thick/],
    ["a bare number", { beamEndGap: 0.5 as never }, /beamEndGap is a length/],
    ["another grade than the model's", { beamGrade: "A36" }, /A992 in the model and A36/],
  ])("refuses %s and queues nothing", async (_name, change, why) => {
    const r = await request(change);
    expect(r.output).toBeUndefined();
    expect(r.error).toMatch(why);
  });

  it("needs every beam and column", async () => expect((await request({}, ["beam"])).error).toMatch(/Add .*"column"/));

  it.each(["steel shop drawings NC1", "DSTV file for a beam", "shear tab fabrication drawing"])("is found by %s", (words) => {
    expect(searchReference(words).slice(0, 5).map((e) => e.name)).toContain("structural.exportShearPlateFabrication");
  });
});

const design: SinglePlateSpecification = {
  kind: "single_plate", support: "column_flange", cope: "none", design: { basis: "synthetic_example", document: "Example 1", revision: "A" },
  plateThickness: inch(7 / 16), plateWidth: inch(5), plateHeight: inch(9), plateGrade: "A36", plateTopBelowBeamTop: inch(3), boltDiameter: inch(3 / 4), holeDiameter: inch(13 / 16), boltGrade: "A325", boltLength: inch(2),
  boltRows: 3, boltPitch: inch(3), boltVerticalEdge: inch(1.5), boltLineFromSupport: inch(3), firstBoltBelowBeamTop: inch(4.5), weldType: "fillet_both_sides", weldSize: inch(5 / 16), beamEndGap: inch(0.5),
};
async function frame(change: Partial<SteelFrameJob> | ((beam: string, columns: readonly string[]) => Partial<SteelFrameJob>), output?: "complete_job" | "ready_pieces", and?: (ctx: ScriptContext, job: SteelFrameJob) => void) {
  const model = withOtherColumn();
  bindModelPacks(model.modelId, packs);
  let report: SteelFrameFabricationReport | undefined;
  const script = defineScript({
    kind: "layout", reads: { levels: true, kinds: ["beam", "column", "element_type"] }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const columns = [0, 20].map((x) => building.column(ctx, { level, at: { x: ft(x), y: ft(0) }, section: "W10X33", grade: "A992", height: ft(14), rotationDeg: 90 }));
      const beam = building.beam(ctx, { level, from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, section: "W18X35", grade: "A992", baseOffset: ft(12), mark: "B1" });
      const job: SteelFrameJob = {
        members: [...columns, beam], specifications: { A: design }, joints: [{ beam, end: "start", specification: "A" }, { beam, end: "end", specification: "A" }], columnBases: "not_in_this_job",
        fabricator: { source: "Synthetic", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ANSI-B" }, ...(typeof change === "function" ? change(beam, columns) : change),
      };
      report = output ? structural.exportSteelFrameFabrication(ctx, { ...job, output, label: "B1" }) : structural.checkSteelFrameFabrication(ctx, job);
      and?.(ctx, job);
    },
  });
  try {
    return { output: await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, "kinds:addon_owned"]), values: {}, scriptHash: "frame", packs }), report };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

describe("steel frame fabrication files from a script", () => {
  it("lists what each joint needs and queues nothing", async () => {
    const r = await frame({ joints: [], specifications: {}, fabricator: {} });
    expect(r.error).toBeUndefined();
    expect(r.report?.joints.map((j) => [j.end, j.position, j.geometry, j.release])).toEqual([["start", "column_flange", "missing_input", "not_released"], ["end", "column_flange", "missing_input", "not_released"]]);
    expect(r.output).not.toMatchObject({ exports: [expect.anything()] });
  });

  it("queues one export that carries the request in short, plain pieces", async () => {
    const r = await frame({}, "complete_job");
    expect(r.error).toBeUndefined();
    expect(r.report).toMatchObject({ complete: true, totals: { pieces: 5, bolts: 6 } });
    expect(r.output).toMatchObject({ exports: [{ target: "struct.steel_frame_fabrication", label: "NOT FOR FABRICATION: B1", fileName: "NOT-FOR-FABRICATION_steel-frame.zip" }] });
    const [sent] = r.output && "exports" in r.output ? r.output.exports ?? [] : [], pieces = [sent?.options?.request1].flat();
    expect(pieces.every((p) => typeof p === "string" && p.length <= 200 && /^[ -~]*$/.test(p))).toBe(true);
    expect(JSON.parse(pieces.join(""))).toMatchObject({ output: "complete_job", specifications: { A: { boltPitch: 76.2, design: { document: "Example 1" } } } });
  });

  it("passes on copes, base plates, an issue and the last issue's record", async () => {
    const base: BasePlateSpecification = {
      kind: "base_plate", design: { basis: "synthetic_example", document: "Example 1", revision: "A" }, modelFoot: "plate_underside", plateThickness: inch(0.75), plateLength: inch(15), plateWidth: inch(15), plateGrade: "A36", holeDiameter: inch(21 / 16),
      rodDiameter: inch(0.75), rodGrade: "F1554 Gr 36", rodSpacingAlongDepth: inch(11), rodSpacingAcross: inch(11), rodProjection: inch(3), rodEmbedment: inch(12), groutThickness: inch(1.5),
      washerSize: inch(2), washerThickness: inch(0.25), washerHole: inch(13 / 16), weldType: "fillet_all_around", weldSize: inch(0.25),
    };
    const based = (columns: readonly string[]): Partial<SteelFrameJob> => ({ specifications: { A: design, base }, columnBases: "in_this_job", bases: columns.map((column) => ({ column, specification: "base" })), issue: { revision: "A", date: "2026-12-30", note: "First issue" } });
    const r = await frame((_beam, columns) => based(columns), "complete_job");
    expect(r.error).toBeUndefined();
    expect(r.report).toMatchObject({ complete: true, totals: { anchorRods: 8 }, bases: [{ geometry: "ready" }, { geometry: "ready" }], changes: null });
    expect(r.report?.note).toContain("kept");
    const wrong = await frame((_beam, columns) => ({ ...based(columns), previous: { status: "something else" } }), "complete_job");
    expect(wrong.output).toBeUndefined();
    expect(wrong.error).toMatch(/previous/);
    const cope = await frame({ specifications: { A: { ...design, cope: "top" } } });
    expect(cope.report?.joints[0]).toMatchObject({ geometry: "missing_input", reasons: [expect.stringMatching(/copeLength.*copeDepth.*copeRadius/)] });
  });

  // Made-up hardware and tool, in inches here and in millimeters in the request.
  const access = (tool: number): SinglePlateSpecification => ({
    ...design, fastening: { holeType: "standard", nutsPerBolt: 1, washersPerBolt: 1, washerPlace: "under the nut", installation: "test", access: {
      headSide: "plate", headAcross: inch(1.5), headHeight: inch(0.5), nutAcross: inch(1.5), nutHeight: inch(0.75), washerAcross: inch(1.5), washerThickness: inch(0.125), insertClearance: inch(0.125), turned: "nut", steelInPlace: "whole_job",
      tool: { source: { basis: "synthetic_example", document: "TOOL-1", revision: "A" }, steps: [{ diameter: inch(tool), length: inch(4) }], radialClearance: inch(0.125), axialClearance: inch(0.5) },
    } },
  });

  it("gives the bolt's hardware and tool in millimeters, and says whether there is room", async () => {
    const r = await frame({ specifications: { A: access(2) } }, "complete_job"), none = await frame({}, "complete_job");
    expect(r.error).toBeUndefined();
    expect(r.report?.joints.map((j) => j.boltAccess?.result)).toEqual(["PASS", "PASS"]);
    const [sent] = r.output && "exports" in r.output ? r.output.exports ?? [] : [];
    expect(JSON.parse([sent?.options?.request1].flat().join(""))).toMatchObject({ specifications: { A: { fastening: { access: { headAcross: 38.1, tool: { steps: [{ diameter: 50.8, length: 101.6 }], axialClearance: 12.7 } } } } } });
    expect(none.report?.joints.map((j) => j.boltAccess?.result)).toEqual(["NOT CHECKED", "NOT CHECKED"]);
  });

  it("queues nothing where the tool has no room, or a size is a bare number", async () => {
    const wide = await frame({ specifications: { A: access(9) } }, "complete_job"), seen = await frame({ specifications: { A: access(9) } });
    expect(wide.output).toBeUndefined();
    expect(wide.error).toMatch(/not complete/);
    expect(seen.report?.joints.map((j) => [j.geometry, j.boltAccess?.result])).toEqual([["blocked", "FAIL"], ["blocked", "FAIL"]]);
    const bare = access(2), bad = { ...bare, fastening: { ...bare.fastening, access: { ...bare.fastening?.access, headHeight: 12 as never } } };
    expect((await frame({ specifications: { A: bad } })).error).toMatch(/fastening\.access\.headHeight is a length/);
  });

  it("passes on beams with plain ends, and refuses a catalogue it cannot read", async () => {
    const plain = await frame((beam) => ({ members: [beam], specifications: {}, joints: [], plainEnds: [beam] }), "complete_job"), clash = await frame((beam) => ({ specifications: {}, joints: [], plainEnds: [beam] }), "complete_job");
    // Its plain ends lie inside the columns, so a job that holds all three is refused.
    expect(clash.error).toMatch(/No piece runs into another/);
    expect(plain.error).toBeUndefined();
    expect(plain.report).toMatchObject({ complete: true, totals: { bolts: 0 }, joints: [] });
    expect((await frame({ shapes: { catalogue: { format: "another" } } })).error).toMatch(/shapes\.catalogue/);
  });

  it("takes an end plate and flange plates by their sizes, in place of the single plate", async () => {
    const bolts = { design: design.design, boltDiameter: inch(3 / 4), holeDiameter: inch(13 / 16), boltGrade: "A325", boltPitch: inch(3) }, end: EndPlateSpecification = {
      ...bolts, kind: "end_plate", support: "column_flange", plateThickness: inch(0.5), plateWidth: inch(7.5), plateHeight: inch(18.75), plateGrade: "A572 Gr 50", plateAboveBeam: inch(0.5), boltLength: inch(2), boltRows: 4, boltGauge: inch(5), firstRowBelowPlateTop: inch(4.875), weldType: "fillet_all_around", weldSize: inch(0.25),
    };
    const r = await frame({ specifications: { A: end } }, "complete_job");
    expect(r.error).toBeUndefined();
    // Two columns, the beam and a plate at each end of it, with 4 rows of 2 bolts.
    expect(r.report).toMatchObject({ complete: true, totals: { pieces: 5, bolts: 16 } });
    expect((await frame({ specifications: { A: { ...end, plateWidth: 7.5 as unknown as EndPlateSpecification["plateWidth"] } } })).error).toMatch(/plateWidth/);
  });

  it("keeps a job in the model by name, lists it and takes it away", async () => {
    let jobs: readonly string[] = ["not read"];
    const saved = await frame({}, undefined, (ctx, job) => { structural.saveSteelFrameJob(ctx, "North frame", job); jobs = structural.steelFrameJobs(ctx).map((j) => j.name); });
    expect(saved.error).toBeUndefined();
    // A script reads its own edits.
    expect(jobs).toEqual(["North frame"]);
    const edits = saved.output && "batches" in saved.output ? saved.output.batches.flatMap((b) => b.commands) : [];
    expect(edits).toContainEqual(expect.objectContaining({ type: "struct.save_fabrication_job", job: "North frame", request: expect.objectContaining({ specifications: { A: expect.objectContaining({ boltPitch: 76.2 }) } }) }));
    expect((await frame({}, undefined, (ctx) => structural.removeSteelFrameJob(ctx, "South frame"))).error).toMatch(/South frame/);
    expect((await frame({}, undefined, (ctx, job) => structural.saveSteelFrameJob(ctx, "North frame", { ...job, issue: { revision: "A", date: "2026-12-31", note: "x" } } as SteelFrameJob))).error).toMatch(/issue/);
  });

  it("follows a beam to all that is made for it, and any piece back, by one ID", async () => {
    let seen: unknown;
    const r = await frame({}, undefined, (ctx, job) => {
      const beam = job.joints?.[0]?.beam ?? "", plate = `${beam}:start.plate`, map = structural.steelFrameIdentity(ctx, job), from = structural.traceSteelFrame(ctx, job, beam), back = structural.traceSteelFrame(ctx, job, map.things.find((t) => t.id === plate)?.ifc?.globalId ?? "");
      seen = { bolts: map.things.filter((t) => t.kind === "field bolt").length, connections: from.connections.map((c) => [c.parts.length, c.fasteners.length, c.welds.length]), same: back.thing.id === plate, sources: back.sources.map((s) => s.kind).sort(), on: back.assembly?.kind };
    });
    expect(r.error).toBeUndefined();
    expect(r.report?.modelFile?.entities.every((c) => c.expected === c.inFile && c.correct === c.expected)).toBe(true);
    expect(seen).toEqual({ bolts: 6, connections: [[1, 3, 1], [1, 3, 1]], same: true, sources: ["beam", "column"], on: "assembly" });
    expect((await frame({}, undefined, (ctx, job) => structural.traceSteelFrame(ctx, job, "nothing"))).error).toMatch(/nothing/);
  });

  it("puts PARTIAL in the saved file name when something is left out", async () => {
    const r = await frame({ specifications: { A: design }, joints: [] }, "ready_pieces"), one = await frame((beam) => ({ joints: [{ beam, end: "end", specification: "A" }] }), "ready_pieces");
    expect(r.output).toBeUndefined();
    expect(one.error).toBeUndefined();
    expect(one.output).toMatchObject({ exports: [{ label: "NOT FOR FABRICATION PARTIAL: B1", fileName: "NOT-FOR-FABRICATION_PARTIAL_steel-frame.zip" }] });
  });

  it.each<[string, Partial<SteelFrameJob>, RegExp]>([
    ["a joint with no design", { joints: [] }, /not complete.*start \(missing_input\)/],
    ["a bare number", { specifications: { A: { ...design, weldSize: 8 as never } } }, /specifications.A.weldSize is a length/],
    ["a misspelled option", { column_bases: "no" } as never, /column_bases/],
  ])("refuses a complete job with %s and queues nothing", async (_name, change, why) => {
    const r = await frame(change, "complete_job");
    expect(r.output).toBeUndefined();
    expect(r.error).toMatch(why);
  });

  it.each(["shop drawings for a steel frame", "which steel joints are missing a connection design"])("is found by %s", (words) => {
    expect(searchReference(words).slice(0, 5).map((e) => e.name).join()).toMatch(/SteelFrameFabrication/);
  });
});
