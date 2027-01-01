// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewedJob } from "./reviewed-exchange.mjs";
import { compareRoomObservations, pairedErrors } from "./room-observations.mjs";

// Synthetic arithmetic and protocol controls only. These are not field evidence.
function fixture() {
  const snapshot = {fingerprint:"private",spec:{start:240,intervals:2},originM:[5,-8,1],
    occupied:[{id:"unmeasured",localM:[1,1,1]},{id:"probe",localM:[1,2,1]}]};
  const steps = [0,1].map(i=>({
    durationS:60,
    air:{start:60*i,end:60*(i+1),occupied:[
      {id:"probe",positionM:[6,-6,2],centreM:[6,-6,2.125],airK:295+i,speedMps:i/2},
    ]},
    envelope:{index:240+i,humidity:{relativeHumidityPct:50+i}},
  }));
  const result = {qualified:true,mode:"two-way",steps};
  const data = {startMinute:240,probes:[{localM:[1,2,1],uncertaintyK:1,uncertaintyMps:0.1,
    readings:[{endS:60,airK:296,speedMps:0},{endS:120,airK:293,speedMps:0.25}]}],
    zoneHumidity:{uncertaintyPct:2,readings:[{endS:60,relativeHumidityPct:48},{endS:120,relativeHumidityPct:53}]}};
  return {snapshot,result,data};
}

test("compare measured positions and interval endpoints without leaking identifiers",async ()=>{
  const {snapshot,result,data} = fixture();
  const before = structuredClone({snapshot,result,data});
  const current = ()=>snapshot;
  const job = reviewedJob(current,receipt=>receipt.fingerprint,()=>result,new AbortController().signal);
  await job.done;
  const report = compareRoomObservations(job,current,data);
  assert.deepEqual(report,{unmeasuredProbes:1,probes:[{
    cellOffsetM:0.125,
    airK:{count:2,bias:1,mae:2,rmse:Math.sqrt(5),peak:3,uncertainty:1,outside:1},
    speedMps:{count:2,bias:0.125,mae:0.125,rmse:Math.sqrt(0.03125),peak:0.25,uncertainty:0.1,outside:1},
  }],zoneRelativeHumidityPct:{count:2,bias:0,mae:2,rmse:2,peak:2,uncertainty:2,outside:0}});
  assert.deepEqual({snapshot,result,data},before);
  const rounded = structuredClone(data);
  rounded.probes[0].localM[0] += 1e-7;
  assert.deepEqual(compareRoomObservations(job,current,rounded),report);
  snapshot.fingerprint = "changed";
  assert.throws(()=>compareRoomObservations(job,current,data),/current qualified/);
});

test("refuse stale, unpaired, shifted, ambiguous and incomplete comparisons",()=>{
  for (const change of [
    f=>f.result.qualified=false, f=>f.result.mode="one-way", f=>f.result.steps.pop(),
    f=>f.snapshot.fingerprint="changed", f=>f.data.startMinute++,
    f=>f.result.steps[1].air.start++, f=>f.result.steps[0].envelope.index++,
    f=>f.result.steps[1].air.occupied[0].positionM[2]++,
    f=>f.result.steps[1].air.occupied[0].positionM[0]+=1e-7,
    f=>f.result.steps[1].air.occupied[0].positionM.push(0),
    f=>f.result.steps[1].air.occupied.push({...f.result.steps[1].air.occupied[0],airK:305}),
    f=>f.snapshot.occupied.push({id:"near",localM:[1,2,1.0000001]}),
    f=>f.data.probes.push(f.data.probes[0]), f=>f.data.probes[0].localM[1]+=0.01,
    f=>f.data.probes[0].readings.pop(), f=>f.data.probes[0].readings[0].endS=120,
    f=>f.data.probes[0].readings[0].speedMps=-1, f=>f.data.probes[0].uncertaintyK=0,
    f=>f.data.probes[0].readings[0].airK=NaN, f=>f.data.zoneHumidity.readings[0].relativeHumidityPct=101,
    f=>delete f.result.steps[0].envelope.humidity, f=>f.data.zoneHumidity.readings.reverse(),
    f=>f.data.unsupported="extra",
  ]) {
    const f = fixture();
    const job = {read:()=>({status:"complete",fingerprint:"private",result:f.result})};
    change(f);
    assert.throws(()=>compareRoomObservations(job,()=>f.snapshot,f.data));
  }
});

test("paired errors preserve signed flow, reject missing channels and never report overflow",()=>{
  const report = pairedErrors([-1,1],[0,0],0.05);
  assert.equal(report.bias,0);
  assert.equal(report.rmse,1);
  assert.equal(report.outside,2);
  assert.deepEqual(pairedErrors([-1,1],[0,0]),{count:2,bias:0,mae:1,rmse:1,peak:1});
  for (const args of [[[],[],1],[[1],[],1],[[1],[null],1],[[1],[0],Infinity],[[1e250],[0],1]]) {
    assert.throws(()=>pairedErrors(...args));
  }
});

test("instrument bounds include both decimal endpoints without hiding real excursions",()=>{
  const report = pairedErrors([295.1,294.9,295.100001,294.899999],[295,295,295,295],0.1);
  assert.equal(report.outside,2);
  assert.equal(pairedErrors([0.3,0.300000001],[0.2,0.2],0.1).outside,1);
});
