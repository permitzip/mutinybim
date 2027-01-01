// SPDX-License-Identifier: Apache-2.0
import { readDeckPages, type WalkDeck, type WalkDeckOptions } from "./blocks/walk-deck";
import { commandSchema, executeCommand } from "./commands";
import type { ModelState } from "./types";

/** A what-if result is still identified by its original revision. No transaction or write. */
export function walkDeck(model: ModelState, options: WalkDeckOptions = {}): WalkDeck {
  const { occupancy } = options;
  if (!occupancy) return readDeckPages(model, options);
  const { spaceId, people } = occupancy;
  const space = model.elements[spaceId];
  if (space?.kind !== "space" || !Number.isSafeInteger(people) || people < 0) {
    throw new Error("Choose an existing space and a whole number of people, zero or more.");
  }
  const command = commandSchema.safeParse({ type: "edit_space", spaceId, occupants: people });
  if (!command.success) throw new Error("The room cannot use that headcount.");
  const preview = executeCommand(model, command.data);
  if (!preview.ok) throw new Error(preview.error.message);
  const deck = readDeckPages(preview.model, options);
  const { slide } = deck;
  if (!slide) return deck;
  if (preview.model.elements[slide.id]?.kind !== "drawing_item") throw new Error("Choose a live sheet report to preview.");
  return { ...deck, slide: { ...slide, title: "What if · " + slide.title,
    source: space.number + " " + space.name + " · " + people + " people · " + slide.source } };
}
