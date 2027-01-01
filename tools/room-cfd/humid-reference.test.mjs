// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewHumidity, roomSpecificHeat } from "./humidity.mjs";

function parent(humidityRatio) {
  const humidity = {humidityRatio,relativeHumidityPct:50,pressurePa:101325,outdoorHumidityRatio:0.008,
    openingLatentW:0,internalLatentW:0,mechanicalWaterKgS:0,systemSteps:1,
    airLoops:[{handlerId:"supply",dryKg:0,supplyWaterKg:0,returnWaterKg:0}]};
  return {steps:[{humidity},{humidity:{...humidity,humidityRatio:0.015}}]};
}

test("keep dry studies independent and reject missing or mismatched humidity evidence",()=>{
  const dry = {steps:[{}]};
  assert.equal(roomSpecificHeat(dry,false),1005);
  assert.equal(roomSpecificHeat(undefined,undefined),1005);
  assert.throws(()=>roomSpecificHeat(parent(0.013),false),/humidity/);
  for (const invalid of [undefined,dry,{steps:[]},{steps:[{humidity:{humidityRatio:0.013}}]},
    parent(0),parent(-0.1),parent(0.21),parent(NaN),parent(Infinity)]) {
    assert.throws(()=>roomSpecificHeat(invalid,true),/humidity/);
  }
});

test("match EnergyPlus 26.1 PsyCpAirFnW at the first native endpoint, including very dry air",()=>{
  // Independently evaluated with the EnergyPlus psychrometrics API.
  for (const w of [5e-6,1e-5]) assert.equal(roomSpecificHeat(parent(w),true),1004.8585895);
  assert.equal(roomSpecificHeat(parent(0.013),true),1029.00635);
});

test("interleave two humid runs and a dry run without sharing a reference",async ()=>{
  const runs = [parent(0.013),parent(0.001),{steps:[{}]}];
  const before = structuredClone(runs);
  const pairs = await Promise.all(runs.map(async (run,i)=>{
    const first = roomSpecificHeat(run,i!==2);
    await Promise.resolve();
    return [first,roomSpecificHeat(run,i!==2)];
  }));
  for (const [i,[first,again]] of pairs.entries()) {
    assert.equal(first,again);
    assert.ok(Math.abs(first-[1029.00635,1006.69895,1005][i])<1e-10);
  }
  assert.deepEqual(runs,before);
});

test("show the fixed specific heat assumption only for detailed humid studies",()=>{
  const spec = {withModelHVAC:true,withAirLoops:true};
  const live = {airLoops:[{}]};
  assert.equal(reviewHumidity(spec,live),undefined);
  assert.match(reviewHumidity({...spec,withHumidity:true},live),/specific heat.*all intervals and grids.*first native EnergyPlus interval/);
  assert.throws(()=>reviewHumidity({...spec,withHumidity:true}),/air loops/);
});
