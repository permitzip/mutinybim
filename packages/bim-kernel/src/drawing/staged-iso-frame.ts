// SPDX-License-Identifier: Apache-2.0
import { organizationOf, phaseCreatedOf } from "../organization/model";
import type { ModelState } from "../types";
import { elementsAabb, type Aabb3 } from "../view3d";
import { fitIsometricScale, type IsometricCell, type IsometricCropBox } from "./staged-iso";

/** Frame the actual fine-detail print geometry, showing the latest phase any member is built in. */
export function stagedIsoFrame(model: ModelState, memberIds: readonly string[], cell: IsometricCell, options: { readonly paddingMm?: number; readonly scales?: readonly number[] } = {}) {
  const pad = options.paddingMm ?? 300;
  const box = elementsAabb(model, memberIds, { printedDetail: "fine" });
  if (!box) return null;
  const crop: Aabb3 = {
    min: { x: box.min.x - pad, y: box.min.y - pad, z: box.min.z - pad },
    max: { x: box.max.x + pad, y: box.max.y + pad, z: box.max.z + pad },
  };
  const cropBox: IsometricCropBox = {
    center: { x: Math.round((crop.min.x + crop.max.x) / 2), y: Math.round((crop.min.y + crop.max.y) / 2), z: Math.round((crop.min.z + crop.max.z) / 2) },
    halfSize: { x: Math.round((crop.max.x - crop.min.x) / 2), y: Math.round((crop.max.y - crop.min.y) / 2), z: Math.round((crop.max.z - crop.min.z) / 2) },
    rotationDeg: 0,
  };
  // Use the shared isometric scale fitter (allowCustomScale so large assemblies never overflow 1:192).
  const scale = fitIsometricScale(cropBox, cell, {
    ...(options.scales ? { scales: options.scales } : {}),
    widthFill: 0.9,
    heightFill: 0.8,
    allowCustomScale: true,
    maxScale: 100000,
  });
  if (scale === null) return null;

  const org = organizationOf(model);
  let phaseId: string | undefined;
  for (const id of memberIds) {
    const el = model.elements[id];
    if (!el) continue;
    const phase = phaseCreatedOf(org, el);
    const at = org.phaseIndex.get(phase);
    if (at !== undefined && (phaseId === undefined || at > (org.phaseIndex.get(phaseId) ?? -1))) phaseId = phase;
  }

  return {
    cropBox,
    scale,
    center: { x: Math.round(cell.x + cell.width / 2), y: Math.round(cell.y + cell.height / 2) },
    ...(phaseId !== undefined ? { phaseId } : {}),
  };
}
