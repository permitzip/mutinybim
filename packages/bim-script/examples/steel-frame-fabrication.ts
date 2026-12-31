// SPDX-License-Identifier: Apache-2.0
/**
 * Experimental shop and erection files for a one-story steel frame. NOT FOR FABRICATION.
 *
 * The members and grid lines come from the model. The connection designs, which one goes where, and the shop's preferences are stated
 * here. The first check lists every joint and what it needs. The sizes are made up to show the files. Nobody designed
 * them, and no strength is checked.
 *
 * Run it: `npm run example -- steel-frame-fabrication`.
 */
import { building, defineScript, structural, units, type SteelFrameJob } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "grid", "element_type"] },
  parameters: {},
  run(ctx) {
    const { ft, in: inch } = units;
    ctx.note({ publicNote: "Synthetic frame and connections. Not designed and not for fabrication." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const at = (x: number, y: number) => ({ x: ft(1900 + 16 * x), y: ft(800 + 20 * y) });

    // 1. The grid the drawings are set out from.
    [0, 1, 2].forEach((x) => building.grid(ctx, { level, label: `F${x + 1}`, from: at(x, -0.3), to: at(x, 1.3) }));
    ["FA", "FB"].forEach((label, y) => building.grid(ctx, { level, label, from: at(-0.3, y), to: at(2.3, y) }));

    // 2. The steel: two bays of 16 ft by 20 ft. A filler names the girders that carry it.
    const columns = [0, 1, 2].flatMap((x) => [0, 1].map((y) => building.column(ctx, { level, at: at(x, y), section: "W10X33", grade: "A992", height: ft(13), mark: `C${x}${y}` })));
    const beam = (mark: string, section: string, from: ReturnType<typeof at>, to: ReturnType<typeof at>, values: Record<string, string> = {}) =>
      building.beam(ctx, { level, from, to, section, grade: "A992", baseOffset: ft(12), mark, values });
    const girders = [0, 1, 2].map((x) => beam(`G${x}`, "W18X35", at(x, 0), at(x, 1)));
    const beams = [0, 1].flatMap((x) => [0, 1].map((y) => beam(`B${x}${y}`, "W12X26", at(x, y), at(x + 1, y))));
    const fillers = [0, 1].map((x) => beam(`F${x}`, "W12X26", at(x, 0.5), at(x + 1, 0.5), { "struct.start_support": girders[x] ?? "", "struct.end_support": girders[x + 1] ?? "" }));

    // 3. One design for each position. At a web the plate reaches past the flanges, so the beam needs no cope.
    const design = { basis: "synthetic_example", document: "EXAMPLE-1", revision: "A" } as const;
    const common = {
      kind: "single_plate", cope: "none", design,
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
      },
    };
    const job = {
      members: [...columns, ...girders, ...beams, ...fillers], specifications, columnBases: "in_this_job", bases: columns.map((column) => ({ column, specification: "base" })),
      fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ANSI-B" },
    } as const;

    // 4. Every joint, found from the model. The rule that picks a design is this script's own: one for each position,
    //    and the second filler coped.
    const found = structural.checkSteelFrameFabrication(ctx, job);
    ctx.report("Joints found", found.joints.map((j) => ({ joint: j.id, support: j.support, position: j.position, needs: j.reasons.join(". ") })));
    const joints = found.joints.flatMap((j) => (j.position ? [{ beam: j.beam, end: j.end, specification: j.beam === fillers[1] ? "coped" : j.position }] : []));

    // 5. The files, only if everything is ready. For the next issue, give a new revision and put the ZIP's job-record.json
    //    in `previous`: marks stay with their steel, and `changes` says what is different.
    const issue = { revision: "A", date: "2026-12-30", note: "First issue" };
    const report = structural.exportSteelFrameFabrication(ctx, { ...job, joints, issue, output: "complete_job" });
    ctx.report("Status", `${report.status}. ${report.note}`);
    ctx.report("Pieces", report.pieces);
    ctx.report("Assemblies", report.assemblies);
    ctx.report("Totals", report.totals);
    ctx.report("Drawings", report.drawings.map((d) => `${d.number} rev ${d.revision}: ${d.title}`));
    ctx.report("Exceptions", report.exceptions);
    ctx.report("Checks", report.checks.map((c) => c.check));
    ctx.report("Not covered", report.notCovered);
    ctx.label("Steel frame files, NOT FOR FABRICATION");
  },
});
