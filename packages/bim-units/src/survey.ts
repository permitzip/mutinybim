/**
 * Pure survey and grading display formatters: horizontal-to-vertical slope
 * ratios ("3:1", "3.0:1", "4:1") and quadrant bearings in degrees, minutes
 * and seconds ("N 88°14'22\" E").
 */

export interface SlopeRatioFormatOptions {
  /** Decimal places on the horizontal run value (H in H:1). Default: 1. */
  readonly decimals?: number;
  /** Drop trailing zeros after the decimal mark ("4.0:1" -> "4:1"). Default: true. */
  readonly trimZeros?: boolean;
}

/**
 * Formats a dimensionless slope (`rise / run`, e.g. `ft/ft`) as a
 * horizontal-to-vertical ratio (`H:1`).
 *
 * Examples:
 * - `formatSlopeRatio(0.25)` -> `"4:1"`
 * - `formatSlopeRatio(1 / 3, { trimZeros: false })` -> `"3.0:1"`
 * - `formatSlopeRatio(1 / 3.5)` -> `"3.5:1"`
 * - `formatSlopeRatio(0)` -> `"flat"`
 */
export function formatSlopeRatio(slope: number, options?: SlopeRatioFormatOptions): string {
  if (Number.isNaN(slope)) return "";
  if (!Number.isFinite(slope)) return "0:1";
  const abs = Math.abs(slope);
  if (abs < 1e-9) return "flat";
  const decimals = Math.max(0, Math.min(6, Math.trunc(options?.decimals ?? 1)));
  const trimZeros = options?.trimZeros ?? true;
  const h = 1 / abs;
  let hText = h.toFixed(decimals);
  if (trimZeros && decimals > 0 && hText.includes(".")) {
    hText = hText.replace(/\.?0+$/, "");
  }
  const sign = slope < 0 ? "-" : "";
  return `${sign}${hText}:1`;
}

export interface BearingDmsFormatOptions {
  /** Decimal places on the seconds component. Default: 0 (whole seconds). */
  readonly decimals?: number;
}

/**
 * Formats an azimuth in degrees clockwise from North (`0°` = due North,
 * `90°` = due East, `180°` = due South, `270°` = due West) as a surveyor's
 * quadrant bearing in degrees, minutes and seconds (e.g. `"N 88°14'22\" E"`).
 */
export function formatBearingDms(bearingDegClockwiseFromNorth: number, options?: BearingDmsFormatOptions): string {
  if (!Number.isFinite(bearingDegClockwiseFromNorth)) return "";
  const az = ((bearingDegClockwiseFromNorth % 360) + 360) % 360;
  let ns: "N" | "S";
  let ew: "E" | "W";
  let quadDeg: number;
  if (az <= 90) {
    ns = "N";
    ew = "E";
    quadDeg = az;
  } else if (az <= 180) {
    ns = "S";
    ew = "E";
    quadDeg = 180 - az;
  } else if (az < 270) {
    ns = "S";
    ew = "W";
    quadDeg = az - 180;
  } else {
    ns = "N";
    ew = "W";
    quadDeg = 360 - az;
  }
  const decimals = Math.max(0, Math.min(4, Math.trunc(options?.decimals ?? 0)));
  const scale = 10 ** decimals;
  const totalScaled = Math.round(quadDeg * 3600 * scale);
  const deg = Math.floor(totalScaled / (3600 * scale));
  const remAfterDeg = totalScaled - deg * 3600 * scale;
  const min = Math.floor(remAfterDeg / (60 * scale));
  const secScaled = remAfterDeg - min * 60 * scale;
  const sec = secScaled / scale;
  const degStr = String(deg).padStart(2, "0");
  const minStr = String(min).padStart(2, "0");
  const secStr = decimals > 0 ? sec.toFixed(decimals).padStart(3 + decimals, "0") : String(sec).padStart(2, "0");
  return `${ns} ${degStr}°${minStr}'${secStr}" ${ew}`;
}
