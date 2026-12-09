/** Message helpers: every finding message passes through `clip` (lint caps messages at 160 characters). */
import { formatRating, type RatingKindRow } from "@permitzip/bim-kernel/rated-routes";

export const MAX_MESSAGE = 160;

export function clip(s: string): string {
  return s.length > MAX_MESSAGE ? `${s.slice(0, MAX_MESSAGE - 1)}…` : s;
}

/** A value as quoted in a message, cut to `max` characters. */
export function quoted(raw: string, max = 40): string {
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

/** A saved table's name in a message, cut short so the reason after it still fits under the message cap. */
export function tableName(name: string): string {
  return quoted(name, 32);
}

/** Hours as the rating kind words them ("45-minute", "1-hour"). */
export function hoursText(row: RatingKindRow, hours: number): string {
  return formatRating(row, hours);
}
