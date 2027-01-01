// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHumidity, checkMoistureResponse, humidityDifferences, humiditySensitivity, humiditySummary,
  openingLatentW, reviewHumidity } from "./humidity.mjs";

function envelope() {
  // 25°C, 50% RH at sea level. 0.1 kg/s dry air, supply W = 0.008.
  const humidityRatio = 0.009881;
  return {
    index:0,environment:1,airK:298.15,durationS:60,faces:{wall:{temperatureK:291}},
    hvac:{systemSteps:1,airLoops:[{handlerId:"unit",massFlowKgS:0.1}]},
    humidity:{humidityRatio,relativeHumidityPct:50,pressurePa:101325,outdoorHumidityRatio:0.012,
      openingLatentW:0,internalLatentW:30,mechanicalWaterKgS:0.1*(0.008-humidityRatio),systemSteps:1,
      airLoops:[{handlerId:"unit",dryKg:6,supplyWaterKg:0.048,returnWaterKg:6*humidityRatio}]},
  };
}

test("zone moisture needs reviewed equipment and exterior reservoirs",()=>{
  const unit = envelope().hvac;
  const spec = {withHumidity:true,withAirLoops:true,withModelHVAC:true};
  assert.equal(reviewHumidity({}),undefined);
  assert.match(reviewHumidity(spec,unit),/well-mixed/);
  assert.throws(()=>reviewHumidity(spec,undefined),/model air loops/);
  assert.throws(()=>reviewHumidity(spec,unit,[{adjacency:{kind:"surface"}}]),/exterior/);
});

test("apply signed vapor transport from both bands without double counting mechanical intake",()=>{
  const s = envelope();
  const air = {
    openings:{ports:[{id:"low",intoRoomM3s:0.01,temperatureK:298},{id:"high",intoRoomM3s:-0.01,temperatureK:288}]},
    ventilation:{records:[{id:"s",kind:"supply",massKg:-6},{id:"r",kind:"return",massKg:6},
      {id:"low",kind:"opening",massKg:-0.72},{id:"high",kind:"opening",massKg:0.72}]},
  };
  const actual = openingLatentW(air,s,60);
  assert.ok(Math.abs(actual-0.012*(0.012-0.009881)*2547413.75)<1e-6);
  s.humidity.outdoorHumidityRatio = 0.008;
  assert.ok(openingLatentW(air,s,60)<0);
  assert.equal(openingLatentW({ventilation:{records:air.ventilation.records.slice(0,2)}},s,60),0);
  air.openings.ports[0].temperatureK = 275;
  assert.throws(()=>openingLatentW(air,s,60));
  air.openings.ports[0].temperatureK = 298;
  air.ventilation.records.at(-1).massKg = -0.72;
  assert.throws(()=>openingLatentW(air,s,60),/band/);
  air.ventilation.records.pop();
  assert.throws(()=>openingLatentW(air,s,60),/meter/);
});

test("cross-check humidity, signed loads, individual handler meters and dew point",()=>{
  const s = envelope();
  checkHumidity(s,null);
  checkHumidity({},undefined);
  assert.throws(()=>checkHumidity(s,undefined));
  assert.throws(()=>checkHumidity({},0));
  assert.throws(()=>checkHumidity(s,20));
  const summary = humiditySummary([{envelope:s}]);
  assert.ok(Math.abs(summary.maxDewPointK-287.01)<0.03);
  assert.equal(summary.minRelativeHumidityPct,50);
  assert.equal(summary.maxRelativeHumidityPct,50);
  for (const change of [
    t=>t.faces.wall.temperatureK=285,
    t=>t.solar={windows:[{temperatureK:285}]},
    t=>t.humidity.pressurePa=95000,
    t=>t.humidity.relativeHumidityPct=80,
    t=>t.humidity.humidityRatio=NaN,
    t=>t.humidity.airLoops[0].handlerId="swapped",
    t=>t.humidity.airLoops[0].dryKg=1,
    t=>t.humidity.airLoops[0].supplyWaterKg=0.02,
    t=>t.humidity.systemSteps=2,
  ]) {
    const t = envelope();
    change(t);
    assert.throws(()=>checkHumidity(t,0));
  }
});

test("reject unaccounted vapor storage and changes to individual stream measurements",()=>{
  const a = envelope(), b = envelope();
  checkMoistureResponse(a,b,29);
  assert.equal(humiditySensitivity(a,b),0);
  assert.equal(humiditySensitivity({},{}),0);
  assert.throws(()=>humiditySensitivity(a,{}));
  b.humidity.airLoops[0].returnWaterKg /= 2;
  assert.equal(humiditySensitivity(a,b),1);
  b.humidity.openingLatentW = 100;
  assert.throws(()=>checkMoistureResponse(a,b,29),/storage/);
  b.humidity.systemSteps = 2;
  assert.throws(()=>checkMoistureResponse(a,b,29),/clock/);
});

test("matching replay errors cannot hide missing vapor after three accepted intervals",()=>{
  const previous = [0,1,2].map(index=>({...envelope(),index}));
  const candidate = {...envelope(),index:3};
  // With constant humidity and no aperture the mechanical sink needs
  // an equal internal source. Both trial and predictor can be wrong.
  assert.throws(()=>checkMoistureResponse(candidate,candidate,29,previous),/storage/);
  candidate.humidity.internalLatentW = -candidate.humidity.mechanicalWaterKgS*2547413.75;
  checkMoistureResponse(candidate,candidate,29,previous);
  for (const change of [
    t=>t.durationS=30,
    t=>t.index++,
    t=>t.environment++,
    t=>t.humidity.systemSteps++,
  ]) {
    const history = structuredClone(previous);
    change(history[1]);
    assert.throws(()=>checkMoistureResponse(candidate,candidate,29,history),/clock/);
  }
});

test("a rising humidity ratio follows the issued timestep and the latest three states",()=>{
  const row = index=>{
    const s = {...envelope(),index,durationS:120};
    const h = s.humidity;
    h.humidityRatio += index*0.00005;
    h.airLoops[0].dryKg = 12;
    h.airLoops[0].supplyWaterKg = 12*0.008;
    h.airLoops[0].returnWaterKg = 12*(h.humidityRatio-0.00005);
    h.mechanicalWaterKgS = 0.1*(0.008-h.humidityRatio);
    // A linear ramp has a constant derivative. Independently calculate the
    // dry-air mass and supply the latent power needed to maintain that ramp.
    const kg = 15*101325/(287.042*298.15*(1+1.607858*h.humidityRatio));
    h.internalLatentW = (kg*0.00005/120-h.mechanicalWaterKgS)*2547413.75;
    return s;
  };
  const prior = [0,1,2,3].map(row);
  checkMoistureResponse(row(4),row(4),15,prior);
  prior[3].humidity.humidityRatio -= 0.0001;
  assert.throws(()=>checkMoistureResponse(row(4),row(4),15,prior),/storage/);
});

test("opposing handler moisture changes must not cancel before refinement",()=>{
  const a = envelope();
  const h = a.humidity;
  h.mechanicalWaterKgS = 0;
  h.airLoops = ["a","b"].map(handlerId=>({
    handlerId,dryKg:6,supplyWaterKg:6*h.humidityRatio,returnWaterKg:6*h.humidityRatio,
  }));
  a.hvac.airLoops = h.airLoops.map(({handlerId})=>({handlerId,massFlowKgS:0.1}));
  const b = structuredClone(a);
  b.humidity.airLoops[0].supplyWaterKg += 0.00001;
  b.humidity.airLoops[1].supplyWaterKg -= 0.00001;
  checkHumidity(a,0);
  checkHumidity(b,0);
  assert.equal(humiditySensitivity(a,b),1);
  const issue = humidityDifferences(a,b);
  assert.equal(issue.quantity,"handlerWaterKgS");
  assert.equal(issue.first,0);
  assert.ok(Math.abs(issue.refined-0.00001/60)<1e-15);
  assert.deepEqual(Object.keys(issue).sort(),["first","fraction","quantity","refined"]);
});

test("the signed zone source uses the corrected humidity even if the return still lags",()=>{
  const a = envelope(), b = envelope();
  for (const [s,water] of [[a,-1e-6],[b,1e-6]]) {
    const h = s.humidity, meter = h.airLoops[0];
    // The last return meter implies a positive transfer on both grids.
    meter.returnWaterKg = 0.055;
    meter.supplyWaterKg = h.humidityRatio*meter.dryKg+water*s.durationS;
    h.mechanicalWaterKgS = water;
    checkHumidity(s,0);
  }
  assert.deepEqual(humidityDifferences(a,b),{
    quantity:"mechanicalWaterKgS",first:-1e-6,refined:1e-6,fraction:2,
  });
  a.humidity.mechanicalWaterKgS = (a.humidity.airLoops[0].supplyWaterKg-0.055)/a.durationS;
  assert.throws(()=>checkHumidity(a,0),/mechanical moisture/);
});

test("meter humidity with both openings and clear the aperture latent pulse after closure",
  {skip:!process.env.RUN_ENERGYPLUS || process.env.WM_PROJECT_VERSION!=="14"},async t=>{
    const { installFirstPartyAddOns } = await import("@permitzip/bim-first-party");
    const { fittedFixture } = await import("./mixed-fixture.mjs");
    const { roomSnapshot } = await import("./reviewed-exchange.mjs");
    const { planFromModel } = await import("./room-study-plan.mjs");
    const { replay, solveWindow } = await import("./coupled-window.mjs");
    installFirstPartyAddOns();
    const {model,spaceId,openings} = fittedFixture();
    const study = {withHumidity:true,withSolar:false,withTurbulence:false,start:0,intervals:2};
    const intent = {modelId:model.modelId,revision:model.revision,spaceId,study};
    const plan = await planFromModel(model,intent);
    const room = roomSnapshot(plan,()=>({model,openings}));
    assert.equal(room.spec.withHumidity,true);
    const {faces,airVolumeM3} = room.domainReview;
    const walls = Object.fromEntries(Object.keys(faces).map(key=>[key,0]));
    const pulse = async (power,model=room.epJSON)=>(await replay(model,0,[walls],undefined,undefined,
      undefined,room.liveHVAC,[0],faces,[power])).steps[0];
    for (const override of [
      {ZoneAirHeatBalanceAlgorithm:{method:{algorithm:"EulerMethod"}}},
      {"ZoneCapacitanceMultiplier:ResearchSpecial":{storage:{humidity_capacity_multiplier:2}}},
    ]) {
      await assert.rejects(pulse(0,{...room.epJSON,...override}),/EnergyPlus replay failed/);
    }
    const zero = await pulse(0);
    const replays = await replay(room.epJSON,0,[walls,walls,walls,walls],undefined,undefined,
      undefined,room.liveHVAC,[0,0,0,0],faces,[0,100,0,-100]);
    const last = replays.steps.at(-1);
    checkMoistureResponse(last,last,airVolumeM3,replays.steps.slice(0,3));
    for (const watts of [-100,100]) {
      const trial = await pulse(watts);
      const change = trial.humidity.humidityRatio-zero.humidity.humidityRatio;
      assert.equal(Math.sign(change),Math.sign(watts));
      assert.ok(Math.abs(change)>3e-5 && Math.abs(change)<5e-5);
      assert.ok(Math.abs(trial.internalW-zero.internalW)<1e-6 && Math.abs(trial.airK-zero.airK)<1e-6);
      checkMoistureResponse(zero,trial,airVolumeM3);
    }
    await assert.rejects(replay(room.epJSON,0,[walls],undefined,undefined,
      undefined,room.liveHVAC,undefined,faces,[100]),/EnergyPlus replay failed/);
    const spec = {...room.spec,layers:0,substeps:60,playbackFrames:2};
    const run = await solveWindow({...room,model:room.epJSON,spec});
    assert.equal(run.mode,"two-way",run.reason);
    assert.equal(run.qualified,false);
    const [a,b] = run.steps;
    assert.ok(a.envelope.humidity.openingLatentW>0);
    assert.ok(a.envelope.humidity.humidityRatio>run.parent.steps[0].humidity.humidityRatio);
    assert.equal(b.envelope.humidity.openingLatentW,0);
    assert.ok(b.envelope.humidity.internalLatentW>0);
    for (const s of run.steps) {
      assert.ok(Math.abs(openingLatentW(s.air,s.envelope,s.durationS)-s.envelope.humidity.openingLatentW)<=0.05);
      assert.equal(s.envelope.humidity.airLoops[0].handlerId,s.appliedHVAC.airLoops[0].handlerId);
    }
    const summary = humiditySummary(run.steps);
    t.diagnostic(JSON.stringify({...summary,openingLatentW:run.steps.map(s=>s.envelope.humidity.openingLatentW)}));
    assert.ok(summary.minRelativeHumidityPct>0 && summary.maxRelativeHumidityPct<100);
    assert.ok(summary.maxDewPointK>273 && summary.maxDewPointK<298);
  });
