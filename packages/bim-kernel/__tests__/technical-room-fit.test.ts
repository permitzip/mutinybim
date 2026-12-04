/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS, technicalRoomFitSchedule, type ModelState, type PartInstance, type PartTypeElement, type Space } from "../src";

const pt = (x:number,y:number) => ({x,y});
const id = asElementId;
const meta = (key:string) => ({id:id(key),version:1,authoredRev:{}});
const part: PartInstance = { ...meta("part"),kind:"part",typeId:id("type"),levelId:id("L1"),position:pt(2000,2000),rotationDeg:90,offsetMm:0,mark:"TF-01",values:{} };
const type: PartTypeElement = { ...meta("type"),kind:"part_type",definition:{
  familyName:"Cabinet",typeName:"Sample",category:"generic",typeParams:[],typeValues:{},instanceParams:[],
  geometry:[{kind:"box",center:[0,0,350],size:[2000,800,700]}],symbol:[{kind:"rect",center:[0,0],size:[2000,800]}],
  clearances:[{id:"service",name:"Sample service",purpose:"service_access",face:"front",depth:500}],
  connectors:[{id:"in",label:"Inlet",shape:"rect",domain:"duct",systemKind:"return_air",position:[0,-400,200],direction:[0,-1,0],width:300,height:200}],
  tagFields:[],source:{kind:"builtin",libraryVersion:"test"},
}};
const wide = [pt(0,0),pt(4400,0),pt(4400,4500),pt(0,4500)];
const notch = [pt(0,0),pt(4400,0),pt(4400,4500),pt(2150,4500),pt(2150,2100),pt(1800,2100),pt(1800,4500),pt(0,4500)];
const space = (key:string, outline:readonly {x:number;y:number}[]): Space => ({ ...meta(key),kind:"space",name:key,number:key,
  levelId:id("L1"),origin:{kind:"drawn"},bounds:{kind:"outline",outline} });
const model: ModelState = {modelId:"fit-model",revision:asRevision(10),settings:DEFAULT_SETTINGS,connections:[],elements:{
  L1:{...meta("L1"),kind:"level",name:"Floor",elevationMm:0},part,type,
  drawing:{...meta("drawing"),kind:"sheet",number:"Q-1",title:"Sample plan",viewIds:[]},
  roomy:space("roomy",wide),notched:space("notched",notch),
}};
const selection = { equipmentId:"part",drawingBasisIds:["drawing"],inletIds:["in","unused"],clearanceIds:["service","headroom"],
  variants:[{name:"Wide",regionId:"roomy"},{name:"Notched",regionId:"notched"}] };

it("uses the same rotated envelope and inlet for both plans, including where all footprint corners alone would pass", () => {
  const report = technicalRoomFitSchedule(model,selection);
  expect(report).toMatchObject({review:"geometry_only",basis:{drawingBasis:[{elementId:"drawing",version:1}],equipment:{orientationDeg:90,typeVersion:1},
    inlets:[{id:"in",atMm:{x:2400,y:2000,z:200}}, {id:"unused",atMm:null}]},variants:[
    {name:"Wide",regionName:"roomy roomy",footprint:{status:"inside_plan"},clearances:[{id:"service",status:"inside_plan"},{id:"headroom",status:"unmeasurable"}]},
    {name:"Notched",footprint:{status:"crosses_plan"},inlets:[{id:"in",status:"inside_plan"},{id:"unused",status:"unmeasurable"}]},
  ]});
  expect(technicalRoomFitSchedule(model,{...selection,variants:[...selection.variants].reverse()}).basisId).toBe(report.basisId);
  expect(technicalRoomFitSchedule({...model,elements:{...model.elements,part:{...part,rotationDeg:0}}},selection).basisId).not.toBe(report.basisId);
  expect(report.notChecked).toContain("code compliance and approval");
});

it("does not accept stale open, undrawn, or cross-level plan geometry", () => {
  const missing = {...model,elements:{...model.elements,notched:{...space("notched",notch),
    bounds:{kind:"bounded" as const,seed:pt(2000,2000),levelId:id("L1"),outline:notch,boundary:[],open:{near:pt(200,100)}}}}};
  expect(technicalRoomFitSchedule(missing,selection).variants[1]).toMatchObject({outline:null,footprint:{status:"unmeasurable"}});
  const wrongLevel = {...model,elements:{...model.elements,notched:{...space("notched",notch),levelId:id("other")}}};
  expect(technicalRoomFitSchedule(wrongLevel,{...selection,clearanceIds:[]}).variants[1]).toMatchObject({
    footprint:{status:"unmeasurable"},clearances:[{id:null,status:"unmeasurable"}],
  });
  expect(() => technicalRoomFitSchedule(model,{...selection,drawingBasisIds:["absent"]})).toThrow(/existing plan/);
});
