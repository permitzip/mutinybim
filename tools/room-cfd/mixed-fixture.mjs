// SPDX-License-Identifier: Apache-2.0
import { airLoopFixture } from "./air-loop-fixture.mjs";

// A translated upper-floor room. Hardware and free area are separate inputs.
export function mixedFixture(makeRoom=airLoopFixture) {
  const fixture = makeRoom();
  const {model,spec} = fixture;
  // Align the four necks and two jambs on the same synthetic core grid.
  for (const id of ["S","S2","R","R2"]) {
    model.elements[id].position.x += 5;
    model.elements[id].position.y += 5;
  }
  Object.assign(spec,{maxCellM:0.5,withOpenings:true,intervals:2,playbackFrames:2,adaptiveTimeStep:true});
  Object.assign(fixture.plan,{counts:[18,18,17],cells:5508});
  const openings = ["window","door"].map((id,i)=>{
    const operation = i ? {"architecture.door_operation":"SLIDING_TO_LEFT"} :
      {"architecture.window_operation":"CASEMENT_RIGHT"};
    model.elements[id] = {
      version:1,authoredRev:{},id,kind:"opening",openingType:id,classId:"arch."+id,
      hostId:"side"+(2*i),mark:"Opening "+i,offset:1500,width:1000,height:2000,
      position:{x:11500,y:-3000+3000*i},values:{"opening.sill_mm":i?0:500,...operation},
    };
    return {elementId:id,dischargeCoefficient:0.6,schedule:[
      {pressurePa:i?-0.3:0.3,temperatureK:294,fraction:0.006,travel:i?0.35:0.2},
      {pressurePa:0,temperatureK:294,fraction:0,travel:0},
    ]};
  });
  return {...fixture,openings};
}
