import { networkOf } from "./network";
import type { ElementId, ModelState } from "./types";

export { downstreamEndsOf, upstreamEndOf } from "./network";

/** Parents from the immediate host to the root. A cycle has no upstream path. */
export function upstreamPath(model: ModelState, id: ElementId): readonly ElementId[] | null {
  const index = networkOf(model);
  const seen = new Set<ElementId>([id]);
  const path: ElementId[] = [];
  for (let up = index.parent(id); up; up = index.parent(up)) {
    if (seen.has(up)) return null;
    seen.add(up);
    path.push(up);
  }
  return path;
}

export function downstreamOf(model: ModelState, id: ElementId): ElementId[] {
  if (!model.elements[id]) return [];
  return [...networkOf(model).children(id)];
}

/** Network elements not reachable from any tree root (a kind row says which kinds start a tree). */
export function findDisconnected(model: ModelState): ElementId[] {
  return [...networkOf(model).disconnected()];
}
