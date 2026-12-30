// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { solveBox } from "./openfoam.mjs";

const input = { spaceId: "room", originM: [0,0,2], dimensionsM: [4,3,2.5], maxCellM: 0.5, maxCells: 1000, speedMps: 0.15, iterations: 80 };
test("reject oversized jobs before spawning a solver", async () => {
  await assert.rejects(solveBox({ ...input, maxCells: 50001 }), /limits|Foundation/);
});
test("solve a 240-cell whole-face ventilation benchmark", { skip: process.env.WM_PROJECT_VERSION !== "14" }, async () => {
  const result = await solveBox(input);
  assert.deepEqual(result.counts, [8,6,5]);
  assert.equal(result.vectors.length, 240);
  assert.ok(result.initialResiduals.p < 1e-5);
  const expected = input.speedMps * 3 * 2.5;
  for (let x=0; x<8; x++) {
    const flow = result.vectors.reduce((sum,v,i) => sum + (i % 8 === x ? v[0] * 0.25 : 0),0);
    assert.ok(Math.abs(flow - expected) / expected < 0.01);
  }
});
