// SPDX-License-Identifier: Apache-2.0
import { fineLengthText } from "@permitzip/bim-kernel";
import { z } from "zod";

/**
 * Tested and listed assemblies, as someone supplies them: a design number, the
 * document it is in, what it was tested to and the conditions it was tested
 * in. A rated shaft or a penetration of a rated wall or floor stands
 * unverified until one is stated for it, fits what the model shows, and is
 * said to have been compared with the listing (IRC 2021 R302.4). Nothing here
 * works out a rating: hours are only ever read back from what was stated.
 */
const source = z.string().trim().min(3).max(160);
export const ASSEMBLY_STANDARDS = ["ASTM E119", "UL 263", "ASTM E814", "UL 1479"] as const;
export const listedAssembly = z.strictObject({
  id: z.string().regex(/^[\w-]{1,40}$/, "is letters, digits, - and _, 40 at most"),
  /** shaft: the rated enclosure itself. penetration: a firestop system round something passing through a rated wall or floor. */
  kind: z.enum(["shaft", "penetration"]),
  /** What it is for: a rated chase's place key, or the ids of the pipes, ducts or conduits. */
  covers: z.array(z.string().trim().min(1).max(300)).min(1).max(40),
  /** The listing's own identifier, and the document it was read in. */
  design: z.string().trim().min(2).max(80), document: z.string().trim().min(3).max(200),
  standard: z.enum(ASSEMBLY_STANDARDS),
  /** The rating the listing gives: a shaft's hours, or a penetration's F rating. */
  hours: z.number().positive().max(4),
  /** What the listing allows. */
  permits: z.strictObject({
    host: z.enum(["wall", "floor", "wall_or_floor"]),
    /** The largest thing through it, inches across, and what that may be. */
    penetrant: z.strictObject({ what: z.string().trim().min(3).max(120), maxIn: z.number().positive().max(120) }).optional(),
    /** The gap round it, inches. */
    annularIn: z.strictObject({ min: z.number().min(0).max(24), max: z.number().min(0).max(24) }).optional(),
  }),
  limits: z.string().trim().min(3).max(240),
  /** The gap left in this building, inches, where the listing limits it. */
  builtAnnularIn: z.number().min(0).max(24).optional(),
  /** Who compared the listing with this building's condition, and where that is recorded. */
  matched: z.strictObject({ text: z.string().trim().min(3).max(200), source }).optional(),
  source,
});
export type ListedAssembly = z.infer<typeof listedAssembly>;

/** Hours from a rating as people write it ("1 HR", "2-hour", "0.5 h"), or null. */
export function ratingHours(text: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*-?\s*h/i.exec(text);
  return m ? Number(m[1]) : null;
}

export interface AssemblyNeed { readonly kind: ListedAssembly["kind"]; readonly host: "wall" | "floor"; readonly rating: string; /** What the model draws through it, inches across; null when its body doesn't say. */ readonly sizeIn: number | null }
/** What still stands between a stated assembly and the place it is for. Empty: it is documented for it, fits what the model shows and was compared. */
export function assemblyProblems(a: ListedAssembly, need: AssemblyNeed): string[] {
  const across = (v: number): string => `${fineLengthText(v * 25.4)} (${fineLengthText(v * 25.4, "metric")})`;
  const out: string[] = [];
  if (a.kind !== need.kind) out.push(`it is a ${a.kind}, not a ${need.kind}`);
  const firestop = a.standard === "ASTM E814" || a.standard === "UL 1479";
  if (need.kind === "shaft" && firestop) out.push(`${a.standard} tests firestops, not a shaft's enclosure`);
  const hours = ratingHours(need.rating);
  if (hours === null) out.push(`the rating asked for, "${need.rating}", gives no hours to compare`);
  else if (a.hours < hours - 1e-6) out.push(`it is listed for ${a.hours} h and ${hours} h is asked for`);
  if (a.permits.host !== "wall_or_floor" && a.permits.host !== need.host) out.push(`it is listed for a ${a.permits.host}, not a ${need.host}`);
  if (need.kind === "penetration") {
    if (!a.permits.penetrant) out.push("the listing's largest penetrant is not stated");
    else if (need.sizeIn !== null && need.sizeIn > a.permits.penetrant.maxIn + 0.02) out.push(`it allows ${across(a.permits.penetrant.maxIn)} across and ${across(need.sizeIn)} is drawn`);
    if (!a.permits.annularIn) out.push("the listing's gap round the penetrant is not stated");
    else if (a.builtAnnularIn === undefined) out.push("the gap built round it is not stated");
    else if (a.builtAnnularIn < a.permits.annularIn.min - 1e-6 || a.builtAnnularIn > a.permits.annularIn.max + 1e-6) out.push(`it allows a gap of ${across(a.permits.annularIn.min)} to ${across(a.permits.annularIn.max)} and ${across(a.builtAnnularIn)} is built`);
  }
  if (!a.matched) out.push("nobody is stated to have compared the listing with this condition");
  return out;
}
export const assemblyName = (a: ListedAssembly): string => `${a.design}, ${a.standard}, listed ${a.hours} h (${a.document})`;
