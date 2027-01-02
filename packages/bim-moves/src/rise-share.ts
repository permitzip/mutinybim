// SPDX-License-Identifier: Apache-2.0
import type { ModelState } from "@permitzip/bim-kernel";
import { axisOf } from "./moves";

/** How much a part rises for each millimetre along this line of its own. Below 0 it goes down. Null when that can't be read. */
export function riseShare(model: Pick<ModelState, "elements">, partId: string, localAxis: Parameters<typeof axisOf>[1]): number | null {
  const part = model.elements[partId];
  return part?.kind === "part" ? axisOf(part, localAxis)?.z ?? null : null;
}
