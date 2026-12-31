// SPDX-License-Identifier: Apache-2.0
import { levelCandidates, ownLevelId } from "../fields/providers/level-room";
import type { BimElement } from "../types";

/** Walk starts and floor plans must agree on which storey carries a footprint.
 * Placement wins over the partition. Only use a linked spelling when the
 * existing level index gives one match (Level -1 and Level 1 can look alike). */
export function walkLevelRef(
  elements: Readonly<Record<string, BimElement>>,
  levels: ReadonlyMap<string, unknown>,
  el: BimElement,
): string | undefined {
  const id = ownLevelId(el);
  if (id && levels.has(id)) return id;
  const ref = el.kind === "space" ? el.levelId ?? el.partition?.level : el.partition?.level;
  if (!ref || levels.has(ref)) return ref;
  const matches = levelCandidates(elements, ref);
  return matches.length === 1 ? matches[0]?.id : ref;
}
