// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { airLoopFixture, parallelFixture } from "./air-loop-fixture.mjs";
import { planFromModel } from "./room-study-plan.mjs";
import { roomSnapshot } from "./reviewed-exchange.mjs";

installFirstPartyAddOns();
function preview({model,spaceId}) {
  return planFromModel(model,{modelId:model.modelId,revision:model.revision,spaceId});
}

test("auto-select detailed controls and verify both paths without a case file",async ()=>{
  for (const fixture of [airLoopFixture,parallelFixture]) {
    const study = fixture();
    const before = structuredClone(study.model);
    const plan = await preview(study);
    assert.equal(plan.spec.withAirLoops,true);
    assert.equal(plan.spec.withOutdoorAir,true);
    assert.equal(plan.spec.adaptiveTimeStep,true);
    const review = roomSnapshot(plan,()=>({model:study.model}));
    assert.equal(review.hvacReview.airLoops.length,fixture===airLoopFixture ? 1 : 2);
    assert.equal(review.terminals.length,4);
    assert.equal(review.epJSON["ZoneHVAC:IdealLoadsAirSystem"],undefined);
    assert.deepEqual(study.model,before);
  }
});

test("withhold a plan for a disconnected box or opposing branch imbalances",async ()=>{
  const study = airLoopFixture();
  delete study.model.elements.trunk;
  await assert.rejects(preview(study),/HVAC/);
  const crossed = airLoopFixture();
  crossed.model.elements.return.source.port = "supply";
  await assert.rejects(preview(crossed),/HVAC/);
  const parallel = parallelFixture();
  parallel.model.elements.S.values.airflow = 70;
  parallel.model.elements.S2.values.airflow = 50;
  await assert.rejects(preview(parallel),/HVAC/);
});

test("retain all four VAV ports when cutting a recess and a cabinet from the air volume",async ()=>{
  const study = airLoopFixture();
  const e = study.model.elements;
  const outline = e.study.bounds.outline;
  outline.splice(2,1,{x:13000,y:-250},{x:12750,y:-250},{x:12750,y:0});
  const side = e.side0;
  for (let i=0;i<outline.length;i++) {
    const id = "side"+i, start = outline[i], end = outline[(i+1)%outline.length];
    e[id] = {...side,id,start,end,placement:{...side.placement,start,end}};
  }
  const position = {x:11500,y:-1500};
  e.cabinet = {kind:"component",id:"cabinet",version:1,authoredRev:{},partition:side.partition,position,
    placement:{kind:"point",levelId:"l2",offsetMm:0,position,rotationDeg:0},size:{x:500,y:500},
    typeName:"Cabinet",rotationDeg:0,category:"furniture",height:1000};
  const review = roomSnapshot(await preview(study),()=>({model:study.model}));
  assert.ok(Math.abs(review.domainReview.airVolumeM3-22.09375)<1e-7);
  assert.equal(review.hvacReview.airLoops[0].ports.length,4);
  assert.equal(review.hvacReview.airLoops[0].vavId,"VAV");
});
