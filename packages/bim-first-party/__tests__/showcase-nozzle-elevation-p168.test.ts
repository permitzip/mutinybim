/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/** Showcase P-168 (#448): leaders that end above their nozzles, each joined by a drop on its last leg. */
import { validateModel, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { NOZZLE_ELEVATION_SHOWCASE, showcaseNozzleElevationRows } from "../src/seed/showcase-nozzle-elevation";

const model: ModelState = createShowcaseDemoModel("showcase-p168");

it("reads each leader's height, bends and join back from the model", () => {
  expect(showcaseNozzleElevationRows(model)).toEqual([
    { mark: "DN-4", leader: '46.7"', nozzle: '11.8"', bends: "2 at 90°", joined: "Yes" },
    { mark: "DN-5", leader: '34.9"', nozzle: '11.8"', bends: "2 at 45°", joined: "Yes" },
  ]);
  const ours = (id: string) => NOZZLE_ELEVATION_SHOWCASE.some((n) => id.startsWith(n.id));
  expect(validateModel(model).filter((i) => i.elementIds.some(ours))).toEqual([]);
});
