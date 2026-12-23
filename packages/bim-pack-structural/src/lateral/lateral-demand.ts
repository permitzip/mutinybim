// SPDX-License-Identifier: Apache-2.0

/**
 * Demands on a shear wall segment from its shear, kept apart from any capacity.
 *
 * One full-height segment of length `b` and height `h`, shear `V` at its top,
 * with its chords (hold-downs and end posts) at centroids `e` in from each end:
 * the arm between them is `d = b - 2e`. The dead line load `w` on the segment,
 * factored by the `f` the engineer states, acts at the segment's middle, which
 * is `b/2 - e` from either chord. Moments about the compression chord give the
 * tension, and about the tension chord the compression:
 *
 *   overturning  M = V·h
 *   resisting    R = f·w·b·(b/2 - e)
 *   tension      T = (M - R) / d, at least 0
 *   compression  C = M / d
 *
 * C is the overturning share only: the dead load's own compression in the
 * chords is the gravity transfer's to report, so it is not added (or taken
 * off) here. With e = 0 this is the familiar T = (V·h - f·w·b²/2) / b. The
 * shear reverses, so each end takes T one way and C the other.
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
  const resisting = i.deadFactor * i.deadLine * i.lengthMm * (i.lengthMm / 2 - i.offsetMm);
  return { ok: true, moment, resisting, arm, tension: Math.max(0, (moment - resisting) / arm), compression: moment / arm };
}

/** lb in N. */
export const LB_N = 4.4482216152605;
/** plf in N/mm. */
export const PLF_N_PER_MM = LB_N / 304.8;
/** psf in N/mm². */
export const PSF_N_PER_MM2 = LB_N / (304.8 * 304.8);
