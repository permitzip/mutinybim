import { displayProfileOf, type BlockTableModel } from "@permitzip/bim-kernel";
import { UNITS, convert, precisionForUnit, unitForProfile, type Kind, type UnitCode } from "@permitzip/bim-units";

/**
 * One column of a mechanical sheet table as the model prints it. The tables
 * are written in US units (ft², Btu/h, cfm); `tableUnits` reads each through
 * the shared pairing rule (`unitForProfile`), so a metric model prints m²,
 * kW and L/s, and an imperial one prints exactly what it always did.
 */
export interface TableUnit {
  /** The unit printed: the US unit on an imperial model, its pair on a metric one. */
  readonly unit: UnitCode;
  /** `ft²` / `m²`, for headings. */
  readonly symbol: string;
  /** Whether the model prints the US unit unchanged. */
  readonly same: boolean;
  /** A number held in the US unit, in the printed unit. */
  value(us: number): number;
  /** A number held in the US unit, printed: `1,234` / `114.6`; `—` for none. */
  text(us: number | null): string;
}

/** A metric table cell never needs more than two places (0.69 kW, 2.50 L/s/person). */
const MAX_METRIC_DIGITS = 2;

const fmtInt = (v: number): string => Math.round(v).toLocaleString("en-US");
const fmtFixed = (v: number, digits: number): string =>
  v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/**
 * The printed unit for a US `unit` of `kind` with `digits` places, on `model`.
 * The places move with the unit (`precisionForUnit`): 0 places of ft² become
 * 1 of m², 0 of Btu/h become 2 of kW.
 */
export function tableUnits(model: BlockTableModel): (unit: UnitCode, kind: Kind, digits: number) => TableUnit {
  const profile = displayProfileOf(model);
  return (us, kind, digits) => {
    const unit = unitForProfile(us, kind, profile);
    const same = unit === us;
    const moved = precisionForUnit({ kind: "decimals", digits }, us, unit);
    const places = same ? digits : Math.min(MAX_METRIC_DIGITS, moved.kind === "decimals" ? moved.digits : 0);
    const value = (v: number): number => (same ? v : convert(v, us, unit));
    return {
      unit,
      symbol: UNITS[unit].symbol,
      same,
      value,
      text: (v) => (v === null ? "—" : places === 0 ? fmtInt(value(v)) : fmtFixed(value(v), places)),
    };
  };
}
