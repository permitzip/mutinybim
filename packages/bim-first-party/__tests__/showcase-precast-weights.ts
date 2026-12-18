// SPDX-License-Identifier: Apache-2.0
// S-601 models only rectangular envelopes. None of these eight members has a
// catalogue weight. A new warning elsewhere must still fail the Showcase checks.
const S601_WEIGHT_WARNINGS = ["IT-1", "IT-2", "DT-1", "DT-2", "PC-1", "PC-2", "PC-3", "PC-4"].map(
  (mark) => `${mark}'s section "${mark.startsWith("PC-") ? "" : mark}" isn't in the catalogue, so its own weight isn't counted`,
).sort();

/** S-507's timber frame (#1513) is the same: plain posts and beams with no catalogue section. */
const S507_WEIGHT_WARNINGS: readonly string[] = [
  ...[1, 2, 3, 4].map((n) => `TB-${n}'s section "TB-${n}" isn't in the catalogue, so its own weight isn't counted`),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `TP-${n}'s section "" isn't in the catalogue, so its own weight isn't counted`),
];

/** Every weight the load path says it leaves out on the Showcase, sorted. */
export const SHOWCASE_WEIGHT_WARNINGS: readonly string[] = [...S601_WEIGHT_WARNINGS, ...S507_WEIGHT_WARNINGS].sort();
