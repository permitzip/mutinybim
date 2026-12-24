import { formatter, pinnedForProfile, type DisplayOverride, type DisplayProfile } from "@permitzip/bim-units";
import { scheduleColumnPin, type ScheduleColumnDef } from "../definition";
import type { CellValue, RowSetColumn } from "./types";

/**
 * Resolves the display override for a schedule column under a display profile.
 * When a length column explicitly requests a unit matching the profile's feet-inches
 * base unit (e.g. `unit: "ft"`) or explicit decimal precision, switches to decimal format
 * so decimal-feet columns print e.g. `"2.00 ft"` / `"12.00 ft"` instead of staying feet-inches.
 */
export function columnDisplayOverride(
  column: RowSetColumn,
  def: ScheduleColumnDef | undefined,
  profile: DisplayProfile,
): DisplayOverride | undefined {
  const kind = column.quantityKind;
  if (!kind) return undefined;
  const base = profile.kinds[kind];
  // A unit pinned from the other system reads in its pair (a template's `ft` is `m` on a metric model).
  const pin = scheduleColumnPin(def, column.unit);
  const pinned = pin === undefined ? undefined : pinnedForProfile(pin, def?.precision, kind, profile);
  const explicitUnit = pinned?.unit;
  const unit = explicitUnit ?? (base ? undefined : column.unit);
  const explicitPrecision = pinned ? (pinned.precision ?? column.precision) : (def?.precision ?? column.precision);
  const wantsDecimalLength =
    kind === "length" &&
    ((explicitUnit !== undefined && base?.format === "feet_inches" && explicitUnit === base.unit) ||
      (explicitPrecision !== undefined && explicitPrecision.kind === "decimals"));
  const precision =
    explicitPrecision ??
    (wantsDecimalLength && base?.precision?.kind === "fraction" ? ({ kind: "decimals", digits: 2 } as const) : undefined);
  if (!unit && !precision && !wantsDecimalLength) return undefined;
  return {
    ...(unit ? { unit } : {}),
    ...(precision ? { precision } : {}),
    ...(wantsDecimalLength ? { format: "decimal" as const } : {}),
  };
}

/**
 * A column's printed text: its own unit and precision when the definition sets
 * them, else the profile's, else the field's unit. Paper prints it, and combined
 * rows compare it, so two values that print the same always count as the same.
 */
export function columnText(column: RowSetColumn, def: ScheduleColumnDef | undefined, profile: DisplayProfile): (v: CellValue) => string {
  const kind = column.quantityKind;
  const format = kind ? formatter(kind, profile, columnDisplayOverride(column, def, profile)) : null;
  return (v) => {
    if (v === null || v === "") return "";
    if (typeof v === "number") return format ? format(v) : String(v);
    if (typeof v === "boolean") return v ? "YES" : "NO";
    return v;
  };
}
