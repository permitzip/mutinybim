// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { examineExchange } from "./surface-exchange.mjs";
const spec = { stepId: "s1", iterations: 30, relaxation: 0.5, toleranceK: 1e-5, toleranceW: 1e-4, maxResidualW: 1e-6,
  timeoutMs: 2000, surfaces: [{ id: "wall", areaM2: 2, temperatureK: 310 }] };
// Analytic two-resistance fixture. q = 2(T - 290), T = 310 - q/2.
const trialAir = async ({stepId,surfaces}) => ({ stepId, advanced: false,
  surfaces: [{ id: "wall", faces: [0.5,1.5].map(areaM2 => ({ areaM2, toAirWm2: surfaces[0].temperatureK - 290 })) }] });
const trialEnvelope = async ({stepId,replaceConvection}) => ({ stepId, advanced: false, surfaces: [
  { id: "wall", replaced: true, appliedToSolidW: replaceConvection[0].toSolidW, temperatureK: 310 + replaceConvection[0].toSolidW / 2 },
] });
test("solves the heated face interface without claiming qualification", async () => {
  const r = await examineExchange(spec,{ trialAir,trialEnvelope });
  assert.deepEqual(r.surfaces,[{ id: "wall", temperatureK: 300, toAirW: 20 }]);
  assert.equal(r.qualified,false);
});
test("reverts on missing hooks, inconsistent geometry, timeout or oscillation", async () => {
  assert.equal((await examineExchange(spec,{})).mode,"one-way");
  assert.equal((await examineExchange({ ...spec, relaxation: 1 },{ trialAir,trialEnvelope })).mode,"one-way");
  assert.match((await examineExchange({ ...spec, surfaces: [{ ...spec.surfaces[0],areaM2: 3 }] },{ trialAir,trialEnvelope })).reason,/area/);
  assert.match((await examineExchange({ ...spec, timeoutMs: 10 },{ trialAir: () => new Promise(() => {}),trialEnvelope })).reason,/timed out/);
});
