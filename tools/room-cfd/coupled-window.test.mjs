// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { forecastHeat, solveWindow } from "./coupled-window.mjs";

const spec = {start:0, intervals:2, substeps:60, maxCellM:0.5, layers:0};
const dimensionsM = [3,3,2.5];
const engine = process.env.RUN_ENERGYPLUS && process.env.WM_PROJECT_VERSION === "14";
const room = () => JSON.parse(execFileSync("python3",["-B","-c",
  "from test_energyplus_exchange import room; import json; print(json.dumps(room()))"],
{cwd:fileURLToPath(new URL(".",import.meta.url)),encoding:"utf8",timeout:10000}));

test("check the window before launching either engine", async () => {
  for (const invalid of [{start:-1},{substeps:0},{intervals:49},{maxCellM:NaN}]) {
    await assert.rejects(solveWindow({dimensionsM,spec:{...spec,...invalid}}));
  }
  await assert.rejects(solveWindow({dimensionsM,spec},AbortSignal.abort()),/abort/i);
});

test("both engines advance exactly once per accepted occupied interval", {skip:!engine},async () => {
  const model = room();
  const study = await solveWindow({model,dimensionsM,spec});
  assert.equal(study.mode,"two-way",study.reason);
  assert.equal(study.qualified,false);
  assert.equal(study.steps.length,2);
  for (const [i,{durationS,air,envelope,history}] of study.steps.entries()) {
    assert.equal(air.start,60*i);
    assert.equal(air.end,60*(i+1));
    assert.equal(envelope.index,i);
    assert.ok(Math.abs(envelope.internalW-60) < 1e-6);
    assert.notEqual(study.parent.steps[i].airK,envelope.airK);
    assert.ok(history.length >= 2 && history.at(-1).deltaK <= 0.005);
    assert.ok(history.at(-1).deltaW <= 0.05);
    assert.ok(Math.abs(air.residualJ) < 5);
    for (const [p,f] of Object.entries(envelope.faces)) {
      assert.equal(f.coefficient,0);
      assert.ok(Math.abs(f.toSolidW*durationS + air.energyJ[p]) < 1e-6);
      assert.ok(Math.abs(f.toAirW+f.toSolidW) < 1e-6);
    }
  }
  const fallback = await solveWindow({model,dimensionsM,spec:{...spec,maxCellM:0.001}});
  assert.equal(fallback.mode,"one-way");
  assert.deepEqual(fallback.parent,study.parent);
  assert.equal(fallback.steps,undefined);
  await assert.rejects(solveWindow({model,spec,dimensionsM:[3,3,4]}),/dimensions/);
});

test("forecast signed wall and return heat without advancing the accepted state",()=>{
  const row = (index,q,returnW)=>({index,faces:{wall:{id:"surface",areaM2:4,toAirW:q}},returnW});
  const accepted = [row(4,20,-5),row(5,23,-7)];
  const seed = [row(4,19,-5),row(5,21,-6),row(6,22,-7)].map(envelope=>({envelope}));
  const before = structuredClone({accepted,seed});
  assert.equal(forecastHeat(accepted.slice(1)),undefined);
  assert.deepEqual(forecastHeat(accepted),{walls:{wall:26},returnW:-9});
  // Each grid has its own past. Borrow only the difference between minutes.
  assert.deepEqual(forecastHeat(accepted,undefined,seed),{walls:{wall:24},returnW:-8});
  assert.deepEqual({accepted,seed},before);
  for (const active of [0,1,2]) {
    const schedule = [0,1,2].map(i=>({fraction:i===active ? 0.1 : 0}));
    assert.equal(forecastHeat(accepted,[{schedule}],seed),undefined);
  }
  assert.deepEqual(forecastHeat([row(4,-2,-30),row(5,3,-1)]),{walls:{wall:3},returnW:-1});
  seed[2].envelope.faces.wall.areaM2++;
  assert.throws(()=>forecastHeat(accepted,undefined,seed),/face changed/);
  seed[2].envelope.index++;
  assert.throws(()=>forecastHeat(accepted,undefined,seed),/clocks/);
});
