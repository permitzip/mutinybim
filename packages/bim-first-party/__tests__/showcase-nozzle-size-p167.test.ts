/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/** Showcase P-167 (#447): two overflow nozzles of one type, each joined to a leader its own size. */
import { validateModel, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { NOZZLE_SIZE_SHOWCASE, showcaseNozzleSizeRows } from "../src/seed/showcase-nozzle-size";

const model: ModelState = createShowcaseDemoModel("showcase-p167");

it("reads each nozzle's port, projection and leader back from the model", () => {
  expect(showcaseNozzleSizeRows(model)).toEqual([
    { mark: "DN-2", type: '4"', port: '4"', projection: '4"', joined: '4"' },
    { mark: "DN-3", type: '4"', port: '5"', projection: '8"', joined: '5"' },
  ]);
  const ids = new Set<string>(NOZZLE_SIZE_SHOWCASE.map((n) => n.id));
  expect(validateModel(model).filter((i) => i.elementIds.some((id) => ids.has(id)))).toEqual([]);
});
