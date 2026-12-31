// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, type UnitSystem } from "@permitzip/bim-kernel";
import { z } from "zod";
import { FABRICATION_TEXT, printStep, type ShearPlateUnits } from "./request";

/** The parts of a stated design every kind of connection shares: whose it is, and how its bolts go in. */
export const size = z.number().finite().positive();
export const DESIGN = z.strictObject({ basis: z.enum(["external_design", "synthetic_example"]), document: FABRICATION_TEXT, revision: FABRICATION_TEXT });
const TOOL = z.strictObject({
  name: FABRICATION_TEXT.optional(), source: z.strictObject({ basis: z.enum(["manufacturer_data", "shop_envelope", "synthetic_example"]), document: FABRICATION_TEXT, revision: FABRICATION_TEXT }),
  steps: z.array(z.strictObject({ diameter: size, length: size })).min(1).max(5), radialClearance: size.or(z.literal(0)), axialClearance: size.or(z.literal(0)),
}).refine((t) => t.name === undefined || t.source.basis === "manufacturer_data", "a tool is named only with its maker's data as the source. Leave name out for an envelope");
const ACCESS = z.strictObject({
  headSide: z.enum(["plate", "beam_web"]).optional(), headAcross: size.optional(), headHeight: size.optional(), nutAcross: size.optional(), nutHeight: size.optional(), washerAcross: size.optional(), washerThickness: size.optional(),
  insertClearance: z.number().finite().nonnegative().optional(), turned: z.enum(["nut", "head"]).optional(), tool: TOOL.optional(), steelInPlace: z.enum(["whole_job", "this_joint"]).optional(),
});
export const FASTENING = z.strictObject({ access: ACCESS.optional(), holeType: z.enum(["standard", "oversize"]).optional(), nutsPerBolt: z.number().int().min(1).max(2).optional(), nutGrade: FABRICATION_TEXT.optional(), washersPerBolt: z.number().int().min(0).max(2).optional(), washerGrade: FABRICATION_TEXT.optional(), washerPlace: FABRICATION_TEXT.optional(), installation: FABRICATION_TEXT.optional() });
/** What a shape needs and has not been given. */
export const absent = (shape: Readonly<Record<string, z.ZodType>>, got: Readonly<Record<string, unknown>> | undefined): readonly string[] => Object.entries(shape).filter(([k, s]) => got?.[k] === undefined && !s.safeParse(undefined).success).map(([k]) => k);

/** Each size a sheet has to print, when it cannot be printed exactly in the units the sheets use. */
export function unprintable(sizes: Readonly<Record<string, number | undefined>>, sheet: ShearPlateUnits | undefined, units: UnitSystem): readonly string[] {
  if (!sheet) return [];
  const step = printStep(sheet);
  return Object.entries(sizes).flatMap(([key, value = 0]) => { const off = Math.abs(value - Math.round(value / step) * step); return off > 1e-6 ? [`${key} is ${fineLengthText(off, units)} away from ${sheet === "feet_inches" ? "a sixteenth of an inch" : "a whole millimeter"}, so a sheet cannot print it exactly. Use another size or the other drawingUnits`] : []; });
}
