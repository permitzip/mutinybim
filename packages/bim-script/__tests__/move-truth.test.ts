/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, commandSchema, resolveBoundBody, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { isMoveAnswerCurrent, type MoveAnswer } from "@permitzip/bim-lint";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, runScript, sliceModel, units } from "../src";

installFirstPartyAddOns();
const r = (id: string, kind: string, data: object) => ({id,kind,version:1,authoredRev:{},...data} as BimElement);
const type = r("probe-type","part_type",{definition:{familyName:"Truth",typeName:"Probe",category:"generic",
  typeParams:[],typeValues:{},instanceParams:[],geometry:[{kind:"box",center:[200,0,0],size:[400,100,100]}],
  symbol:[],connectors:[],tagFields:[],source:{kind:"builtin",libraryVersion:"1"}}});
const part = (z: number, y = 3200) => r("probe","part",{typeId:type.id,levelId:"L1",position:{x:1400,y},
  rotationDeg:0,offsetMm:z,mark:"PROBE",values:{}});
const proof = defineScript({kind:"layout",parameters:{},reads:{all:true},run(ctx){
  ctx.report("answer",checks.move(ctx,{partId:"probe",kind:"slide",localAxis:[1,0,0],from:units.mm(0),to:units.mm(2000)}));
}});
async function measure(m: ModelState, z: number, y=3200) {
  const candidate = {...m,elements:{...m.elements,[type.id]:type,probe:part(z,y)}};
  const result = await runScript(proof,{slice:sliceModel(candidate,{all:true},[],[],{}, {moveLinkInventoryComplete:true,linkedSources:[]}),
    values:{},scriptHash:"sha256:truth"});
  return result.report?.[0]?.value as unknown as MoveAnswer;
}
const footprint = [{x:0,y:0},{x:10000,y:0},{x:10000,y:8000},{x:0,y:8000}];
const line = {kind:"line",start:{x:2800,y:2000},end:{x:2800,y:5000}} as const;
const duct = (extra: object={}) => r("duct", "run_segment", {links:{},branches:[],levelId:"L1",domain:"duct",
  size:{shape:"rect",width:120,height:120},start:{x:2600,y:3050,z:1000},end:{x:2600,y:3350,z:1000},...extra});

describe("malformed snapshot does not turn into proof",()=>{
  it.each([ [undefined,740,1260], [0,740,1260], [25,715,1285] ])("normal wrap %s preserves the endpoint-clear contact interval",async (thicknessMm,enterMm,exitMm)=>{
    const m=twoLevels("truth-duct");
    const placed=duct(thicknessMm===undefined?{}:{insulation:{kind:"wrap",thicknessMm}});
    const a=await measure({...m.head,elements:{...m.head.elements,duct:placed}},1090);
    expect(a.contacts).toEqual([{obstacleId:"duct",enterMm,exitMm}]);
    expect(a.prefix).toEqual({distanceMm:enterMm,includesLimit:false,limits:[{obstacleId:"duct",kind:"witness"}]});
    expect(enterMm).toBeGreaterThan(0);
    expect(exitMm).toBeLessThan(2000);
  });
  it.each([-40,-100,NaN,Infinity,1e300])("invalid legacy wrap thickness %s never proves a hit or clearance",async thicknessMm=>{
    const m=twoLevels("truth-duct-invalid");
    expect(commandSchema.safeParse({type:"set_run_insulation",elementId:"duct",scope:"piece",insulation:{kind:"wrap",thicknessMm}}).success).toBe(false);
    const invalid=duct({insulation:{kind:"wrap",thicknessMm}});
    const a=await measure({...m.head,elements:{...m.head.elements,duct:invalid}},1090);
    expect(a.state).toBe("not-proven");
    expect(a.contacts).toEqual([]);
    expect(a.unresolvedEvidence[0]).toMatchObject({obstacleId:"duct",earliestPossibleMm:0,possibleSpanMm:null});
  });
  it("a valid wrap at a fractional section edge does not inherit a smaller rounded shell",async()=>{
    const m=twoLevels("truth-rounding");
    const el=duct({size:{shape:"rect",width:120.00049,height:120.00049},insulation:{kind:"wrap",thicknessMm:25}});
    // Bare height + 2x wrap = 170.00049 mm. The lint's 170 mm rounded
    // height misses this probe's lowest point, 1085.0001, but the outer must not.
    const a=await measure({...m.head,elements:{...m.head.elements,duct:el}},1135.0001);
    expect(a.state).toBe("not-proven");
    expect(a.unresolvedEvidence[0]?.possibleSpanMm).not.toBeNull();
    expect(a.contacts).toEqual([]);
  });
  it.each([
    {size:{shape:"rect",width:-5,height:120},insulation:{kind:"wrap",thicknessMm:25}},
    {size:{shape:"rect",width:120,height:-5},insulation:{kind:"wrap",thicknessMm:25},end:{x:2600,y:3350,z:1030}},
    {insulation:{kind:"unexpected",thicknessMm:25}},
    {insulation:{kind:"liner",thicknessMm:-1}},
  ])("rejects companion invalid sections/insulation along either branch %#",async extra=>{
    const m=twoLevels("truth-duct-companion");
    const a=await measure({...m.head,elements:{...m.head.elements,duct:duct(extra)}},1090);
    expect(a.state).toBe("not-proven");
    expect(a.contacts).toEqual([]);
  });
});

describe("surface/level bound walls keep evidence tied to the current snapshot",()=>{
  it("normal slab binding is conservative; raw stale cache or missing target cannot clear",async()=>{
    const m=twoLevels("truth-bound-wall");
    m.ok({type:"create_element",elementId:"upper-deck",kind:"slab",levelId:"L2",placement:{kind:"area",outline:footprint},size:{thicknessMm:200}});
    m.ok({type:"create_element",elementId:"wall",kind:"wall",levelId:"L1",placement:line,topSurface:{to:"structure",elementId:"upper-deck"}});
    const old=m.head.elements.wall!;
    if(old.kind!=="wall") throw new Error("wrong fixture");
    expect(old.height).toBe(3800);
    const correct=await measure(m.head,1800);
    expect(correct.state).toBe("not-proven");
    expect(correct.contacts).toEqual([]);
    expect(correct.unresolvedEvidence[0]?.earliestPossibleMm).toBeCloseTo(925,2);
    expect(correct.unresolvedEvidence[0]?.possibleSpanMm).not.toBeNull();
    const stale={...old,height:500};
    expect(resolveBoundBody(m.head,stale)).toMatchObject({ok:true,heightMm:3800,sourceIds:["upper-deck"]});
    const a=await measure({...m.head,elements:{...m.head.elements,wall:stale}},1800);
    expect(a.state).toBe("not-proven");
    expect(a.unresolvedEvidence[0]).toMatchObject({obstacleId:"wall",earliestPossibleMm:0,possibleSpanMm:null});
    expect(isMoveAnswerCurrent(correct,a)).toBe(false);
    const missingTarget={...m.head.elements};delete missingTarget["upper-deck"];
    const missing=await measure({...m.head,revision:asRevision(Number(m.head.revision)+1),elements:missingTarget},1800);
    expect(missing.unresolvedEvidence[0]?.possibleSpanMm).toBeNull();

    const was=await measure(m.head,3730);
    const rev=m.head.revision;
    m.ok({type:"set_element_thickness",elementIds:["upper-deck"],thicknessMm:350});
    const after=m.head.elements.wall!;
    expect(after.kind==="wall"&&after.height).toBe(3650);
    const fresh=await measure(m.head,3730);
    expect(m.head.revision).toBe(rev+1);
    expect(isMoveAnswerCurrent(was,fresh)).toBe(false);
    expect(was.basis.geometryKey).not.toBe(fresh.basis.geometryKey);
    expect(fresh.unresolved).not.toContain("wall"); // slab still occupies the wall's former top.
  });

  it("flat base binding plus a low top tie must cover the viewer's minimum slab-trim height",async()=>{
    const m=twoLevels("truth-short-wall");
    m.ok({type:"update_level",levelId:"L2",elevationMm:200});
    m.ok({type:"create_element",elementId:"base-deck",kind:"slab",levelId:"L1",placement:{kind:"area",outline:footprint},size:{thicknessMm:50}});
    m.ok({type:"create_element",elementId:"upper-deck",kind:"slab",levelId:"L2",placement:{kind:"area",outline:footprint},size:{thicknessMm:50}});
    m.ok({type:"create_element",elementId:"wall",kind:"wall",levelId:"L1",placement:line,baseSurface:{to:"floor",elementId:"base-deck"},topLevelId:"L2"});
    const doc=m.head.elements.wall!;
    expect(doc.kind==="wall"&&doc.height).toBe(200);
    const a=await measure(m.head,260);
    expect(a.state).toBe("not-proven");
    expect(a.contacts).toEqual([]);
    expect(a.unresolvedEvidence[0]?.possibleSpanMm).not.toBeNull();
    const afar=await measure(m.head,451);
    expect(afar.state).toBe("clear");
  });

  it("a normally authored pitched roof retains its wall profile; a distant path stays clear of it",async()=>{
    const m=twoLevels("truth-roof-wall");
    m.ok({type:"create_element",elementId:"slope-roof",kind:"architecture.roof",levelId:"L2",placement:{kind:"area",outline:footprint},
      values:{"architecture.slope_rise":0.25,"architecture.slope_direction_deg":90}});
    m.ok({type:"create_element",elementId:"wall",kind:"wall",levelId:"L1",placement:line,topSurface:{to:"roof",elementId:"slope-roof"}});
    const w=m.head.elements.wall!;
    expect(w.kind==="wall"&&w.bodyProfile?.map(p=>p.topMm)).toEqual([4500,5250]);
    const a=await measure(m.head,4200);
    expect(a.unresolved).toContain("wall");
    expect(a.contacts.some(c=>c.obstacleId==="wall")).toBe(false);
    expect((await measure(m.head,7000)).state).toBe("clear");
  });
});
