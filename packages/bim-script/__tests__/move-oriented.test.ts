/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { type MoveAnswer } from "@permitzip/bim-lint";
import { checks, defineScript, runScript, sliceModel, units } from "../src";

installFirstPartyAddOns();

const rec = (id:string,kind:string,data:object) => ({id,kind,version:1,authoredRev:{},...data} as BimElement);
const rigid = (degrees:number,baseX:number,baseY:number) => {
  const angle=degrees*Math.PI/180;
  return (x:number,y:number) => ({x:baseX+x*Math.cos(angle)-y*Math.sin(angle),y:baseY+x*Math.sin(angle)+y*Math.cos(angle)});
};
function model(degrees:number, dx:number, dy:number, size:number[], center:number[], start:{x:number;y:number;z:number}, bodies:BimElement[]):ModelState {
  const type=rec("move-type","part_type",{definition:{familyName:"Move",typeName:"Probe",category:"generic",
    typeParams:[],typeValues:{},instanceParams:[],geometry:[{kind:"box",center,size}],symbol:[],connectors:[],tagFields:[],
    source:{kind:"builtin",libraryVersion:"1"}}});
  const probe=rec("probe","part",{typeId:type.id,levelId:"floor",position:rigid(degrees,dx,dy)(start.x,start.y),
    rotationDeg:degrees,offsetMm:start.z,mark:"PROBE",values:{}});
  const elements=[rec("floor","level",{name:"Floor",elevationMm:0}),rec("top","level",{name:"Top",elevationMm:3000}),type,probe,...bodies];
  return {modelId:"move-equivariance",revision:asRevision(1),elements:Object.fromEntries(elements.map(e=>[e.id,e])),
    connections:[],settings:DEFAULT_SETTINGS};
}
async function measure(m:ModelState,stroke=2000){
  const script=defineScript({kind:"layout",parameters:{},reads:{all:true},run(ctx){
    ctx.report("move",checks.move(ctx,{partId:"probe",kind:"slide",localAxis:[1,0,0],from:units.mm(0),to:units.mm(stroke)}));
  }});
  const result=await runScript(script,{slice:sliceModel(m,{all:true},[],[],{}, {moveLinkInventoryComplete:true,linkedSources:[]}),
    values:{},scriptHash:"sha256:move-equivariance"});
  return result.report?.[0]?.value as unknown as MoveAnswer;
}

function bay(deg:number,dx:number,dy:number,neighborY:number,reverse=false) {
  const p=rigid(deg,dx,dy);
  const q=(x:number,y:number,z:number)=>({...p(x,y),z});
  const duct=(id:string,a:unknown,b:unknown)=>rec(id,"run_segment",{domain:"duct",levelId:"floor",
    size:{shape:"rect",width:120,height:120},links:{},branches:[],start:a,end:b});
  const crossing=duct("DUCT-14",q(1600,-150,1000),q(1600,150,1000));
  const a=q(600,neighborY,1000), b=q(1400,neighborY,1001);
  const parallel=duct("parallel",reverse?b:a,reverse?a:b);
  return model(deg,dx,dy,[400,100,100],[200,0,0],{x:0,y:0,z:1000},[crossing,parallel]);
}

it.each([[0,1400,3200],[15,1400,3200],[37,1400,3200],[45,1400,3200],[123,1400,3200],[37,1e7,-1e7],[45,-1e7,1e7]])
("30 mm physical gap leaves DUCT-14 first after %i° rotation and (%i,%i) translation",async (deg,dx,dy)=>{
  const a=await measure(bay(deg,dx,dy,140));
  expect(a.contacts).toHaveLength(1);
  expect(a.contacts[0]?.enterMm).toBeCloseTo(1140,5);
  expect(a.contacts[0]?.exitMm).toBeCloseTo(1660,5);
  expect(a.firstContactMm).toBeCloseTo(1140,5);
  expect(a.unresolved).not.toContain("parallel");
  expect(a.prefix.limits).toEqual([{kind:"witness",obstacleId:"DUCT-14"}]);
});

it.each([0,37,123])("touch/near %i° with reversed neighboring duct cannot invent a hit or say clear",async deg=>{
  for(const y of [108,110,-110]){
    const a=await measure(bay(deg,1400,3200,y,true));
    expect(a.contacts.map(c=>c.obstacleId)).toEqual(["DUCT-14"]);
    expect(a.firstContactMm).toBeNull();
    expect(a.prefix.limits).toEqual([{kind:"uncertainty",obstacleId:"parallel"}]);
    expect(a.unresolvedEvidence[0]?.possibleSpanMm).not.toBeNull();
  }
  const far=await measure(bay(deg,1400,3200,-140,true));
  expect(far.firstContactMm).toBeCloseTo(1140,6);
});

it.each([0,37,45,123])("upright and sloped stair pieces respect planes at %i°",async deg=>{
  const x=5000,y=9000,r=rigid(deg,x,y);
  const stair=rec("stair","architecture.stair",{classId:"arch.stair",levelId:"floor",topLevelId:"top",
    widthMm:1000,start:r(0,0),end:r(4000,0),form:"straight",risers:16});
  const go=(yOff:number,z:number)=>measure(model(deg,x,y,[2,2,2],[0,0,0],{x:1400,y:yOff,z},[stair]),200);
  for(const [side,z] of [[490,2600],[490,1400],[560,2020]] as const){
    const clear=await go(side,z);
    expect(clear.state).toBe("clear");
    expect(clear.prefix).toEqual({distanceMm:200,includesLimit:true,limits:[]});
  }
  for(const side of [-490,490]){
    const near=await go(side,2020);
    expect(near.state).toBe("not-proven");
    expect(near.contacts).toEqual([]);
    expect(near.unresolvedEvidence[0]?.possibleSpanMm).not.toBeNull();
  }
});
