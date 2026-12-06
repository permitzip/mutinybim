// SPDX-License-Identifier: Apache-2.0
import { projectModelForAudience, type ModelState } from "@permitzip/bim-kernel";

/** Issue files can leave the model's audience. Project the saved state without
 * changing its identity, geometry, public notes or revision. Uses the kernel's
 * one audience projection, so every governed record kind and both note shapes
 * (legacy `privateNote`, party-scoped `privateNotes`) are withheld. */
export function shareableIssueModel(model: ModelState): ModelState {
  return projectModelForAudience(model);
}
