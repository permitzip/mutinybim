// SPDX-License-Identifier: Apache-2.0
/**
 * Rolled wide-flange (W-shape) section properties for AISC 360-22 Chapter J10
 * steel moment connection checks (`struct.steel_moment_connection`).
 *
 * Values follow the AISC Steel Construction Manual, 16th Edition, Table 1-1
 * (US customary units: in, in^2, in^3, in^4). Includes all bundled model W
 * shapes from `sections.ts` plus common moment-frame column and beam shapes.
 */

import type { SteelCatalogue } from "./steel-catalogue/catalogue";

export interface SteelWShape {
  /** Canonical designation ("W14X132"). */
  readonly id: string;
  /** Overall depth d, in. */
  readonly d: number;
  /** Flange width bf, in. */
  readonly bf: number;
  /** Web thickness tw, in. */
  readonly tw: number;
  /** Flange thickness tf, in. */
  readonly tf: number;
  /** Distance from outer face of flange to web toe of fillet (design) kdes, in. */
  readonly kdes: number;
  /** Cross-sectional area A, in^2. */
  readonly A: number;
  /** Strong-axis moment of inertia Ix, in^4. */
  readonly Ix: number;
  /** Strong-axis elastic section modulus Sx, in^3. */
  readonly Sx: number;
  /** Strong-axis plastic section modulus Zx, in^3. */
  readonly Zx: number;
}

const w = (
  id: string,
  d: number,
  bf: number,
  tw: number,
  tf: number,
  kdes: number,
  A: number,
  Ix: number,
  Sx: number,
  Zx: number,
): SteelWShape => Object.freeze({ id, d, bf, tw, tf, kdes, A, Ix, Sx, Zx });

/** Rolled W-shape table (AISC Steel Construction Manual, 16th Ed., Table 1-1). */
export const STEEL_W_SHAPES: readonly SteelWShape[] = Object.freeze([
  // Bundled model wide-flange shapes (matching sections.ts)
  w("W8X10", 7.89, 3.94, 0.17, 0.205, 0.505, 2.96, 30.8, 7.81, 8.87),
  w("W8X31", 8.0, 8.0, 0.285, 0.435, 0.829, 9.13, 110, 27.5, 30.4),
  w("W10X33", 9.73, 7.96, 0.29, 0.435, 0.935, 9.71, 171, 35.0, 38.8),
  w("W12X26", 12.2, 6.49, 0.23, 0.38, 0.68, 7.65, 204, 33.4, 37.2),
  w("W14X22", 13.7, 5.0, 0.23, 0.335, 0.735, 6.49, 199, 29.0, 33.2),
  w("W16X26", 15.7, 5.5, 0.25, 0.345, 0.747, 7.68, 301, 38.4, 44.2),
  w("W18X35", 17.7, 6.0, 0.3, 0.425, 0.827, 10.3, 510, 57.6, 66.5),
  w("W21X44", 20.7, 6.5, 0.35, 0.45, 0.95, 13.0, 843, 81.6, 95.4),
  w("W24X55", 23.6, 7.01, 0.395, 0.505, 1.01, 16.2, 1350, 114, 134),

  // W10 columns
  w("W10X49", 10.0, 10.0, 0.34, 0.56, 1.06, 14.4, 272, 54.6, 60.4),
  w("W10X60", 10.2, 10.1, 0.42, 0.68, 1.18, 17.6, 341, 66.7, 74.6),
  w("W10X77", 10.6, 10.2, 0.53, 0.87, 1.37, 22.6, 455, 85.9, 97.6),
  w("W10X88", 10.8, 10.3, 0.605, 0.99, 1.49, 25.9, 534, 98.5, 113),

  // W12 columns
  w("W12X53", 12.1, 10.0, 0.345, 0.575, 1.18, 15.6, 425, 70.6, 77.9),
  w("W12X58", 12.2, 10.0, 0.36, 0.64, 1.24, 17.0, 475, 78.0, 86.4),
  w("W12X65", 12.1, 12.0, 0.39, 0.605, 1.2, 19.1, 533, 87.9, 96.8),
  w("W12X72", 12.3, 12.0, 0.43, 0.67, 1.27, 21.1, 597, 97.4, 108),
  w("W12X79", 12.4, 12.1, 0.47, 0.735, 1.33, 23.2, 662, 107, 119),
  w("W12X87", 12.5, 12.1, 0.515, 0.81, 1.41, 25.6, 740, 118, 132),
  w("W12X96", 12.7, 12.2, 0.55, 0.9, 1.5, 28.2, 833, 131, 147),
  w("W12X106", 12.9, 12.2, 0.61, 0.99, 1.59, 31.2, 933, 145, 164),
  w("W12X120", 13.1, 12.3, 0.71, 1.11, 1.7, 35.3, 1070, 163, 186),
  w("W12X136", 13.4, 12.4, 0.79, 1.25, 1.85, 39.9, 1240, 186, 214),

  // W14 columns
  w("W14X48", 13.8, 8.03, 0.34, 0.595, 1.19, 14.1, 484, 70.2, 78.4),
  w("W14X53", 13.9, 8.06, 0.37, 0.66, 1.25, 15.6, 541, 77.8, 87.1),
  w("W14X61", 13.9, 10.0, 0.375, 0.645, 1.24, 17.9, 640, 92.1, 102),
  w("W14X68", 14.0, 10.0, 0.415, 0.72, 1.31, 20.0, 722, 103, 115),
  w("W14X74", 14.2, 10.1, 0.45, 0.785, 1.38, 21.8, 795, 112, 126),
  w("W14X82", 14.3, 10.1, 0.51, 0.855, 1.45, 24.0, 881, 123, 139),
  w("W14X90", 14.0, 14.5, 0.44, 0.71, 1.31, 26.5, 999, 143, 157),
  w("W14X99", 14.2, 14.6, 0.485, 0.78, 1.38, 29.1, 1110, 157, 173),
  w("W14X109", 14.3, 14.6, 0.525, 0.86, 1.46, 32.0, 1240, 173, 192),
  w("W14X120", 14.5, 14.7, 0.59, 0.94, 1.54, 35.3, 1380, 190, 212),
  w("W14X132", 14.7, 14.7, 0.645, 1.03, 1.63, 38.8, 1530, 209, 234),
  w("W14X145", 14.8, 15.5, 0.68, 1.09, 1.69, 42.7, 1710, 232, 260),
  w("W14X159", 15.0, 15.6, 0.745, 1.19, 1.79, 46.7, 1900, 254, 287),
  w("W14X176", 15.2, 15.7, 0.83, 1.31, 1.91, 51.8, 2140, 281, 320),
  w("W14X193", 15.5, 15.7, 0.89, 1.44, 2.04, 56.8, 2400, 310, 355),
  w("W14X211", 15.7, 15.8, 0.98, 1.56, 2.16, 62.0, 2660, 338, 390),
  w("W14X233", 16.0, 15.9, 1.07, 1.72, 2.32, 68.5, 3010, 375, 436),
  w("W14X257", 16.4, 16.0, 1.18, 1.89, 2.49, 75.6, 3400, 415, 487),
  w("W14X283", 16.7, 16.1, 1.29, 2.07, 2.67, 83.3, 3840, 459, 542),
  w("W14X311", 17.1, 16.2, 1.41, 2.26, 2.86, 91.4, 4330, 506, 603),

  // W16, W18, W21, W24, W27, W30, W33, W36 beams
  w("W16X36", 15.9, 6.99, 0.295, 0.43, 0.832, 10.6, 448, 56.5, 64.0),
  w("W16X40", 16.0, 7.0, 0.305, 0.505, 0.907, 11.8, 518, 64.7, 73.0),
  w("W16X50", 16.3, 7.07, 0.38, 0.63, 1.03, 14.7, 659, 81.0, 92.0),
  w("W18X40", 17.9, 6.02, 0.315, 0.525, 0.927, 11.8, 612, 68.4, 78.4),
  w("W18X46", 18.1, 6.06, 0.36, 0.605, 1.01, 13.5, 712, 78.8, 90.7),
  w("W18X50", 18.0, 7.5, 0.355, 0.57, 0.972, 14.7, 800, 88.9, 101),
  w("W18X55", 18.1, 7.53, 0.39, 0.63, 1.03, 16.2, 890, 98.3, 112),
  w("W18X60", 18.2, 7.56, 0.415, 0.695, 1.1, 17.6, 984, 108, 123),
  w("W18X65", 18.4, 7.59, 0.45, 0.75, 1.15, 19.1, 1070, 117, 133),
  w("W18X71", 18.5, 7.64, 0.495, 0.81, 1.21, 20.8, 1170, 127, 146),
  w("W18X76", 18.2, 11.0, 0.425, 0.68, 1.08, 22.3, 1330, 146, 163),
  w("W18X86", 18.4, 11.1, 0.48, 0.77, 1.17, 25.3, 1530, 166, 186),
  w("W18X97", 18.6, 11.1, 0.535, 0.87, 1.27, 28.5, 1750, 188, 211),
  w("W21X50", 20.8, 6.53, 0.38, 0.535, 1.04, 14.7, 984, 94.5, 110),
  w("W21X57", 21.1, 6.56, 0.405, 0.65, 1.15, 16.7, 1170, 111, 129),
  w("W21X62", 21.0, 8.24, 0.4, 0.615, 1.12, 18.3, 1330, 127, 144),
  w("W21X68", 21.1, 8.27, 0.43, 0.685, 1.19, 20.0, 1480, 140, 160),
  w("W21X73", 21.2, 8.3, 0.455, 0.74, 1.24, 21.5, 1600, 151, 172),
  w("W21X83", 21.4, 8.36, 0.515, 0.835, 1.34, 24.3, 1830, 171, 196),
  w("W21X93", 21.6, 8.42, 0.58, 0.93, 1.43, 27.3, 2070, 192, 221),
  w("W24X62", 23.7, 7.04, 0.43, 0.59, 1.09, 18.2, 1550, 131, 153),
  w("W24X68", 23.7, 8.97, 0.415, 0.585, 1.09, 20.1, 1830, 154, 177),
  w("W24X76", 23.9, 8.99, 0.44, 0.68, 1.18, 22.4, 2100, 176, 200),
  w("W24X84", 24.1, 9.02, 0.47, 0.77, 1.27, 24.7, 2370, 196, 224),
  w("W24X94", 24.3, 9.07, 0.515, 0.875, 1.38, 27.7, 2700, 222, 254),
  w("W24X104", 24.1, 12.8, 0.5, 0.75, 1.25, 30.6, 3100, 258, 289),
  w("W24X117", 24.3, 12.8, 0.55, 0.85, 1.35, 34.4, 3540, 291, 327),
  w("W24X131", 24.5, 12.9, 0.605, 0.96, 1.46, 38.5, 4020, 329, 370),
  w("W27X84", 26.7, 10.0, 0.46, 0.64, 1.24, 24.8, 2850, 213, 244),
  w("W27X94", 26.9, 10.0, 0.49, 0.745, 1.34, 27.7, 3270, 243, 278),
  w("W27X102", 27.1, 10.0, 0.515, 0.83, 1.43, 30.0, 3620, 267, 305),
  w("W27X114", 27.3, 10.1, 0.57, 0.93, 1.53, 33.5, 4090, 299, 343),
  w("W30X90", 29.5, 10.4, 0.47, 0.61, 1.26, 26.4, 3610, 245, 283),
  w("W30X99", 29.7, 10.5, 0.52, 0.67, 1.32, 29.1, 3990, 269, 312),
  w("W30X108", 29.8, 10.5, 0.545, 0.76, 1.41, 31.7, 4470, 299, 346),
  w("W30X116", 30.0, 10.5, 0.565, 0.85, 1.5, 34.2, 4930, 329, 378),
  w("W30X124", 30.2, 10.5, 0.585, 0.93, 1.58, 36.5, 5360, 355, 408),
  w("W30X132", 30.3, 10.5, 0.615, 1.0, 1.65, 38.9, 5770, 380, 437),
  w("W33X118", 32.9, 11.5, 0.55, 0.74, 1.44, 34.7, 5900, 359, 415),
  w("W33X130", 33.1, 11.5, 0.58, 0.855, 1.56, 38.3, 6710, 406, 467),
  w("W33X141", 33.3, 11.5, 0.605, 0.96, 1.66, 41.6, 7450, 448, 514),
  w("W36X135", 35.6, 12.0, 0.6, 0.79, 1.54, 39.7, 7800, 439, 509),
  w("W36X150", 35.9, 12.0, 0.625, 0.94, 1.69, 44.2, 9040, 504, 581),
]);

const BY_ID = new Map<string, SteelWShape>(STEEL_W_SHAPES.map((s) => [s.id, s]));

/** Normalize a W-shape designation ("w14×132", "W14 x 132") to canonical "W14X132". */
export function normalizeSteelWShapeName(name: string): string {
  return name.trim().toUpperCase().replace(/[×\s]/g, (ch) => (ch === "×" ? "X" : ""));
}

/** Look up a rolled W-shape in the AISC Table 1-1 table; returns null if not listed. */
export function lookupSteelWShape(name: string): SteelWShape | null {
  return BY_ID.get(normalizeSteelWShapeName(name)) ?? null;
}

/** An explicit project table is authoritative. Missing or unverified properties
 * must never be silently filled from a stock row of the same designation. */
export function verifiedConnectionShape(catalogue: SteelCatalogue, designation: string): SteelWShape | null {
  const found = catalogue.find(normalizeSteelWShapeName(designation));
  if (!found.ok || found.shape.family !== "W") return null;
  const s = found.shape;
  const req = catalogue.require(s.id, ["d", "bf", "tw", "tf", "kdes", "A", "Ix", "Sx", "Zx"], { verified: true });
  if (!req.ok) return null;
  const d = catalogue.valueIn(s, "d", "in");
  const bf = catalogue.valueIn(s, "bf", "in");
  const tw = catalogue.valueIn(s, "tw", "in");
  const tf = catalogue.valueIn(s, "tf", "in");
  const kdes = catalogue.valueIn(s, "kdes", "in");
  const A = catalogue.valueIn(s, "A", "in2");
  const Ix = catalogue.valueIn(s, "Ix", "in4");
  const Sx = catalogue.valueIn(s, "Sx", "in3");
  const Zx = catalogue.valueIn(s, "Zx", "in3");
  if (!d || !bf || !tw || !tf || !kdes || !A || !Ix || !Sx || !Zx ||
      d <= 2 * kdes || bf <= tw || kdes <= tf || Zx < Sx ||
      ![d, bf, tw, tf, kdes, A, Ix, Sx, Zx].every((x) => x > 0 && Number.isFinite(x))) return null;
  return w(s.id, d, bf, tw, tf, kdes, A, Ix, Sx, Zx);
}
