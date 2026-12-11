/** @jest-environment node
 * @mutinybim-bare-kernel
 */
import { CIVIL_ADDON } from "@permitzip/bim-first-party";
import { asRevision, kindRowFaceProblems, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { bindModelPacks, BUILTIN_PACK_SET, PackSet, unbindModelPacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { isMoveAnswerCurrent, type MoveAnswer } from "@permitzip/bim-lint";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, runScript, sliceModel, units } from "../src";

const pack=PackSet.create([CIVIL_ADDON]);
const modelIds=new Set<string>();
afterEach(()=>{for(const id of modelIds)unbindModelPacks(id);modelIds.clear();});
const proof = defineScript({kind:"layout",parameters:{},reads:{all:true},run(ctx){
  ctx.report("answer",checks.move(ctx,{partId:"probe",kind:"slide",localAxis:[1,0,0],from:units.mm(0),to:units.mm(2000)}));
}});
async function measure(m:ModelState,packs=pack) {
  const result=await runScript(proof,{packs,slice:sliceModel(m,{all:true},[],[],{}, {moveLinkInventoryComplete:true,linkedSources:[]}),
    values:{},scriptHash:"sha256:civil-evidence"});
  if(result.report?.[0]?.label!=="answer")throw new Error(JSON.stringify(result));
  return result.report[0].value as unknown as MoveAnswer;
}
const origin={x:1400,y:3200};
const p=(x:number,y:number,z:number,rotation=0)=>{
  const a=rotation*Math.PI/180;
  return {x:origin.x+(x-origin.x)*Math.cos(a)-(y-origin.y)*Math.sin(a),
    y:origin.y+(x-origin.x)*Math.sin(a)+(y-origin.y)*Math.cos(a),z};
};
function fixture(rotation=0){
  const m=twoLevels("civil-moves");
  modelIds.add(m.head.modelId);
  bindModelPacks(m.head.modelId,pack);
  m.ok({type:"place_part",partId:"probe",typeId:"probe-type",partType:{
    familyName:"Exchanger",typeName:"Probe",category:"generic",typeParams:[],typeValues:{},
    instanceParams:[],geometry:[{kind:"box",center:[200,0,0],size:[400,100,100]}],
    symbol:[{kind:"rect",center:[200,0],size:[400,100]}],connectors:[],tagFields:[],source:{kind:"builtin",libraryVersion:"1"},
  },levelId:"L1",position:origin,rotationDeg:rotation,offsetMm:1000});
  return m;
}
function addLine(m:ReturnType<typeof fixture>,role:string,rotation=0,extra:object={}){
  const vertices=[p(2500,3000,1000,rotation),p(2500,3400,1000,rotation)]
    .map(q=>({xMm:q.x,yMm:q.y,elevationMm:q.z}));
  withPackSet(pack,()=>m.ok({type:"civil.create_feature_line",id:"line",role,name:"Apparatus alignment",levelId:"L1",vertices,...extra}));
}
const addDuct=(m:ModelState,angle=0):ModelState=>{
  const duct={id:"DUCT-14",kind:"run_segment",version:1,authoredRev:{},levelId:"L1",domain:"duct",size:{shape:"rect",width:120,height:120},
    start:p(3000,3050,1000,angle),end:p(3000,3350,1000,angle),links:{},branches:[]} as unknown as BimElement;
  return {...m,elements:{...m.elements,[duct.id]:duct}};
};
const changeLine=(m:ModelState,extra:object):ModelState=>({...m,elements:{...m.elements,line:{...m.elements.line!,...extra}}});

it.each([0,37])("keeps an explicit analysis centerline as reference on a real crossing (%i°)",async angle=>{
  const m=fixture(angle);
  addLine(m,"swept_path",angle);
  const a=await measure(m.head);
  expect(a.state).toBe("clear");
  expect(a.prefix).toEqual({distanceMm:2000,includesLimit:true,limits:[]});
  expect(a.coverage.find(c=>c.id==="line")).toEqual({id:"line",grade:"reference",reason:"civil-swept-path-analysis-centerline"});
  expect(a.contacts).toEqual([]);
  const hit=await measure(addDuct(m.head,angle));
  expect(hit.state).toBe("blocked");
  expect(hit.contacts).toHaveLength(1);
  expect(hit.contacts[0]?.obstacleId).toBe("DUCT-14");
  expect(hit.contacts[0]?.enterMm).toBeCloseTo(1140,8);
  expect(hit.contacts[0]?.exitMm).toBeCloseTo(1660,8);
  expect(hit.firstContactMm).toBeCloseTo(1140,8);
  expect(hit.prefix.includesLimit).toBe(false);
});

it.each(["silt_fence","super_silt_fence","diversion_dike","site_fence"])("identical centerline stores no section for %s",async role=>{
  const m=fixture();
  addLine(m,role);
  const a=await measure(addDuct(m.head));
  expect(a.state).toBe("blocked");
  expect(a.contacts).toEqual([{obstacleId:"DUCT-14",enterMm:1140,exitMm:1660}]);
  expect(a.firstContactMm).toBeNull();
  expect(a.prefix.distanceMm).toBe(0);
  expect(a.unresolvedEvidence).toEqual([{obstacleId:"line",earliestPossibleMm:0,possibleSpanMm:null,reason:"civil-physical-control-section-not-authored"}]);
});

it.each(["building_pad","curb_top","swale","ada_route"])("present matching terrain cannot erase unproven %s",async role=>{
  const m=fixture();
  const s=[{xMm:2100,yMm:2600,elevationMm:50},{xMm:3000,yMm:2600,elevationMm:50},
    {xMm:3000,yMm:3800,elevationMm:50},{xMm:2100,yMm:3800,elevationMm:50}];
  withPackSet(pack,()=>m.ok({type:"civil.build_grading_surface",id:"terrain",name:"Proposed surface",levelId:"L1",spotPoints:s,linearUnit:"mm"}));
  addLine(m,role,0,{vertices:[{xMm:2500,yMm:3000,relativeToSurfaceId:"terrain"},{xMm:2500,yMm:3400,relativeToSurfaceId:"terrain"}]});
  const a=await measure(m.head);
  expect(a.coverage.find(c=>c.id==="terrain")?.grade).toBe("outer");
  expect(a.state).toBe("not-proven");
  expect(a.unresolvedEvidence).toEqual([{obstacleId:"line",earliestPossibleMm:0,possibleSpanMm:null,
    reason:"civil-grading-line-body-or-terrain-provenance-missing"}]);
  const {terrain:_removed,...elements}=m.head.elements;
  const missing=await measure({...m.head,elements,revision:asRevision(m.head.revision+1)});
  expect(missing.unresolved).toEqual(["line"]);
  expect(isMoveAnswerCurrent(a,missing)).toBe(false);
  expect(a.contacts).toEqual([]);
});

it("withholds reference evidence on unresolved or malformed stored records",async()=>{
  const m=fixture();
  addLine(m,"swept_path");
  for(const [extra,reason] of [
    [{targetSurfaceId:"missing"},"civil-reference-placement-dependency-not-certified"],
    [{parentFeatureLineId:"missing"},"civil-reference-placement-dependency-not-certified"],
    [{levelId:"absent"},"civil-reference-placement-dependency-not-certified"],
    [{vertices:[{xMm:2500,yMm:3000,relativeToSurfaceId:"missing"},{xMm:2500,yMm:3400,elevationMm:1000}]},"civil-reference-placement-dependency-not-certified"],
    [{vertices:[{xMm:2500,yMm:3000},{xMm:2500,yMm:3000}]},"invalid-civil-reference-centerline"],
    [{closed:"no"},"invalid-civil-reference-centerline"],
    [{crossSlopePct:"invalid"},"invalid-civil-reference-centerline"],
    [{vertices:[{xMm:NaN,yMm:3000},{xMm:2500,yMm:3400}]},"invalid-civil-feature-line"],
    [{role:"unsupported-role"},"invalid-civil-feature-line"],
    [{role:"parking_striping"},"unsupported-physical-record:civil.feature_line"],
    [{classId:"replace-with-physical-class"},"unsupported-civil-reference-record"],
    [{widthMm:300},"unsupported-civil-reference-record"],
  ] as const){
    const a=await measure(changeLine(m.head,extra));
    expect(a.state).toBe("not-proven");
    expect(a.unresolvedEvidence[0]).toMatchObject({obstacleId:"line",reason,earliestPossibleMm:0,possibleSpanMm:null});
    expect(a.contacts).toEqual([]);
  }
});

it("a reference with a formerly resolved level fails closed when its dependency disappears",async()=>{
  const m=fixture();
  addLine(m,"swept_path",0,{levelId:"L2"});
  const a=await measure(m.head);
  expect(a.state).toBe("clear");
  const {L2:_removed,...elements}=m.head.elements;
  const missing=await measure({...m.head,elements});
  expect(missing.unresolvedEvidence[0]).toMatchObject({obstacleId:"line",reason:"civil-reference-placement-dependency-not-certified",possibleSpanMm:null});
  expect(missing.basis.revision).toBe(a.basis.revision);
  expect(isMoveAnswerCurrent(a,missing)).toBe(false);
  if (_removed?.kind!=="level") throw new Error("missing fixture level");
  const malformed=await measure({...m.head,elements:{...elements,L2:{..._removed,elevationMm:NaN}}});
  expect(malformed.unresolvedEvidence[0]).toMatchObject({obstacleId:"line",reason:"civil-reference-placement-dependency-not-certified",possibleSpanMm:null});
  expect(isMoveAnswerCurrent(a,malformed)).toBe(false);
});

it("the pack is evidence and a changed or reauthored record can't reuse a receipt",async()=>{
  const m=fixture();
  addLine(m,"swept_path");
  const a=await measure(m.head);
  const unloaded=await measure(m.head,BUILTIN_PACK_SET);
  expect(unloaded.state).toBe("not-proven");
  expect(unloaded.unresolvedEvidence[0]).toMatchObject({obstacleId:"line",earliestPossibleMm:0,possibleSpanMm:null});
  expect(isMoveAnswerCurrent(a,unloaded)).toBe(false);
  const sameRevisionRecordChange=await measure(changeLine(m.head,{name:"Updated alignment"}));
  expect(sameRevisionRecordChange.state).toBe("clear");
  expect(a.basis.revision).toBe(sameRevisionRecordChange.basis.revision);
  expect(a.basis.geometryKey).not.toBe(sameRevisionRecordChange.basis.geometryKey);
  expect(isMoveAnswerCurrent(a,sameRevisionRecordChange)).toBe(false);

  const old=m.head.revision;
  m.ok({type:"delete_elements",ids:["line"],policy:"refuse"});
  addLine(m,"silt_fence");
  const occupied=await measure(m.head);
  expect(occupied.state).toBe("not-proven");
  expect(occupied.basis.revision).toBe(old+2);
  expect(isMoveAnswerCurrent(a,occupied)).toBe(false);
});

it("validates the optional provider face without changing drawing or export faces",()=>{
  expect(kindRowFaceProblems("test.reference",{moveObstacle:7})).toEqual(["element kind test.reference: moveObstacle must be a function"]);
  expect(kindRowFaceProblems("test.reference",{moveObstacle:()=>null})).toEqual([]);
});
