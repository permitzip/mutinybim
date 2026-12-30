// SPDX-License-Identifier: Apache-2.0
import { checkCfdMeshes, type CheckCfdMeshesSpec } from "../src/airflow/cfd-mesh-check";
const a = { caseId: "A", runId: "a", cells: 100, inletKgS: 2, outletKgS: 2, residuals: { p: 0.001 }, speedMps: { x: 0.25 } };
const b = { ...a, runId: "b", cells: 800 };
const limits: CheckCfdMeshesSpec["limits"] = { residual: 0.01, relativeImbalance: 0.05, speedDeltaMps: 0.05 };
it("distinguishes a stable pair from three separate failures", () => {
  expect(checkCfdMeshes({ limits, runs: [a,b] }).passed).toBe(true);
  const result = checkCfdMeshes({ limits, runs: [a, { ...b, outletKgS: 1.6, residuals: { p: 0.5 }, speedMps: { x: 0.45 } }] });
  expect(result.failures).toHaveLength(3);
  expect(result.runs[1]?.relativeImbalance).toBeCloseTo(0.2);
  expect(result.changes[0]?.maxDeltaMps).toBeCloseTo(0.2);
  expect(() => checkCfdMeshes({ limits, runs: [a,{ ...b, speedMps: { y: 1 } }] })).toThrow();
});
