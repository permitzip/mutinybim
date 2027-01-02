// SPDX-License-Identifier: Apache-2.0
// Expensive native qualification on a disposable model, never a production approval.
import assert from "node:assert/strict";
import { test } from "node:test";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { fittedFixture } from "./mixed-fixture.mjs";
import { reviewedExchange, roomConverged, roomSnapshot } from "./reviewed-exchange.mjs";
import { domainFaces } from "./domain-faces.mjs";
import { fittedGrid } from "./thermal-foam.mjs";
import { viewerFile } from "./room-review.mjs";
import { planFromModel } from "./room-study-plan.mjs";

test("review and write the same resolved terminal plates on both turbulent wall grids",async ()=>{
  installFirstPartyAddOns();
  const {model,spaceId,openings} = fittedFixture();
  const study = {withTurbulence:true,withHumidity:true,withSolar:false,start:330,intervals:2};
  const plan = await planFromModel(model,{modelId:model.modelId,revision:model.revision,spaceId,study});
  const current = ()=>({model,openings});
  // Two distinct half-metre spans per plan axis. Each pair of aligned
  // terminals shares one split, and the vertical core stays at five cells.
  assert.deepEqual(plan.counts,[22,21,17]);
  assert.equal(plan.cells,22*21*17);
  assert.throws(()=>roomSnapshot({...plan,counts:[20,19,17],cells:6460},current),/Rebuild the room plan/);
  const r = roomSnapshot(plan,current);
  assert.equal(r.timeControl.initialBaseSteps,1000);
  assert.match(r.protocol.wallGrading,/terminal spans/);
  const map = domainFaces(r.epJSON,r.domain,r.dimensionsM,r.liveHVAC.zone,r.originM);
  for (const layers of [4,6]) {
    const mesh = fittedGrid(r.domain,r,r.spec.maxCellM,layers,r.terminals,true,map,true,r.openings,true);
    assert.deepEqual(mesh.counts,[10,9,5].map(n=>n+2*layers));
    if (layers===6) assert.equal(mesh.activeCells.length,r.domainReview.fluidCells);
    assert.ok(Math.abs(mesh.airVolumeM3-29)<1e-8);
    const faces = [...mesh.files.boundary.matchAll(/port[0-3] \{ type patch; nFaces (\d+);/g)];
    assert.deepEqual(faces.map(m=>Number(m[1])),[4,4,4,4]);
    const horizontal = layers===4 ? 0.038232133 : 0.032348775;
    const depth = 1.25*horizontal; // 0.30 m initial band vertically, 0.24 m horizontally
    for (const p of mesh.ports.slice(0,4)) {
      assert.ok(Math.abs(p.normalDepthM-depth)<1e-9);
      assert.ok(Math.abs(p.areaM2-0.25)<1e-8);
      assert.ok(Math.abs(Math.hypot(...p.velocityMps)*p.areaM2-p.flowM3s)<1e-10);
    }
    // The smallest corner prism has a right triangular base with both
    // legs equal to the first XY layer. Moving a plane into the bevel
    // could leave a smaller sliver next to a new terminal split.
    assert.ok(Math.abs(Math.min(...mesh.volumes)-horizontal**2*depth/2)<1e-10);
    for (const row of [mesh.widths[2],[...mesh.widths[2]].reverse()]) {
      const [a,b,c] = row.slice(layers-2);
      assert.ok(c/b<2.2 && row.every(d=>d>0 && d<=0.5+1e-8));
      if (layers===6) assert.ok(Math.abs(b/a-c/b)<1e-8);
      else assert.ok(Math.abs(c-0.2)<1e-8); // Smoothing would worsen the next jump.
    }
  }
});

test("qualify the angled HVAC study on both wall grids and at half the time step",
  {skip:process.env.RUN_FITTED_QUALIFICATION!=="1"},async t=>{
    installFirstPartyAddOns();
    const {model,spaceId,openings} = fittedFixture();
    const {modelId,revision} = model;
    const plan = await planFromModel(model,{modelId,revision,spaceId});
    const current = ()=>({model,openings});
    const job = reviewedExchange(plan,{current,review:receipt=>{
      assert.equal(receipt.domainReview.fluidCells,5102);
      assert.equal(receipt.timeControl.initialBaseSteps,1000);
      return receipt.fingerprint;
    }});
    const record = await job.done;
    const result = record.result;
    assert.equal(record.status,"complete",record.reason);
    t.diagnostic(JSON.stringify({diagnostics:result.diagnostics,limits:result.timeStep}));
    assert.equal(result.qualified,true,result.reason);
    assert.equal(result.mode,"two-way");
    assert.ok(roomConverged(result.diagnostics));
    const [coarse,fine,refined] = result.diagnostics.timeSteps;
    for (const [i,s] of result.steps.entries()) {
      assert.equal(fine[i].steps,coarse[i].steps);
      assert.equal(refined[i].steps,2*fine[i].steps);
      assert.ok(refined[i].steps<=2000 && s.air.maxCo<=0.5);
      assert.equal(s.air.ventilation.records.length,8);
      assert.ok(s.appliedHVAC.airLoops[0].roomOutdoorKgS>0);
    }
    assert.notEqual(result.steps[0].air.ventilation.openingJ,0);
    assert.equal(result.steps[1].air.ventilation.openingJ,0);
    const {playback} = JSON.parse(viewerFile(record,model));
    assert.deepEqual(playback.frames.map(f=>f.endS),[15,30,45,60,75,90,105,120]);
  });
