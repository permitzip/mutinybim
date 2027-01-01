// SPDX-License-Identifier: Apache-2.0
/**
 * Experimental: end plates, clip angles, flange plates and a splice on one small steel frame, seen in 3D. NOT FOR FABRICATION.
 *
 * The members come from the model. Every connection size is stated here, as its document would state it. The sizes are made up to show
 * the files. Nobody designed them, and no strength is checked.
 *
 * The job is kept in the model. Open the 3D view and choose Structural > Fabrication view to see the steel as it is made, in place of
 * the design steel or over it. Change a beam and its solids are worked out again.
 *
 * Run it: `npm run example -- steel-connection-kinds`.
 */
import { building, defineScript, structural, units, type SteelFrameJob } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "grid", "element_type", "site"] },
  run(ctx) {
    const { ft, in: inch } = units;
    ctx.note({ publicNote: "Synthetic frame and connections. Not designed and not for fabrication." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // 1. The steel: two bays of 18 ft, one of 24 ft, all turned 30 degrees. The drawings and files follow whatever angle it stands at.
    const turn = Math.PI / 6, at = (x: number, y: number) => ({ x: ft(2100 + x * Math.cos(turn) - y * Math.sin(turn)), y: ft(800 + x * Math.sin(turn) + y * Math.cos(turn)) });
    const columns = [0, 18, 36].flatMap((x, i) => [0, 24].map((y, j) => building.column(ctx, { level, at: at(x, y), section: "W10X33", grade: "A992", height: ft(14), rotationDeg: 30, mark: `CK-C${i}${j}` })));
    const beam = (mark: string, section: string, from: readonly [number, number], to: readonly [number, number], drop = 0, values: Record<string, string> = {}) =>
      building.beam(ctx, { level, from: at(...from), to: at(...to), section, grade: "A992", baseOffset: inch(12 * 12 - drop), mark: `CK-${mark}`, values });
    const ends = beam("G0", "W18X35", [0, 0], [0, 24]), moment = beam("G1", "W18X35", [18, 0], [18, 24]);
    const pieces = [beam("G2A", "W18X35", [36, 0], [36, 9]), beam("G2B", "W18X35", [36, 9], [36, 24])] as const;
    // The second bay's beams are 1 ft down. At one height, the angles on both sides of the middle columns would need the same holes.
    const ties = [0, 18].flatMap((x, i) => [0, 24].map((y, j) => beam(`B${i}${j}`, "W12X26", [x, y], [x + 18, y], 12 * i)));
    // Its top is 2 1/2 in. down, so it clears the girders' flanges without a cope. It names the girders that carry it.
    const filler = beam("F0", "W12X26", [0, 12], [18, 12], 2.5, { "struct.start_support": ends, "struct.end_support": moment });

    // 2. The designs. A size left out is listed as missing. None is assumed, and none is worked out from a load.
    const design = { basis: "synthetic_example", document: "EXAMPLE-3", revision: "A" } as const;
    const bolt = { design, boltDiameter: inch(3 / 4), holeDiameter: inch(13 / 16), boltGrade: "A325" } as const;
    const angle = { name: "L3-1/2X3X5/16", legOnBeam: inch(3.5), legOnSupport: inch(3), thickness: inch(5 / 16), rootRadius: inch(3 / 8) } as const;
    const clip = { ...bolt, kind: "clip_angles", angle, angleGrade: "A36", angleTopBelowBeamTop: inch(2), boltPitch: inch(3), boltVerticalEdge: inch(1.5), beamBoltsFromSupport: inch(2.25), supportBoltsFromWeb: inch(1.75), beamBoltLength: inch(2.25), supportBoltLength: inch(2), beamEndGap: inch(0.5) } as const;
    const specifications: SteelFrameJob["specifications"] = {
      end_plate: { ...bolt, kind: "end_plate", support: "column_flange", plateThickness: inch(0.5), plateWidth: inch(7.5), plateHeight: inch(18.75), plateGrade: "A572 Gr 50", plateAboveBeam: inch(0.5), boltLength: inch(2), boltRows: 4, boltPitch: inch(3), boltGauge: inch(5), firstRowBelowPlateTop: inch(4.875), weldType: "fillet_all_around", weldSize: inch(0.25) },
      moment_web: { ...bolt, kind: "single_plate", support: "column_flange", cope: "none", plateThickness: inch(7 / 16), plateWidth: inch(5), plateHeight: inch(12), plateGrade: "A572 Gr 50", plateTopBelowBeamTop: inch(2.75), boltLength: inch(2), boltRows: 4, boltPitch: inch(3), boltVerticalEdge: inch(1.5), boltLineFromSupport: inch(3), firstBoltBelowBeamTop: inch(4.25), weldType: "fillet_both_sides", weldSize: inch(5 / 16), beamEndGap: inch(0.5) },
      moment: { ...bolt, kind: "moment_plates", support: "column_flange", webSpecification: "moment_web", plateThickness: inch(5 / 8), plateWidth: inch(7), plateLength: inch(10), plateGrade: "A572 Gr 50", boltLength: inch(2.25), boltRows: 3, boltPitch: inch(3), boltGauge: inch(3.5), firstBoltFromBeamEnd: inch(2), boltEndEdge: inch(1.5), weldType: "fillet_both_sides", weldSize: inch(5 / 16) },
      splice: { ...bolt, kind: "splice_plates", endGap: inch(0.5), plateGrade: "A572 Gr 50", flangePlateThickness: inch(0.5), flangePlateWidth: inch(6), flangePlateLength: inch(18.5), flangeBoltRows: 3, flangeBoltPitch: inch(3), flangeBoltGauge: inch(3.5), flangeBoltEdge: inch(1.5), flangeBoltLength: inch(2.25), webPlateThickness: inch(5 / 16), webPlateHeight: inch(12), webPlateLength: inch(6.5), webBoltRows: 4, webBoltColumns: 1, webBoltPitch: inch(3), webBoltColumnPitch: inch(3), webBoltEdge: inch(1.5), webBoltLength: inch(2.25) },
      clip_column: { ...clip, support: "column_web", angleLength: inch(9), boltRows: 3 },
      clip_girder: { ...clip, support: "girder_web", angleLength: inch(6), boltRows: 2 },
    };

    // 3. Which design goes where: this script's own choice for each beam end, and one splice.
    const both = (id: string, specification: string) => (["start", "end"] as const).map((end) => ({ beam: id, end, specification }));
    const job: SteelFrameJob = {
      members: [...columns, ends, moment, ...pieces, ...ties, filler], specifications, columnBases: "not_in_this_job",
      joints: [...both(ends, "end_plate"), ...both(moment, "moment"), { beam: pieces[0], end: "start", specification: "end_plate" }, { beam: pieces[1], end: "end", specification: "end_plate" }, ...ties.flatMap((t) => both(t, "clip_column")), ...both(filler, "clip_girder")],
      splices: [{ members: pieces, specification: "splice" }],
      fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" }, titleBlock: { project: "Steel connection kinds" },
    };

    // 4. Keep the job for the 3D view, and write the files. A check print has provisional marks.
    structural.saveSteelFrameJob(ctx, "Connection kinds", job);
    const report = structural.exportSteelFrameFabrication(ctx, { ...job, output: "complete_job" });
    ctx.report("Status", `${report.status}. ${report.note}`);
    ctx.report("Joints", report.joints.map((j) => ({ joint: j.id, support: j.support, design: j.specification, geometry: j.geometry, needs: j.reasons.join(". ") })));
    ctx.report("Pieces", report.pieces);
    ctx.report("Totals", report.totals);
    ctx.report("Exceptions", report.exceptions);
    ctx.report("Not covered", report.notCovered);
    ctx.label("Steel connection kinds, NOT FOR FABRICATION");
  },
});
