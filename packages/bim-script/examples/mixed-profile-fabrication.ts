// SPDX-License-Identifier: Apache-2.0
/**
 * Experimental shop files for one piece of every steel family. NOT FOR FABRICATION.
 *
 * A channel, a miscellaneous channel, an equal and an unequal angle, a rectangular, a square and a round tube, and a wide flange no
 * catalog has. Each is a beam with its own outline and a label. The export reads the shape from the outline: its kind, its sizes, its
 * curves and how it lies. It knows no table of these sections. The sizes below are typed in for the example, so check them against
 * your own steel tables before you use any.
 *
 * The last tube is drawn with sharp corners, as `building.hollowRectangle` draws one. Its real corners are not known, so it gets a
 * drawing, a line in the lists and a solid in the 3D model, but no machine file, and `exceptions` says so.
 *
 * None of these beams is joined to anything here: `plainEnds` says their connections are not in this job.
 *
 * Run it: `npm run example -- mixed-profile-fabrication`.
 */
import { building, defineScript, structural, units } from "@permitzip/bim-script";

type Point = readonly [number, number];
/** A curve of radius r around a center, from one angle to another, in steps no eye or shop would see. */
const arc = (x: number, y: number, r: number, from: number, to: number): Point[] => Array.from({ length: 13 }, (_, i) => { const a = ((from + ((to - from) * i) / 12) * Math.PI) / 180; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
/** d deep, b wide, web tw, flange tf, fillet r. Its back stands on the member's line. */
const channel = (d: number, b: number, tw: number, tf: number, r: number): Point[] => [[0, -d], [b, -d], [b, tf - d], ...arc(tw + r, tf - d + r, r, 270, 180), ...arc(tw + r, -tf - r, r, 180, 90), [b, -tf], [b, 0], [0, 0]];
/** Long leg down, short leg on top, t thick, fillet r. The heel is on the member's line. */
const angle = (long: number, short: number, t: number, r: number): Point[] => [[0, -long], [t, -long], ...arc(t + r, -t - r, r, 180, 90), [short, -t], [short, 0], [0, 0]];
const wideFlange = (d: number, b: number, tw: number, tf: number, r: number): Point[] => {
  const w = b / 2, m = tw / 2, low = tf - d;
  return [[-w, -d], [w, -d], [w, low], ...arc(m + r, low + r, r, 270, 180), ...arc(m + r, -tf - r, r, 180, 90), [w, -tf], [w, 0], [-w, 0], [-w, -tf], ...arc(-m - r, -tf - r, r, 90, 0), ...arc(-m - r, low + r, r, 0, -90), [-w, low]];
};
/** A rectangle with rounded corners, its middle d/2 below the line. */
const rounded = (d: number, b: number, r: number, middle: number): Point[] => { const x = b / 2 - r, y = d / 2 - r; return [...arc(x, middle + y, r, 0, 90), ...arc(-x, middle + y, r, 90, 180), ...arc(-x, middle - y, r, 180, 270), ...arc(x, middle - y, r, 270, 360)]; };
/** The wall a tube is really made with, not its nominal one, and its outside corner. */
const tube = (d: number, b: number, wall: number, corner: number) => ({ outline: rounded(d, b, corner, -d / 2), sectionHole: rounded(d - 2 * wall, b - 2 * wall, corner - wall, -d / 2) });
const circle = (r: number, middle: number): Point[] => Array.from({ length: 72 }, (_, i) => [r * Math.cos((i * Math.PI) / 36), middle + r * Math.sin((i * Math.PI) / 36)]);

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "grid", "element_type", "site"] },
  run(ctx) {
    const { ft, in: inch } = units;
    ctx.note({ publicNote: "Synthetic pieces. Nobody designed them, and they are not for fabrication." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const inches = (points: readonly Point[]) => points.map(([x, y]) => ({ x: inch(x), y: inch(y) }));

    // 1. One piece of each family, 12 ft long, 3 ft apart. An outline is x to the left of the line and y up from it.
    const shapes: readonly { readonly label: string; readonly outline: readonly Point[]; readonly sectionHole?: readonly Point[] }[] = [
      { label: "C10X15.3", outline: channel(10, 2.6, 0.24, 0.436, 0.564) },
      { label: "MC10X22", outline: channel(10, 3.32, 0.29, 0.575, 0.735) },
      { label: "L4X4X3/8", outline: angle(4, 4, 0.375, 0.375) },
      { label: "L6X4X1/2", outline: angle(6, 4, 0.5, 0.5) },
      { label: "MADE-UP 12X6", outline: wideFlange(12, 6, 0.3125, 0.5, 0.375) },
      { label: "HSS8X4X1/4", ...tube(8, 4, 0.233, 0.466) },
      { label: "HSS6X6X3/8", ...tube(6, 6, 0.349, 0.698) },
      { label: "HSS6.000X0.250", outline: circle(3, -3), sectionHole: circle(2.767, -3) },
    ];
    const at = (x: number, row: number) => ({ x: ft(1900 + x), y: ft(900 + 3 * row) });
    const beams = shapes.map((s, row) => building.beam(ctx, { classId: "struct.beam_steel", level, from: at(0, row), to: at(12, row), baseOffset: ft(10), outline: inches(s.outline), ...(s.sectionHole ? { sectionHole: inches(s.sectionHole) } : {}), label: s.label, grade: "A992", mark: `MP-${row + 1}` }));
    const sharp = building.hollowRectangle(ctx, { for: "beam", width: inch(5), depth: inch(5), wall: inch(0.25) });
    beams.push(building.beam(ctx, { classId: "struct.beam_steel", level, from: at(0, shapes.length), to: at(12, shapes.length), baseOffset: ft(10), ...sharp, label: "SHARP TUBE 5X5", grade: "A992", mark: `MP-${shapes.length + 1}` }));

    // 2. The files. The same call makes a frame's, and it finds each shape by itself.
    const report = structural.exportSteelFrameFabrication(ctx, {
      members: beams, plainEnds: beams, columnBases: "not_in_this_job",
      fabricator: { source: "Synthetic shop preferences", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" },
      titleBlock: { project: "Mixed profile example" }, output: "complete_job", fileName: "mixed-profiles",
    });
    ctx.report("Status", `${report.status}. ${report.note}`);
    ctx.report("Pieces", report.pieces.map((p) => ({ mark: p.provisionalMark, profile: p.profile, lengthMm: p.lengthMm, weightKg: p.weightKg })));
    ctx.report("Files", report.files);
    ctx.report("Exceptions", report.exceptions);
    ctx.report("Not covered", report.notCovered);
    ctx.label("One piece of every steel family, NOT FOR FABRICATION");
  },
});
