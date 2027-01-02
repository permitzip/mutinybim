// SPDX-License-Identifier: Apache-2.0
/**
 * Round a number the way a calculation sheet prints it, so a value, a table cell and a worked line never differ in the
 * last place. The sheet prints through `toLocaleString`, which can part from `Math.round(v * 100) / 100` on a 5.
 */
export function roundAsPrinted(v: number, places = 2): number {
  return Number.isFinite(v) ? Number(v.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: places })) : v;
}
