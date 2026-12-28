/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { checks, searchReference, type HeldTrackInput, type LoadHandoverInput, type TierFixture } from "../src";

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

it("finds heldTrack and rejects a stale receipt", async () => {
  expect(searchReference("checks.heldTrack", 3).map((hit) => hit.name)).toContain("checks.heldTrack");
  const input: HeldTrackInput = {
    range: [0, 1], radiusMm: 40, pinRadiusMm: 5, slotHalfLengthMm: 50, slotHalfWidthMm: 6,
    strokeMm: [-1, 41], preloadN: 12, rateNPerMm: 0.2, maxReturnTorqueNm: 0.7, maxDepth: 8,
  };
  const result = await checks.heldTrack(input);
  expect(result.check).toMatchObject({ ok: true, verdict: "met" });
  expect((await checks.heldTrack({ ...input, radiusMm: 50 }, { witness: result.witness })).check).toEqual({ ok: false, reason: "stale" });
});

it("finds loadedHandover and rejects a stale receipt", async () => {
  expect(searchReference("checks.loadedHandover", 3).map((hit) => hit.name)).toContain("checks.loadedHandover");
  const input: LoadHandoverInput = {
    domain: [0, 2], loadN: [100, 100],
    holders: [{ id: "forks", engages: [0, 0], releases: [2, 2], capacityN: [100, 100] }],
  };
  const result = await checks.loadedHandover(input);
  expect(result.check).toMatchObject({ accepted: true, verdict: "met" });
  expect((await checks.loadedHandover({ ...input, loadN: [110, 110] }, { witness: result.witness })).check).toMatchObject({ accepted: false });
});

it("rejects a loadedHandover replay getter without letting it change the load", async () => {
  const input = {
    domain: [0, 2], loadN: [100, 100],
    holders: [{ id: "forks", engages: [0, 0], releases: [2, 2], capacityN: [100, 100] }],
  } satisfies LoadHandoverInput;
  const heavy = { ...input, loadN: [200, 200] } satisfies LoadHandoverInput;
  const short = await checks.loadedHandover(heavy);
  expect(short.check).toMatchObject({ accepted: true, verdict: "short", stop: "drop" });
  expect(await checks.loadedHandover(heavy, { witness: short.witness })).toEqual(short);

  const replay = {
    get witness() {
      input.loadN = heavy.loadN;
      return short.witness;
    },
  };
  expect(await checks.loadedHandover(input, replay)).toEqual({ witness: null, check: { accepted: false, reason: "shape" } });
  expect(input.loadN).toEqual([100, 100]);
});
