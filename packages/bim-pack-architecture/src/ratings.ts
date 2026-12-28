import { elementValueSource, isLiveElement, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { type RatingKindRow } from "@permitzip/bim-kernel/rated-routes";
import { ACOUSTIC_RATING_KEY, SMOKE_BARRIER_KEY } from "./parameters";
import { valueOf } from "./values";

/**
 * Assembly ratings walls, floors, ceilings and doors carry, read from the
 * element, then its type. Every trade reads them through `ratingOf`.
 */

/** The AEC library's rating parameters (hours on walls and floors, text on doors). */
export const FIRE_RESISTANCE_KEY = "arch.fire_resistance";
export const DOOR_FIRE_RATING_KEY = "arch.fire_rating";

/** "90 min", "1-1/2 hr", "2 h", "1" (hours) as hours; null when it doesn't read as a time. */
export function ratingHours(text: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)(?:-(\d+)\/(\d+))?\s*(min|minutes?|h|hr|hrs|hours?)?\s*$/i.exec(text);
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = m[2] && m[3] ? Number(m[2]) / Number(m[3]) : 0;
  const value = whole + frac;
  if (!Number.isFinite(value)) return null;
  return /^min/i.test(m[4] ?? "") ? value / 60 : value;
}

/** Keep provenance tied to the parameter whose value actually supplied the rating.
 * A numeric type rating wins over a different, text-only instance parameter. */
export function fireResistanceOf(el: BimElement, elements: ModelState["elements"]): { hours: number; from: "instance" | "type" } | null {
  if (!isLiveElement(el)) return null;
  const liveType = "typeId" in el && typeof el.typeId === "string" && isLiveElement(elements[el.typeId]);
  const numeric = elementValueSource(elements, el, FIRE_RESISTANCE_KEY);
  if (numeric.from && (numeric.from === "instance" || liveType)
    && typeof numeric.value === "number" && Number.isFinite(numeric.value) && numeric.value > 0) {
    return { hours: numeric.value, from: numeric.from };
  }
  const text = elementValueSource(elements, el, DOOR_FIRE_RATING_KEY);
  if (!text.from || (text.from === "type" && !liveType) || typeof text.value !== "string") return null;
  const hours = ratingHours(text.value);
  return hours !== null && hours > 0 ? { hours, from: text.from } : null;
}

export const FIRE_RESISTANCE_RATING: RatingKindRow = {
  id: "fire_resistance",
  label: "Fire resistance",
  unit: "hour",
  levels: [0.5, 0.75, 1, 1.5, 2, 3, 4],
  parameterKeys: [FIRE_RESISTANCE_KEY, DOOR_FIRE_RATING_KEY],
  read(el, elements) {
    return fireResistanceOf(el, elements)?.hours ?? null;
  },
  format: (h) => (h < 1 ? `${Math.round(h * 60)}-minute` : `${h}-hour`),
};

export const SMOKE_BARRIER_RATING: RatingKindRow = {
  id: "smoke_barrier",
  label: "Smoke barrier",
  unit: "",
  parameterKeys: [SMOKE_BARRIER_KEY],
  read(el, elements) {
    const v = valueOf(el, elements, SMOKE_BARRIER_KEY);
    return typeof v === "boolean" ? (v ? 1 : 0) : null;
  },
  format: (v) => (v > 0 ? "Smoke barrier" : "Not a smoke barrier"),
};

/** "STC 50", "stc50", "50" or 50 as a sound transmission class; null for "NR", "No STC" and anything else that isn't one number. */
export function stcClass(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const m = /^\s*(?:STC\s*-?\s*)?(\d+(?:\.\d+)?)\s*$/i.exec(v);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Sound rating, read like fire and smoke (the element, then its type), so one type swap shows what it does to each. */
export const ACOUSTIC_RATING: RatingKindRow = {
  id: "acoustic",
  label: "Sound transmission class",
  unit: "STC",
  parameterKeys: [ACOUSTIC_RATING_KEY],
  read: (el, elements) => stcClass(valueOf(el, elements, ACOUSTIC_RATING_KEY)),
  format: (v) => `STC ${v}`,
};

export const ARCHITECTURE_RATINGS: readonly RatingKindRow[] = [FIRE_RESISTANCE_RATING, SMOKE_BARRIER_RATING, ACOUSTIC_RATING];
