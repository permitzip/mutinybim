import type { HssForm, SteelFamily } from "./properties";
import { STEEL_FAMILIES } from "./properties";

/**
 * Shape designations: normalising what a drawing or a person types, and
 * reading the facts a designation carries (a double angle's spacing and
 * configuration, an HSS's form).
 */

/** "w16x26", "W16×26", " W16 X 26 " → "W16X26". Case and spacing are not part of a designation. */
export function normalizeDesignation(name: string): string {
  return name.replace(/×/g, "X").replace(/\s+/g, "").toUpperCase();
}

export function isSteelFamily(s: string): s is SteelFamily {
  return (STEEL_FAMILIES as readonly string[]).includes(s);
}

/** "1-3/8" → 1.375; "3/8" → 0.375; "2.5" → 2.5; null when the text is none of these. */
export function parseInches(text: string): number | null {
  const mixed = /^(\d+)-(\d+)\/(\d+)$/.exec(text);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = /^(\d+)\/(\d+)$/.exec(text);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}

export type DoubleAngleConfiguration = "equal_legs" | "long_legs_back_to_back" | "short_legs_back_to_back";

export interface DoubleAngleDesignation {
  /** First and second leg lengths, inches, as the designation writes them. */
  readonly leg1In: number;
  readonly leg2In: number;
  readonly thicknessIn: number;
  /** Back-to-back spacing between the angles, inches; 0 when the designation states none (the angles touch). */
  readonly spacingIn: number;
  /** Whether the designation states the spacing. A label without one is the zero-spacing listing. */
  readonly spacingStated: boolean;
  readonly configuration: DoubleAngleConfiguration;
}

const LEN = String.raw`(\d+(?:\.\d+)?(?:-\d+\/\d+)?|\d+\/\d+)`;
const DOUBLE_ANGLE = new RegExp(`^2L${LEN}X${LEN}X${LEN}(?:X${LEN})?(LLBB|SLBB)?$`);

/**
 * Reads a double-angle designation ("2L4X4X1/4X3/8", "2L8X6X1X3/4LLBB").
 * Equal legs carry no orientation suffix; unequal legs always carry LLBB
 * (long legs back to back) or SLBB (short legs back to back). Null when the
 * text is not a well-formed double-angle designation.
 */
export function parseDoubleAngle(designation: string): DoubleAngleDesignation | null {
  const m = DOUBLE_ANGLE.exec(normalizeDesignation(designation));
  if (!m) return null;
  const [, a, b, t, gap, suffix] = m;
  const leg1 = parseInches(a ?? "");
  const leg2 = parseInches(b ?? "");
  const thick = parseInches(t ?? "");
  const spacing = gap === undefined ? 0 : parseInches(gap);
  if (leg1 === null || leg2 === null || thick === null || spacing === null) return null;
  const equal = leg1 === leg2;
  if (equal && suffix) return null;
  if (!equal && !suffix) return null;
  return {
    leg1In: leg1,
    leg2In: leg2,
    thicknessIn: thick,
    spacingIn: spacing,
    spacingStated: gap !== undefined,
    configuration: equal ? "equal_legs" : suffix === "LLBB" ? "long_legs_back_to_back" : "short_legs_back_to_back",
  };
}

/** The form of an HSS from which dimensions it carries: an outside diameter is round; equal overall depth and width is square. */
export function hssFormOf(dims: { readonly OD?: number; readonly Ht?: number; readonly B?: number }): HssForm | null {
  if (dims.OD !== undefined) return dims.Ht === undefined && dims.B === undefined ? "round" : null;
  if (dims.Ht === undefined || dims.B === undefined) return null;
  return dims.Ht === dims.B ? "square" : "rectangular";
}
