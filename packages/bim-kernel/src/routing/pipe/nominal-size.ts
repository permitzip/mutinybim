import type { UnitSystem } from "../../display-units";
import type { RunSize } from "../types";
import { pipeMaterialRow } from "./material-rows";
import { pipeRow, specOfSize } from "./specs";

/**
 * Metric nominal size (DN, ISO 6708) for the inch nominal sizes below 4".
 * From 4" up, a whole inch size is DN = 25 × inches (4" DN100, 15" DN375, 48" DN1200).
 */
const DN_BELOW_4_IN: ReadonlyArray<readonly [inches: number, dn: number]> = [
  [0.125, 6],
  [0.25, 8],
  [0.375, 10],
  [0.5, 15],
  [0.75, 20],
  [1, 25],
  [1.25, 32],
  [1.5, 40],
  [2, 50],
  [2.5, 65],
  [3, 80],
  [3.5, 90],
];

const IN = 25.4;
const NOMINAL_TOLERANCE_IN = 0.001;

/**
 * The DN of a nominal size stored in mm. Sizes are stored as inches × 25.4 (3" is 76.2), so
 * an inch size maps through the ISO 6708 table (3" is DN80, not DN76). A size that is no
 * inch size (a pipe drawn to a metric nominal, such as 110) keeps its own millimetres.
 */
export function nominalDn(nominalMm: number): number {
  const inches = nominalMm / IN;
  const listed = DN_BELOW_4_IN.find(([i]) => Math.abs(i - inches) < NOMINAL_TOLERANCE_IN);
  if (listed) return listed[1];
  const whole = Math.round(inches);
  if (whole >= 4 && Math.abs(whole - inches) < NOMINAL_TOLERANCE_IN) return whole * 25;
  return Math.round(nominalMm);
}

/** A nominal size as a metric drawing prints it (`DN80`). */
export function nominalDnText(nominalMm: number): string {
  return `DN${nominalDn(nominalMm)}`;
}

/** Only the product can say which designation a nominal size carries. */
export function nominalText(size: Extract<RunSize, { shape: "pipe" }>, units: UnitSystem | undefined, inchText: (mm: number) => string): string {
  if (units === "metric") {
    const inches = size.nominalMm / IN;
    const product = specOfSize(size);
    // The dimension lookup can use a built-in fallback when an add-on is
    // absent. Its catalogue designation must never leak onto the missing product.
    if (product && product.materialId === (size.materialId ?? size.material)) {
      const row = pipeRow(size);
      if (row && Math.abs(row.nominalIn - inches) < NOMINAL_TOLERANCE_IN) {
        if (product.metricNominal === "dn") return nominalDnText(row.nominalIn * IN);
        if (product.metricNominal === "label" && row.label) return row.label;
      }
    } else if (size.materialId !== undefined && size.spec === undefined) {
      const material = pipeMaterialRow(size.materialId);
      if (material?.fallback === size.material) {
        const listed = material.dnSizesIn?.find((n) => Math.abs(n - inches) < NOMINAL_TOLERANCE_IN);
        if (listed !== undefined) return nominalDnText(listed * IN);
      }
    }
    // The inch formatter rounds to eighths. Keep raw metric inputs such as
    // 110 mm exact instead of rounding to 4⅜" or asserting a catalogue DN.
    if (Math.abs(inches - Math.round(inches * 8) / 8) >= NOMINAL_TOLERANCE_IN) return `${size.nominalMm} mm`;
  }
  return inchText(size.nominalMm);
}
