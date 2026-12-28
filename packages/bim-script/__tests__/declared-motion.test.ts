/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { checks, searchReference, type TierFixture } from "../src";

it("finds the driven motion check and binds the witness to the declared obstacle", async () => {
  expect(searchReference("driven motion", 3).map((hit) => hit.name)).toContain("checks.drivenMotion");
  const fixture: TierFixture = {
    drivers: [{ id: "stroke", unit: "m", range: [0, 1] }],
    joints: [{ id: "slide", kind: "P", parent: -1, at: [0, 0, 0], axis: 0, offset: 0, terms: [{ kind: "direct", driver: 0, factor: 1 }] }],
    bodies: [{ id: "cart", frame: 0, center: [0, 0, 0], half: [0.1, 0.1, 0.1] }],
    obstacles: [{ id: "stop", min: [0.45, -0.1, -0.1], max: [0.55, 0.1, 0.1] }],
    requirements: [], maxDepth: 8, maxLeaves: 128,
  };
  const answer = await checks.drivenMotion(fixture);
  expect(answer.check).toMatchObject({ status: "ok", summary: { verdict: "blocked", contact: { body: "cart", obstacle: "stop" } } });
  const stored = { witness: JSON.parse(JSON.stringify(answer.witness)) };
  expect((await checks.drivenMotion(fixture, stored)).check).toEqual(answer.check);
  expect((await checks.drivenMotion({ ...fixture, obstacles: [{ id: "stop", min: [2, 0, 0], max: [3, 1, 1] }] }, stored)).check)
    .toEqual({ status: "rejected", reason: "stale" });
  expect((await checks.drivenMotion(fixture, { witness: undefined })).check.status).toBe("rejected");
});
