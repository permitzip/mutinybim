// SPDX-License-Identifier: Apache-2.0
import { derivedIfcGuid, projectNamespace } from "@permitzip/bim-kernel";

/**
 * The GlobalId of a thing in the fabrication 3D model file, from the model and its own Mutiny ID alone. It stays when its
 * size, place, grade or mark changes, and it never is the GlobalId the same member has in the design model's own IFC
 * file: that one is the member as designed, this one is the piece as made, and one reader can hold both files.
 */
export const fabricationGlobalId = (model: string, id: string): string => derivedIfcGuid(projectNamespace(model), `fabrication:${id}`);
export const relationKey = (id: string): string => `relation:${id}`;
