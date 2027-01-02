// SPDX-License-Identifier: Apache-2.0
/**
 * Experimental shop and erection files for a one-story steel frame. NOT FOR FABRICATION.
 *
 * The members and grid lines come from the model. The connection designs, which one goes where, and the shop's preferences are stated
 * here. The first check lists every joint and what it needs. The sizes and the hardware are made up to show the files. Nobody
 * designed them, and no strength is checked.
 *
 * It works in two runs. The first models the steel and writes a check print with provisional marks. Once that steel is saved,
 * the second finds it and gives out issue A, which the model then keeps. After a change, run it with another revision.
 *
 * Run it: `npm run example -- steel-frame-fabrication`.
 */
import { building, defineScript, structural, units, type SteelFrameJob } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "grid", "element_type", "site", "struct.fabrication_issue"] },
  parameters: {
    revision: { type: "text", label: "Revision to give out", default: "A", maxLength: 3 },
    date: { type: "text", label: "Date of this issue", default: "2026-12-30", maxLength: 10 },
    note: { type: "text", label: "What it is for", default: "First issue", maxLength: 60 },
  },
  run(ctx, asked) {
    const { ft, in: inch } = units;
    ctx.note({ publicNote: "Synthetic frame and connections. Not designed and not for fabrication." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const at = (x: number, y: number) => ({ x: ft(1900 + 16 * x), y: ft(800 + 20 * y) });

    // 1. The grid the drawings are set out from. A second run finds the steel by its marks.
    const markOf = (values: unknown) => String((values as { readonly mark?: unknown } | undefined)?.mark ?? "");
    const saved = new Map([...ctx.model.ofKind("beam"), ...ctx.model.ofKind("column")].map((e) => [markOf(e.values), String(e.id)])), again = saved.has("FX-C00");
    if (!again) [0, 1, 2].forEach((x) => building.grid(ctx, { level, label: `F${x + 1}`, from: at(x, -0.3), to: at(x, 1.3) }));
    if (!again) ["FA", "FB"].forEach((label, y) => building.grid(ctx, { level, label, from: at(-0.3, y), to: at(2.3, y) }));

    // 2. The steel: two bays of 16 ft by 20 ft. A filler names the girders that carry it.
    const columns = [0, 1, 2].flatMap((x) => [0, 1].map((y) => saved.get(`FX-C${x}${y}`) ?? building.column(ctx, { level, at: at(x, y), section: "W10X33", grade: "A992", height: ft(13), mark: `FX-C${x}${y}` })));
    const beam = (mark: string, section: string, from: ReturnType<typeof at>, to: ReturnType<typeof at>, values: Record<string, string> = {}) =>
      saved.get(`FX-${mark}`) ?? building.beam(ctx, { level, from, to, section, grade: "A992", baseOffset: ft(12), mark: `FX-${mark}`, values });
    const girders = [0, 1, 2].map((x) => beam(`G${x}`, "W18X35", at(x, 0), at(x, 1)));
    const beams = [0, 1].flatMap((x) => [0, 1].map((y) => beam(`B${x}${y}`, "W12X26", at(x, y), at(x + 1, y))));
    const fillers = [0, 1].map((x) => beam(`F${x}`, "W12X26", at(x, 0.5), at(x + 1, 0.5), { "struct.start_support": girders[x] ?? "", "struct.end_support": girders[x + 1] ?? "" }));

    // 3. One design for each position. At a web the plate reaches past the flanges, so the beam needs no cope.
    const design = { basis: "synthetic_example", document: "EXAMPLE-1", revision: "A" } as const;
    // The room a bolt needs to go in and be tightened: a made-up tool and made-up hardware sizes, no real ones. Your shop or the
    // tool's data sheet gives yours. Leave `access` out and every joint reads NOT CHECKED.
    const access = {
      headSide: "plate", headAcross: inch(1.5), headHeight: inch(0.5), nutAcross: inch(1.5), nutHeight: inch(0.75), washerAcross: inch(1.5), washerThickness: inch(0.125), insertClearance: inch(0.125), turned: "nut", steelInPlace: "whole_job",
      tool: { source: { basis: "synthetic_example", document: "SYNTHETIC-TOOL-1", revision: "A" }, steps: [{ diameter: inch(2), length: inch(4) }, { diameter: inch(3), length: inch(6) }], radialClearance: inch(0.125), axialClearance: inch(0.5) },
    } as const;
    // Hardware the design states. Whatever it leaves out is printed as not stated and listed as an exception.
    const fastening = { holeType: "standard", nutsPerBolt: 1, nutGrade: "A563 DH", washersPerBolt: 1, washerGrade: "F436", washerPlace: "under the nut", installation: "snug tight, test specification", access } as const;
    const common = {
      kind: "single_plate", cope: "none", design, fastening,
      plateThickness: inch(7 / 16), plateGrade: "A36", boltDiameter: inch(3 / 4), holeDiameter: inch(13 / 16), boltGrade: "A325", boltLength: inch(2),
      boltPitch: inch(3), boltVerticalEdge: inch(1.5), weldType: "fillet_both_sides", weldSize: inch(5 / 16), beamEndGap: inch(0.5),
    } as const;
    const specifications: SteelFrameJob["specifications"] = {
      column_flange: { ...common, support: "column_flange", plateWidth: inch(5), plateHeight: inch(12), boltRows: 4, boltLineFromSupport: inch(3), plateTopBelowBeamTop: inch(2.75), firstBoltBelowBeamTop: inch(4.25) },
      column_web: { ...common, support: "column_web", plateWidth: inch(9), plateHeight: inch(9), boltRows: 3, boltLineFromSupport: inch(7), plateTopBelowBeamTop: inch(1.625), firstBoltBelowBeamTop: inch(3.125) },
      girder_web: { ...common, support: "girder_web", plateWidth: inch(8), plateHeight: inch(9), boltRows: 3, boltLineFromSupport: inch(6), plateTopBelowBeamTop: inch(1.625), firstBoltBelowBeamTop: inch(3.125) },
      // With its top corner cut away, a beam comes up to the girder's web on a shorter plate.
      coped: {
        ...common, support: "girder_web", cope: "top", copeLength: inch(3), copeDepth: inch(1.5), copeRadius: inch(0.5), plateWidth: inch(4.5), plateHeight: inch(8.5), boltRows: 3,
        boltVerticalEdge: inch(1.25), boltLineFromSupport: inch(3), plateTopBelowBeamTop: inch(1.875), firstBoltBelowBeamTop: inch(3.125),
      },
      base: {
        kind: "base_plate", design, modelFoot: "plate_underside", plateThickness: inch(0.75), plateLength: inch(15), plateWidth: inch(15), plateGrade: "A36", holeDiameter: inch(21 / 16),
        rodDiameter: inch(0.75), rodGrade: "F1554 Gr 36", rodSpacingAlongDepth: inch(11), rodSpacingAcross: inch(11), rodProjection: inch(3), rodEmbedment: inch(12), groutThickness: inch(1.5),
        washerSize: inch(2), washerThickness: inch(0.25), washerHole: inch(13 / 16), weldType: "fillet_all_around", weldSize: inch(0.25),
        rodHardware: { nutsPerRod: 2, nutsUnderPlate: 1, nutGrade: "A563 A heavy hex", setting: "leveling nuts, test specification" },
      },
    };
    const job = {
      members: [...columns, ...girders, ...beams, ...fillers], specifications, columnBases: "in_this_job", bases: columns.map((column) => ({ column, specification: "base" })),
      fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" },
      titleBlock: { project: "Steel frame example" },
    } as const;

    // 4. Every joint, found from the model. The rule that picks a design is this script's own: one for each position,
    //    and the second filler coped.
    const found = structural.checkSteelFrameFabrication(ctx, job);
    ctx.report("Joints found", found.joints.map((j) => ({ joint: j.id, support: j.support, position: j.position, needs: j.reasons.join(". ") })));
    const joints = found.joints.flatMap((j) => (j.position ? [{ beam: j.beam, end: j.end, specification: j.beam === fillers[1] ? "coped" : j.position }] : []));

    // 5. The files, only if everything is ready. With `keepAs` the model keeps each issue: marks stay with their steel, a sheet
    //    that did not change keeps its revision, and `changes` says what is different from the last one.
    const issue = { revision: asked.revision, date: asked.date, note: asked.note };
    const report = structural.exportSteelFrameFabrication(ctx, { ...job, joints, ...(again ? { issue, keepAs: "Frame example" } : {}), output: "complete_job" });
    if (again) ctx.report("Issues kept before this one", structural.steelFrameIssues(ctx, "Frame example").map((i) => `${i.revision}, ${i.date}: ${i.note}`));
    ctx.report("Changes", report.changes?.members.filter((m) => m.change !== "unchanged") ?? "None to compare");
    // Any piece, bolt or weld can be followed back to its member, and a member to all that is made for it, by one ID.
    const trace = structural.traceSteelFrame(ctx, { ...job, joints }, girders[0] ?? "");
    ctx.report("All that belongs to the first girder", { assembly: trace.assembly?.mark ?? trace.thing.mark, connections: trace.connections.map((c) => `${c.id}: ${[...c.parts, ...c.fasteners, ...c.welds].join(", ")}`), drawings: trace.drawings.map((d) => d.number) });
    ctx.report("In the 3D model file", [...(report.modelFile?.entities ?? []), ...(report.modelFile?.relations ?? [])].map((c) => `${c.what}: ${c.correct} of ${c.expected} right`));
    ctx.report("Status", `${report.status}. ${report.note}`);
    // `output: "validated_job"` would refuse this job: it states no bolt access, so no joint can read PASS.
    ctx.report("Given out as", { purpose: report.purpose, roomForBolts: report.boltRoom.result, joints: report.boltRoom.joints, open: report.boltRoom.open.length });
    ctx.report("Pieces", report.pieces);
    ctx.report("Assemblies", report.assemblies);
    ctx.report("Totals", report.totals);
    ctx.report("Drawings", report.drawings.map((d) => `${d.number} rev ${d.revision}: ${d.title}`));
    ctx.report("Room for the bolts", report.joints.map((j) => ({ joint: j.id, result: j.boltAccess?.result ?? "NOT CHECKED", why: j.boltAccess?.answers.filter((a) => a.result !== "PASS").map((a) => a.why).join(". ") })));
    ctx.report("Exceptions", report.exceptions);
    ctx.report("Checks", report.checks.map((c) => c.check));
    ctx.report("Not covered", report.notCovered);
    ctx.label("Steel frame files, NOT FOR FABRICATION");
  },
});
