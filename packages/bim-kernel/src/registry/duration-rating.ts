// SPDX-License-Identifier: Apache-2.0
import { readDurationText } from "@permitzip/bim-units";
import { elementValueSource } from "../elements/types";
import { isLiveElement } from "../store";
import type { BimElement } from "../types";

/** Words that say only that this is a rating: "45 min rated", "fire rating: 1 hr". They fit any element. */
const PLAIN_LABEL = { before: /^(?:fire rating|rated)\s*:?\s+/i, after: /(?:\s+rated)+$/i };
/** Words that name what is rated: "1 hour shaft", "wall: 1-1/2 hr". On a door they can mean the wall it is in. */
const ASSEMBLY_LABEL = {
  before: /^(?:shaft|wall|floor|ceiling|assembly|fire rating|rated)\s*:?\s+/i,
  after: /(?:\s+(?:rated|shaft|wall|floor|ceiling|assembly|enclosure|barrier|partition))+$/i,
};
/** "Floor 2 1/2 hr" can be half an hour on floor 2. With a colon ("floor: 2 1/2 hr") it is one time. */
const NUMBERED_ASSEMBLY = /^(?:shaft|wall|floor|ceiling|assembly)\s+\d+\s+\d+\/\d+/i;
const MAX_LABELLED = 120;

/**
 * The one reading of a written rating. It takes one explicit time, alone or with a plain label such as "rated".
 * Set `ofAssembly` only when the text is known to be about a wall, floor, ceiling or shaft: then words naming one are
 * read past too. Ranges, negations and two times stay unread. A bare number stands only alone, and needs a maximum in
 * the rating system's own scale.
 */
export function durationRatingHours(text: string, maximumBareHours: number | null, ofAssembly = false): number | null {
  const duration = readDurationText(text);
  if (duration.s === "unreadable" && text.length <= MAX_LABELLED) {
    const label = ofAssembly ? ASSEMBLY_LABEL : PLAIN_LABEL, said = text.trim();
    if (NUMBERED_ASSEMBLY.test(said)) return null;
    const inside = readDurationText(said.replace(label.before, "").replace(label.after, ""));
    return inside.s === "minutes" ? inside.minutes / 60 : null;
  }
  if (duration.s === "minutes") return duration.minutes / 60;
  return duration.s === "no_unit" && maximumBareHours !== null && duration.number <= maximumBareHours + 1e-9 ? duration.number : null;
}

const ASSEMBLY_KINDS: ReadonlySet<string> = new Set(["wall", "slab", "ceiling"]);
/** Whether an element, or a type made only for such elements, is itself the wall, floor or ceiling its rating words name. */
function isAssembly(el: BimElement): boolean {
  if (el.kind !== "element_type") return ASSEMBLY_KINDS.has(el.kind);
  return el.forKinds !== undefined && el.forKinds.length > 0 && el.forKinds.every((kind) => ASSEMBLY_KINDS.has(kind));
}

const NOT_RATED = /^(?:-|n\/?r|n\/?a|none|no|(?:un|non[- ]?|not )rated)$/i;

/** Whether a value says there is no rating: "NR", "Not rated", "N/A", "0 min" or 0. A blank says nothing, so it is false. */
export function saysNotRated(value: unknown): boolean {
  if (typeof value === "string" && NOT_RATED.test(value.trim())) return true;
  const time = readDurationText(value);
  return time.s === "minutes" ? time.minutes === 0 : time.s === "no_unit" && time.number === 0;
}

export interface DurationRating {
  readonly hours: number | null;
  /** The parameter that was read. Two fields can say the same hours, so it can't be worked out from `hours` later. */
  readonly key: string;
  readonly raw: string;
  readonly from: "type" | "instance";
  readonly numeric: boolean;
}

/**
 * Resolve separate numeric hours and written duration parameters on a live element.
 * A valid numeric parameter has priority, including when inherited. Unknown wording
 * stays visible so listings and schedules can distinguish it from an unrated assembly.
 * A time written in the numeric parameter ("1 HR") reads as that time.
 * For exchange preserve even explicit unrated wording ("NR") on the text
 * parameter, unless a time is written in the numeric one. Never export a
 * numeric parameter that doesn't read as a rating.
 */
export function durationRatingSource(
  elements: Readonly<Record<string, BimElement>>,
  el: BimElement,
  hoursKey: string,
  textKey: string,
  maximumBareHours: number,
  use: "review" | "exchange" = "review",
): DurationRating | null {
  if (!isLiveElement(el)) return null;
  function live(key: string) {
    const { value, from } = elementValueSource(elements, el, key);
    if (!from || (from === "type" && !("typeId" in el && typeof el.typeId === "string" && isLiveElement(elements[el.typeId])))) return null;
    return { key, value, from };
  }
  const numeric = live(hoursKey);
  if (numeric && typeof numeric.value === "number" && Number.isFinite(numeric.value) && numeric.value > 0) {
    return { hours: numeric.value, key: hoursKey, raw: String(numeric.value), from: numeric.from, numeric: true };
  }
  const hoursIn = (value: unknown): number | null => {
    const read = typeof value === "string" ? durationRatingHours(value.trim(), maximumBareHours, isAssembly(el)) : null;
    return read !== null && read > 0 ? read : null;
  };
  for (const source of [live(textKey), numeric]) {
    if (!source || (typeof source.value !== "string" && typeof source.value !== "number")) continue;
    if (use === "exchange" && typeof source.value !== "string") continue;
    const raw = String(source.value).trim();
    if (!raw || (saysNotRated(raw) && (use === "review" || hoursIn(numeric?.value) !== null))) continue;
    const hours = hoursIn(source.value);
    if (use === "exchange" && source === numeric && hours === null) continue;
    return { hours, key: source.key, raw, from: source.from, numeric: false };
  }
  return null;
}
