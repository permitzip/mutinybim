// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, withoutPrivateNote, type BimElement, type ModelState } from "@permitzip/bim-kernel";

/** Issue files can leave the model's audience. Project the saved state without
 * changing its identity, geometry, public notes or revision. */
export function shareableIssueModel(model: ModelState): ModelState {
  let replacements: Record<string, BimElement> | undefined;
  for (const kind of ["determination", "rule", "requirement_state"] as const) {
    for (const element of elementsOfKind(model.elements, kind)) {
      const shared = withoutPrivateNote(element);
      if (shared !== element) (replacements ??= Object.create(null) as Record<string, BimElement>)[element.id] = shared;
    }
  }
  return replacements ? { ...model, elements: { ...model.elements, ...replacements } } : model;
}
