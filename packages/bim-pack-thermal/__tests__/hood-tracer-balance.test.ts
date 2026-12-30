// SPDX-License-Identifier: Apache-2.0
import { hoodTracerBalance, type HoodTracerBalanceSpec } from "../src/gains/hood-tracer-balance";

const trial: HoodTracerBalanceSpec = {
  hoodId: "H", applianceId: "A", interval: "peak", durationS: 60, source: "fixture", basis: "gross_tracer",
  emittedG: 100, capturedG: 80, escapedG: 12, initialG: 0, finalG: 8, toleranceG: 1,
};

it("keeps stored tracer separate from escaped tracer and respects the closure tolerance", () => {
  expect(hoodTracerBalance(trial)).toMatchObject({ captureFraction: 0.8, residualG: 0, accumulationG: 8 });
  expect(hoodTracerBalance({ ...trial, escapedG: 11 }).balanced).toBe(true);
  expect(hoodTracerBalance({ ...trial, escapedG: 10 })).toMatchObject({ balanced: false, captureFraction: null });
});

it("withholds attribution when old tracer leaves or measurement exceeds release", () => {
  expect(hoodTracerBalance({ ...trial, initialG: 12, escapedG: 24 })).toMatchObject({
    accumulationG: -4, balanced: true, captureFraction: null,
  });
  expect(hoodTracerBalance({ ...trial, capturedG: 101, escapedG: 0, finalG: 0 }).captureFraction).toBeNull();
});

it("refuses net kitchen loads, invalid mass, empty tests and nonfinite arithmetic", () => {
  expect(() => hoodTracerBalance({ ...trial, basis: "net_heat" } as unknown as HoodTracerBalanceSpec)).toThrow(/gross/);
  for (const change of [{ capturedG: -1 }, { initialG: NaN }, { durationS: 0 }, { emittedG: 0 }, { source: "" },
    { toleranceG: 100 }, { capturedG: Number.MAX_VALUE, escapedG: Number.MAX_VALUE }]) {
    expect(() => hoodTracerBalance({ ...trial, ...change })).toThrow();
  }
});
