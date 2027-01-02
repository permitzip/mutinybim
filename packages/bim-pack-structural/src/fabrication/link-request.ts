// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, type UnitSystem } from "@permitzip/bim-kernel";
import { z } from "zod";
import { absent, DESIGN, FASTENING, size, unprintable } from "./fastening";
import type { DesignSource, Fastening } from "./frame-request";
import { FABRICATION_TEXT, SAME_MM, schemaProblems, type ShearPlateUnits } from "./request";

/**
 * Connections beside a single plate and a base plate, each with every size its document has to state. No size is worked
 * out from a load, and none has a default. A total length is asked for as well as the spaces that make it, so a slip in
 * either shows. Millimeters.
 */
export const LINK_KINDS = ["end_plate", "clip_angles", "moment_plates", "splice_plates"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
interface Common { readonly design: DesignSource; readonly boltDiameter: number; readonly holeDiameter: number; readonly boltGrade: string; readonly fastening?: Fastening | undefined }
/** A plate welded square across a beam's end in the shop, and bolted to a column in the field. Its rows of two bolts are evenly spaced. */
export interface EndPlateSpecification extends Common {
  readonly kind: "end_plate"; readonly support: "column_flange" | "column_web";
  readonly plateThickness: number; readonly plateWidth: number; readonly plateHeight: number; readonly plateGrade: string;
  /** How far the plate stands above the beam's top, and hangs below its bottom. */
  readonly plateAboveBeam: number;
  readonly boltLength: number; readonly boltRows: number; readonly boltPitch: number; readonly boltGauge: number; readonly firstRowBelowPlateTop: number;
  readonly weldType: "fillet_all_around"; readonly weldSize: number;
}
/** Two angles bolted to a beam's web in the shop, one on each side, and to a support in the field. */
export interface ClipAngleSpecification extends Common {
  readonly kind: "clip_angles"; readonly support: "column_flange" | "column_web" | "girder_web";
  readonly angle: { readonly name: string; readonly legOnBeam: number; readonly legOnSupport: number; readonly thickness: number; readonly rootRadius: number };
  readonly angleGrade: string; readonly angleLength: number; readonly angleTopBelowBeamTop: number;
  readonly boltRows: number; readonly boltPitch: number; readonly boltVerticalEdge: number;
  /** From the support's face to the bolts in the beam, and from the beam's web to the bolts in the support. */
  readonly beamBoltsFromSupport: number; readonly supportBoltsFromWeb: number;
  readonly beamBoltLength: number; readonly supportBoltLength: number; readonly beamEndGap: number;
}
/** A single plate on the web, with a plate on each flange, all welded to a column's flange in the shop and bolted to the beam in the field. */
export interface MomentPlateSpecification extends Common {
  readonly kind: "moment_plates"; readonly support: "column_flange";
  /** The `single_plate` of the same request that joins the web. Its beamEndGap and plateGrade hold for the whole joint. */
  readonly webSpecification: string;
  readonly plateThickness: number; readonly plateWidth: number; readonly plateLength: number; readonly plateGrade: string;
  readonly boltLength: number; readonly boltRows: number; readonly boltPitch: number; readonly boltGauge: number; readonly firstBoltFromBeamEnd: number; readonly boltEndEdge: number;
  readonly weldType: "fillet_both_sides"; readonly weldSize: number;
}
/** Two pieces of one section end to end, with a plate on each flange and one on each side of the web, all bolted in the field. The plates ship loose. */
export interface SpliceSpecification extends Common {
  readonly kind: "splice_plates"; readonly endGap: number; readonly plateGrade: string;
  readonly flangePlateThickness: number; readonly flangePlateWidth: number; readonly flangePlateLength: number;
  readonly flangeBoltRows: number; readonly flangeBoltPitch: number; readonly flangeBoltGauge: number; readonly flangeBoltEdge: number; readonly flangeBoltLength: number;
  readonly webPlateThickness: number; readonly webPlateHeight: number; readonly webPlateLength: number;
  readonly webBoltRows: number; readonly webBoltColumns: number; readonly webBoltPitch: number; readonly webBoltColumnPitch: number; readonly webBoltEdge: number; readonly webBoltLength: number;
}
export type LinkSpecification = EndPlateSpecification | ClipAngleSpecification | MomentPlateSpecification | SpliceSpecification;
export type LinkState = { readonly name: string; readonly kind: LinkKind } & (
  | { readonly status: "ready"; readonly value: LinkSpecification }
  | { readonly status: "missing_input"; readonly missing: readonly string[] });

const from0 = z.number().finite().nonnegative(), rows = (least: number, most: number) => z.number().int().min(least, `${least} to ${most} are covered`).max(most, `${least} to ${most} are covered`);
const common = { design: DESIGN, boltDiameter: size, holeDiameter: size, boltGrade: FABRICATION_TEXT, fastening: FASTENING.optional() };
const SHAPES = {
  end_plate: z.strictObject({
    kind: z.literal("end_plate"), support: z.enum(["column_flange", "column_web"], "an end plate is covered only at a column"), ...common, plateThickness: size, plateWidth: size, plateHeight: size, plateGrade: FABRICATION_TEXT, plateAboveBeam: from0,
    boltLength: size, boltRows: rows(2, 12), boltPitch: size, boltGauge: size, firstRowBelowPlateTop: size, weldType: z.literal("fillet_all_around", "only a fillet weld all around the beam's end is covered"), weldSize: size,
  }),
  clip_angles: z.strictObject({
    kind: z.literal("clip_angles"), support: z.enum(["column_flange", "column_web", "girder_web"]), ...common, angle: z.strictObject({ name: FABRICATION_TEXT, legOnBeam: size, legOnSupport: size, thickness: size, rootRadius: size }), angleGrade: FABRICATION_TEXT, angleLength: size, angleTopBelowBeamTop: size,
    boltRows: rows(2, 12), boltPitch: size, boltVerticalEdge: size, beamBoltsFromSupport: size, supportBoltsFromWeb: size, beamBoltLength: size, supportBoltLength: size, beamEndGap: size,
  }),
  moment_plates: z.strictObject({
    kind: z.literal("moment_plates"), support: z.literal("column_flange", "flange plates are covered only at a column's flange"), ...common, webSpecification: FABRICATION_TEXT, plateThickness: size, plateWidth: size, plateLength: size, plateGrade: FABRICATION_TEXT,
    boltLength: size, boltRows: rows(1, 8), boltPitch: size, boltGauge: size, firstBoltFromBeamEnd: size, boltEndEdge: size, weldType: z.literal("fillet_both_sides", "only a fillet weld on both sides of each flange plate is covered"), weldSize: size,
  }),
  splice_plates: z.strictObject({
    kind: z.literal("splice_plates"), ...common, endGap: from0, plateGrade: FABRICATION_TEXT, flangePlateThickness: size, flangePlateWidth: size, flangePlateLength: size, flangeBoltRows: rows(1, 8), flangeBoltPitch: size, flangeBoltGauge: size, flangeBoltEdge: size, flangeBoltLength: size,
    webPlateThickness: size, webPlateHeight: size, webPlateLength: size, webBoltRows: rows(1, 12), webBoltColumns: rows(1, 4), webBoltPitch: size, webBoltColumnPitch: size, webBoltEdge: size, webBoltLength: size,
  }),
} as const;

/** What is wrong with a design's own sizes, before anyone looks at the steel it goes on. */
function ownProblems(s: LinkSpecification, sheet: ShearPlateUnits | undefined, units: UnitSystem): readonly string[] {
  const out: string[] = [], no = (bad: boolean, words: string) => { if (bad) out.push(words); }, text = (mm: number) => fineLengthText(mm, units), r = s.holeDiameter / 2;
  const adds = (name: string, stated: number, sum: number, of: string) => no(Math.abs(stated - sum) > SAME_MM, `${name} is ${text(stated)}, but ${of} add up to ${text(sum)}`);
  no(s.holeDiameter <= s.boltDiameter, "holeDiameter must be larger than boltDiameter");
  no(s.holeDiameter >= 2 * s.boltDiameter, "holeDiameter is twice the bolt or more. Check the units");
  // A width of any number of bolts: each hole clear of the next, and of the edge.
  const row = (name: string, n: number, pitch: number, edge: number) => { no(n > 1 && pitch <= s.holeDiameter, `${name} puts one hole over the next`); no(edge <= r, `${name} and its edge put a hole through the plate's edge`); };
  if (s.kind === "end_plate") {
    adds("firstRowBelowPlateTop", s.firstRowBelowPlateTop, (s.plateHeight - (s.boltRows - 1) * s.boltPitch) / 2, "equal edges above and below the rows, the one arrangement covered,");
    row("boltPitch", s.boltRows, s.boltPitch, s.firstRowBelowPlateTop); row("boltGauge", 2, s.boltGauge, (s.plateWidth - s.boltGauge) / 2);
  } else if (s.kind === "clip_angles") {
    const { legOnBeam, legOnSupport, thickness, rootRadius } = s.angle;
    adds("angleLength", s.angleLength, (s.boltRows - 1) * s.boltPitch + 2 * s.boltVerticalEdge, "the rows, pitch and vertical edges"); row("boltPitch", s.boltRows, s.boltPitch, s.boltVerticalEdge);
    no(thickness + rootRadius >= Math.min(legOnBeam, legOnSupport), "the angle's thickness and curve leave no leg");
    row("beamBoltsFromSupport", 1, 0, legOnBeam - s.beamBoltsFromSupport); row("supportBoltsFromWeb", 1, 0, legOnSupport - s.supportBoltsFromWeb);
    no(Math.min(s.beamBoltsFromSupport, s.supportBoltsFromWeb) - r < thickness + rootRadius, "a hole runs into the curve between the angle's legs");
    no(s.beamBoltsFromSupport - s.beamEndGap <= r, "beamBoltsFromSupport and beamEndGap put the holes through the beam's end");
  } else if (s.kind === "moment_plates") {
    row("boltPitch", s.boltRows, s.boltPitch, s.boltEndEdge); row("boltGauge", 2, s.boltGauge, (s.plateWidth - s.boltGauge) / 2);
    no(s.firstBoltFromBeamEnd <= r, "firstBoltFromBeamEnd puts the holes through the beam's end");
  } else {
    adds("flangePlateLength", s.flangePlateLength, s.endGap + 2 * (2 * s.flangeBoltEdge + (s.flangeBoltRows - 1) * s.flangeBoltPitch), "the gap, edges and pitch"); adds("webPlateLength", s.webPlateLength, s.endGap + 2 * (2 * s.webBoltEdge + (s.webBoltColumns - 1) * s.webBoltColumnPitch), "the gap, edges and pitch");
    row("flangeBoltPitch", s.flangeBoltRows, s.flangeBoltPitch, s.flangeBoltEdge); row("flangeBoltGauge", 2, s.flangeBoltGauge, (s.flangePlateWidth - s.flangeBoltGauge) / 2); row("webBoltColumnPitch", s.webBoltColumns, s.webBoltColumnPitch, s.webBoltEdge); row("webBoltPitch", s.webBoltRows, s.webBoltPitch, (s.webPlateHeight - (s.webBoltRows - 1) * s.webBoltPitch) / 2);
  }
  if ("weldSize" in s) no(s.weldSize > s.plateThickness, "weldSize is larger than the plate's thickness. Check the units");
  return [...out, ...unprintable({ ...Object.fromEntries(Object.entries(s).filter((e): e is [string, number] => typeof e[1] === "number" && !/Rows|Columns/.test(e[0]))), ...(s.kind === "clip_angles" ? { "angle.legOnBeam": s.angle.legOnBeam, "angle.legOnSupport": s.angle.legOnSupport, "angle.thickness": s.angle.thickness } : {}) }, sheet, units)];
}

/** One stated design of these kinds, or null when it is of another. */
export function readLink(name: string, spec: { readonly kind: string }, sheet: ShearPlateUnits | undefined, units: UnitSystem): { readonly state: LinkState } | { readonly problems: readonly string[] } | null {
  const kind = LINK_KINDS.find((k) => k === spec.kind);
  if (!kind) return null;
  const shape = SHAPES[kind], some = shape.partial().safeParse(spec), says = (p: readonly string[]) => ({ problems: p.map((q) => `specifications.${name}${q}`) });
  if (!some.success) return says(schemaProblems(some.error).map((p) => `.${p}`));
  const missing = absent(shape.shape, some.data), all = shape.safeParse(spec);
  if (missing.length) return { state: { name, kind, status: "missing_input", missing } };
  if (!all.success) return says(schemaProblems(all.error).map((p) => `.${p}`));
  const value: LinkSpecification = all.data, wrong = ownProblems(value, sheet, units);
  return wrong.length ? says(wrong.map((p) => `: ${p}`)) : { state: { name, kind, status: "ready", value } };
}
