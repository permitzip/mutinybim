// SPDX-License-Identifier: Apache-2.0
import type { BimElement } from "@permitzip/bim-kernel/types";

export const FLOOR_WEIGHT_KEY = "struct.deck_self_weight";

/** The structural load path reads a slab as a deck only when its span is supplied. */
export function isOneWayFloor(element: BimElement): boolean {
  return element.kind === "slab" && element.placement?.kind === "area" && element.placement.spanDirectionDeg !== undefined;
}

/** `yes` or `no`, for a slab the model can't tell is on grade. */
export const SLAB_ON_GRADE_KEY = "struct.slab_on_grade";
/** `yes` on a concrete slab that somebody says is cast on metal deck: one element for both. */
export const SLAB_ON_DECK_KEY = "struct.slab_on_deck";

/** Whether a stored yes-or-no value says yes. */
export const saysYes = (v: unknown): boolean => typeof v === "string" && v.trim().toLowerCase() === "yes";

/** Whether somebody said this concrete slab is cast on metal deck. Read from the slab itself: a type can't say it for every slab. */
export const isSlabOnDeck = (el: BimElement | undefined): boolean => el?.kind === "slab" && saysYes(el.values?.[SLAB_ON_DECK_KEY]);
