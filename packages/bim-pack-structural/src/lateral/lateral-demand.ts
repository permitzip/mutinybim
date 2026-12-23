// SPDX-License-Identifier: Apache-2.0

/**
 * Demands on a shear wall segment from its shear, kept apart from any capacity.
 *
 * Overturning of one full-height segment of length `b` and height `h` under
 * shear `V` at its top, with the chord forces at hold-downs `e` in from each
 * end (arm `d = b - 2e`):
 *
 *   tension     T = (V·h - f·w·b²/2) / d, at least 0
 *   compression C = V·h / d
 *
 * where `w` is the dead line load on the segment and `f` the dead load factor
 * the engineer states (none: no dead load resists). The shear is reversible, so
 * each end takes T one way and C the other. Gravity compression in the chords
 * is not added here: the gravity transfer reports it.
 */

export interface OverturningInput {
  /** N. */
  readonly shear: number;
  /** mm. */
  readonly heightMm: number;
  readonly lengthMm: number;
  /** mm from each end to the chord's centroid. */
  readonly offsetMm: number;
  /** N/mm on the segment, unfactored. */
  readonly deadLine: number;
  readonly deadFactor: number;
}

export type Overturning =
  | { readonly ok: true; readonly moment: number; readonly resisting: number; readonly arm: number; readonly tension: number; readonly compression: number }
  | { readonly ok: false; readonly why: string };

export function segmentOverturning(i: OverturningInput): Overturning {
  const arm = i.lengthMm - 2 * i.offsetMm;
  if (!(arm > 0)) return { ok: false, why: "the stated hold-down offset, taken in from each end, leaves no arm on this segment" };
  const moment = Math.abs(i.shear) * i.heightMm;
  const resisting = i.deadFactor * i.deadLine * i.lengthMm * (i.lengthMm / 2);
  return { ok: true, moment, resisting, arm, tension: Math.max(0, (moment - resisting) / arm), compression: moment / arm };
}

/** lb in N. */
export const LB_N = 4.4482216152605;
/** plf in N/mm. */
export const PLF_N_PER_MM = LB_N / 304.8;
/** psf in N/mm². */
export const PSF_N_PER_MM2 = LB_N / (304.8 * 304.8);
