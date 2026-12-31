// SPDX-License-Identifier: Apache-2.0

export type WindEdition = "2016" | "2022";
export type WindExposure = "B" | "C" | "D";
/** directional: Chapter 27, main system. envelope: Chapter 28, main system of a low building. components: Chapter 30, components and cladding. */
export type WindMethod = "directional" | "envelope" | "components";

/** Table 26.11-1: the power law's exponent and gradient height, ft, and the coefficient of Kz's formula (Table 26.10-1, note 1). */
const TERRAIN: Readonly<Record<WindEdition, { readonly k: number; readonly of: Readonly<Record<WindExposure, readonly [alpha: number, zg: number]>> }>> = {
  "2016": { k: 2.01, of: { B: [7, 1200], C: [9.5, 900], D: [11.5, 700] } },
  "2022": { k: 2.41, of: { B: [7.5, 3280], C: [9.8, 2460], D: [11.5, 1935] } },
};

/**
 * Velocity pressure exposure coefficient Kz at height z (ft) per ASCE 7
 * Table 26.10-1 Note 1 and Table 26.11-1:
 *   Kz = k · (min(max(z, 15), zg) / zg)^(2 / alpha)
 * Chapter 28 takes 0.70 below 30 ft in Exposure B (Table 26.10-1's footnote).
 */
export function windKz(edition: WindEdition, exposure: WindExposure, heightFt: number, method: WindMethod = "directional"): number {
  if (method === "envelope" && exposure === "B" && heightFt < 30) return 0.7;
  const { k, of } = TERRAIN[edition];
  const [alpha, zg] = of[exposure];
  return k * (Math.min(Math.max(heightFt, 15), zg) / zg) ** (2 / alpha);
}

/**
 * ASCE 7-22 Eq. 26.10-1, in psf. The caller applies Kd once to the
 * design pressure. The product q Kd also gives the 7-16 velocity pressure.
 */
export function windVelocityPressurePsf(speedMph: number, kz: number, kzt: number, ke: number): number {
  return 0.00256 * kz * kzt * ke * speedMph ** 2;
}
