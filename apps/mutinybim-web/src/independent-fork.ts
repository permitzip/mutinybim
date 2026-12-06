// SPDX-License-Identifier: Apache-2.0
import { asRevision, elementValues, withoutPrivateNote, type BimElement, type ModelState } from "@permitzip/bim-kernel";

/** The current public design only. A model's grants, files, branches, history,
 * and receipts live outside this shape and do not enter the fork. */
export function independentFork(source: ModelState, modelId: string): ModelState {
  const elements: Record<string, BimElement> = Object.create(null) as Record<string, BimElement>;
  for (const element of elementValues(source.elements)) {
    elements[element.id] = { ...withoutPrivateNote(element), version: 0, authoredRev: {} };
  }
  return { modelId, revision: asRevision(0), elements, connections: source.connections, settings: source.settings };
}
