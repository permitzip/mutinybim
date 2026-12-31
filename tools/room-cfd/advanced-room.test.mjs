// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import {test} from "node:test";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { runScript,sliceModel } from "@permitzip/bim-script";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import study from "../../packages/bim-script/examples/room-study.ts";
import {roomStudyIntent} from "../../packages/bim-editor/src/editor/ventilation/room-study-plan.ts";
import { fittedFixture } from "./mixed-fixture.mjs";
import { roomSnapshot,reviewedExchange,roomConverged,refinementIssue } from "./reviewed-exchange.mjs";
import { planFromModel } from "./room-study-plan.mjs";
import { solveWindow } from "./coupled-window.mjs";
import { humiditySummary } from "./humidity.mjs";
import { solarSummary } from "./solar.mjs";

installFirstPartyAddOns();

function morning(intervals=3,openDoor=true) {
  const {model,spaceId,openings} = fittedFixture();
  const window = {start:330,intervals,withTurbulence:true,withHumidity:true,withSolar:true};
  const intent = {modelId:model.modelId,revision:model.revision,spaceId,study:window};
  for (const opening of openings) {
    const [open,closed] = opening.schedule;
    opening.schedule = Array.from({length:intervals},(_,i)=>openDoor && opening.elementId==="door" && i===0 ? open : closed);
  }
  return {intent,model,openings,current:()=>({model,openings})};
}

test("agent and trusted worker agree on a long window without dropping minutes or editing BIM",async ()=>{
  const {intent,model,openings,current} = morning(48);
  const before = JSON.stringify(model);
  const result = await runScript(study,{slice:sliceModel(model,study.manifest.reads,[],SERVER_FEATURES),
    values:{spaceId:intent.spaceId,...intent.study},scriptHash:"sha256:room-study"});
  assert.equal(result.batches.length,0);
  const {editorFragment,plan} = result.report[0].value;
  assert.deepEqual(roomStudyIntent(editorFragment),intent);
  assert.deepEqual(await planFromModel(model,intent),plan);
  assert.ok(plan.spec.playbackFrames<4 && plan.spec.playbackFrames>=1);
  const a = roomSnapshot(plan,current);
  const b = roomSnapshot(plan,current,true);
  assert.equal(a.protocol.minutes,30);
  assert.equal(b.protocol.minutes,725);
  assert.equal(a.playback.frames,48*plan.spec.playbackFrames);
  assert.ok(a.playback.samples<=500000);
  assert.equal(a.solar.windowCount,1);
  assert.match(a.humidity,/well-mixed/i);
  assert.equal(a.turbulence.model,"realizableKE");
  assert.notEqual(a.fingerprint,b.fingerprint);
  const decline = reviewedExchange(plan,{current,extended:true,review:()=>a.fingerprint});
  assert.equal((await decline.done).status,"declined");
  for (const changed of [{start:1350},{withSolar:false},{withHumidity:false},{withTurbulence:false}]) {
    const next = await planFromModel(model,{...intent,study:{...intent.study,...changed}});
    assert.notEqual(roomSnapshot(next,current).fingerprint,a.fingerprint);
  }
  assert.equal(JSON.stringify(model),before);
  openings[0].schedule.pop();
  assert.throws(()=>roomSnapshot(plan,current));
});

test("bound the physical request before preflight and prevent profile or solver injection",async ()=>{
  const {intent,model} = morning();
  for (const patch of [{intervals:49},{start:1438},{intervals:1.5},{withSolar:"yes"},{extended:true},{substeps:1},{approval:"ok"}]) {
    const data = {...intent,study:{...intent.study,...patch}};
    assert.equal(roomStudyIntent("#room-study="+encodeURIComponent(JSON.stringify(data))),null);
    await assert.rejects(planFromModel(model,data));
  }
});

test("turbulence, moisture and glazing errors independently prevent numerical qualification",()=>{
  for (const name of ["turbulenceFraction","humidityFraction","solarFraction"]) {
    const ok = {temperatureK:0.02,heatFraction:0.01};
    const evidence = {mesh:[ok],time:[ok],airDifferenceK:0.1};
    assert.ok(roomConverged(evidence));
    assert.equal(roomConverged({...evidence,mesh:[{...ok,[name]:0.151}]}),false);
    const late = {...evidence,time:[{...ok,[name]:0.051}]};
    assert.equal(roomConverged(late),false);
    assert.deepEqual(refinementIssue(late),{metric:name,axis:"time",interval:1,value:0.051});
  }
});

test("real three-minute morning transient with live HVAC, RANS, water balance and a sunlit pane",
  {skip:process.env.RUN_ENERGYPLUS!=="1" || process.env.WM_PROJECT_VERSION!=="14"},async t=>{
    const {model,intent,current} = morning();
    const plan = await planFromModel(model,intent);
    const receipt = roomSnapshot(plan,current);
    // An independent core-grid integration check. Never label this a qualified field.
    const spec = {...receipt.spec,layers:0,substeps:60,playbackFrames:2};
    const run = await solveWindow({...receipt,model:receipt.epJSON,spec,captureFrames:2});
    assert.equal(run.mode,"two-way",run.reason);
    assert.equal(run.qualified,false);
    assert.deepEqual(run.steps.map(s=>s.envelope.index),[330,331,332]);
    assert.deepEqual(run.fields.frames.map(f=>f.endS),[30,60,90,120,150,180]);
    const rh = humiditySummary(run.steps), solar = solarSummary(run.steps);
    assert.ok(solar.peakTransmittedW>0 && solar.transmittedJ>0);
    assert.ok(rh.minRelativeHumidityPct>0 && rh.maxRelativeHumidityPct<100);
    assert.notEqual(run.steps[0].envelope.humidity.openingLatentW,0);
    assert.equal(run.steps[2].envelope.humidity.openingLatentW,0);
    for (const s of run.steps) {
      assert.equal(s.air.turbulence.model,"realizableKE");
      assert.ok(s.air.maxCo<=0.5 && s.air.turbulence.meanKineticM2s2>0);
    }
    t.diagnostic(JSON.stringify({rh,solar}));
  });

async function daylightReview(t,openDoor) {
  const {model,intent,current} = morning(1,openDoor);
  const plan = await planFromModel(model,intent);
  const job = reviewedExchange(plan,{current,review:receipt=>{
    assert.equal(receipt.solar.windowCount,1);
    assert.equal(receipt.turbulence.model,"realizableKE");
    assert.match(receipt.humidity,/well-mixed/);
    return receipt.fingerprint;
  }});
  const record = await job.done;
  assert.equal(record.status,"complete",record.reason);
  const result = record.result;
  t.diagnostic(JSON.stringify({diagnostics:result.diagnostics,limit:result.timeStep}));
  return {record,result,model};
}

test("independent references and both refinements qualify the closed-door daylight control",
  {skip:process.env.RUN_ADVANCED_QUALIFICATION!=="1"},async t=>{
    const {model,record,result} = await daylightReview(t,false);
    assert.equal(result.qualified,true,result.reason);
    assert.equal(result.mode,"two-way");
    assert.ok(roomConverged(result.diagnostics));
    assert.ok(result.diagnostics.jetReference);
    const {viewerFile} = await import("./room-review.mjs");
    const {playback} = JSON.parse(viewerFile(record,model));
    assert.deepEqual(playback.frames.map(f=>f.endS),[15,30,45,60]);
    const humidity = humiditySummary(result.steps), solar = solarSummary(result.steps);
    assert.ok(humidity.maxRelativeHumidityPct>0 && humidity.maxRelativeHumidityPct<100);
    assert.ok(solar.transmittedJ>0);
    t.diagnostic(JSON.stringify({humidity,solar}));
  });

test("independent references and both refinements withhold a mesh-sensitive open-door daylight field",
  {skip:process.env.RUN_ADVANCED_QUALIFICATION!=="1"},async t=>{
    const {model,record,result} = await daylightReview(t,true);
    assert.equal(result.failureCode,"refinement",result.reason);
    assert.equal(result.qualified,false);
    assert.equal(result.mode,"one-way");
    assert.equal(result.playback,undefined);
    assert.ok(!roomConverged(result.diagnostics));
    assert.ok(result.diagnostics.jetReference);
    const issue = refinementIssue(result.diagnostics);
    assert.equal(issue.metric,"terminalFraction");
    assert.equal(issue.axis,"mesh");
    assert.ok(issue.value>0.15);
    const {viewerFile} = await import("./room-review.mjs");
    assert.throws(()=>viewerFile(record,model),/qualified two-way/);
  });

test("EnergyPlus reports each of 48 consecutive minutes on the same approved day",
  {skip:process.env.RUN_ENERGYPLUS!=="1"},async ()=>{
    const {intent,model,current} = morning(48);
    intent.study.start = 0;
    const receipt = roomSnapshot(await planFromModel(model,intent),current,true);
    const {replay} = await import("./coupled-window.mjs");
    const native = Array(48).fill(null);
    const run = await replay(receipt.epJSON,0,native,undefined,AbortSignal.timeout(60000),
      undefined,receipt.liveHVAC,native,receipt.domainReview.faces,native,true);
    assert.deepEqual(run.steps.map(s=>s.index),native.map((_,i)=>i));
    for (const step of run.steps) {
      assert.equal(step.durationS,60);
      assert.equal(step.solar.windows.length,1);
      assert.equal(step.humidity.openingLatentW,0);
    }
  });

test("withhold a longer study when native VAV flow departs from the branch sum",
  {skip:process.env.RUN_ENERGYPLUS!=="1"},async ()=>{
    const {intent,model,current} = morning(12);
    const receipt = roomSnapshot(await planFromModel(model,intent),current,true);
    const run = await solveWindow({...receipt,model:receipt.epJSON});
    assert.equal(run.mode,"one-way");
    assert.equal(run.failureCode,"air-loop-balance");
    assert.equal(run.qualified,false);
    assert.equal(run.fields,undefined);
  });
