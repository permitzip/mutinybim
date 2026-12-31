// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import type { CfsStrength } from "./cfs-strength";

/**
 * A bolt in shear between two thin sheets, AISI S100-16 (2020): the bolt
 * (Appendix A, J3.4) and the steel it bears on (J3.3.1), with the holes and
 * spacing those rules are for. Inches, kips and ksi.
 */

/** Nominal shear stress of a bolt 1/2 in or larger, Table J3.4-1, by whether its threads can cross the joint. */
const SHEAR = { A307: [27, 27], "A325": [54, 68], A449: [54, 68], A490: [68, 84] } as const;
export const cfsBoltSchema = z.strictObject({
  type: z.enum(["A307", "A325", "A449", "A490"]),
  diameterIn: z.number().finite().min(0.5).max(1),
  /** True only where the threads are kept out of the joint. */
  threadsExcluded: z.boolean().default(false),
  /** slotted: the 9/16 by 7/8 in hole S100 J3 allows in the lap of a Z, its length square to the load it carries or along it. */
  holes: z.enum(["standard", "slotted_in_lap"]),
  washers: z.enum(["both_sides", "one_or_none"]),
});
export type CfsBolt = z.output<typeof cfsBoltSchema>;

export function boltShear(b: CfsBolt): CfsStrength {
  const stress = SHEAR[b.type][b.threadsExcluded ? 1 : 0];
  return { ok: true, nominal: (Math.PI * b.diameterIn ** 2 * stress) / 4, safety: 2, phi: 0.75, clause: "J3.4", mode: `shear of one ${b.type} bolt`, notes: [`threads ${b.threadsExcluded ? "outside" : "may cross"} the joint`] };
}

/** Bearing of one bolt on one sheet of a single-shear joint, where the hole's own movement is not what is limited. */
export function boltBearing(b: CfsBolt, sheet: { readonly thicknessIn: number; readonly fuKsi: number }): CfsStrength {
  const { thicknessIn: t, fuKsi } = sheet;
  if (t < 0.024 || t >= 0.1875) return { ok: false, clause: "J3.3.1", reason: `Bolt bearing here covers steel from 0.024 to under 0.1875 in. This is ${t} in.` };
  const slim = b.diameterIn / t;
  const c = slim < 10 ? 3 : slim <= 22 ? 4 - 0.1 * slim : 1.8;
  const mf = b.washers === "both_sides" ? 1 : 0.75;
  return { ok: true, nominal: c * mf * b.diameterIn * t * fuKsi, safety: 2.5, phi: 0.6, clause: "J3.3.1", mode: "bearing on the thinner sheet", notes: [`C ${c.toFixed(2)}, mf ${mf}`] };
}

/** What Section J3 allows of slotted holes in the lap of a Z, or why these are outside it. */
export function lapHoles(b: CfsBolt, sheet: { readonly thicknessIn: number; readonly fyKsi: number }): string | null {
  if (b.holes === "standard") return null;
  if (Math.abs(b.diameterIn - 0.5) > 1e-9) return "S100 J3 allows slotted holes in a Z's lap with 1/2 in bolts only.";
  if (sheet.thicknessIn < 0.06 - 1e-9) return "S100 J3 allows slotted holes in a Z's lap in steel 0.060 in or thicker.";
  if (sheet.fyKsi > 60) return "S100 J3 allows slotted holes in a Z's lap for Fy up to 60 ksi.";
  return null;
}
