/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_DATUM_FRAMES_FEATURE, partBaseMm, type ModelState } from "@permitzip/bim-kernel";
import { modelFileText, parseModelFile } from "../../packages/bim-cli/src/model-file";
import { Log } from "../../packages/bim-kernel/__tests__/a13a-fixtures";
import fixture, { transfer } from "./workcell";
import { defineScript, isSliderCheckCurrent, runScript, sliceModel, workcells, type SliderCheck } from "@permitzip/bim-script";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";

installFirstPartyAddOns();
const start = () => new Log({ modelId:"synthetic-workcell", revision:asRevision(0), elements:{}, connections:[], settings:DEFAULT_SETTINGS });
function reopen(log: Log) { return new Log(parseModelFile(modelFileText(log.head), "workcell.model.json")); }
function sliderCheck(value: unknown): SliderCheck { return value as SliderCheck; }
function checked(run: SliderCheck) {
  if (run.state !== "checked") throw new Error(JSON.stringify(run));
  return run;
}

async function run(log: Log, action: string, angle = 0, attested = true) {
  const output = await runScript(fixture, { slice:sliceModel(log.head, { all:true }, [], [ELEMENTS_CREATE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_DATUM_FRAMES_FEATURE], {},
    attested ? { linkedSources:[], moveLinkInventoryComplete:true } : {}), scriptHash:"sha256:transfer", values:{ action, angle } });
  if (output.kind !== "edits") throw new Error("Layout expected");
  for (const batch of output.batches) log.ok(batch);
  const slide = sliderCheck(output.report?.[0]?.value);
  return { slide, steps:output.steps };
}

// Independent transform and interval oracles: the local geometry was
// declared above the deck, before passing through any model helper. In bay
// axes the guide is at (100,0,400), the shuttle occupies x=100..100+width,
// and the temporary post is x=1640..1760; y and z overlap only when moved in.
// Difference of these 1D intervals gives the exact first/last travel.
const world = (angle:number, x:number, y:number, z:number) => {
  const q = angle*Math.PI/180;
  return [1700+x*Math.cos(q)-y*Math.sin(q), 2300+x*Math.sin(q)+y*Math.cos(q),z];
};
const expectVector = (actual: readonly number[], expected: readonly number[], tolerance = .002) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v,i) => expect(Math.abs(v-expected[i]!)).toBeLessThan(tolerance));
};
function pose(log:Log) {
  const child = log.head.elements.shuttle;
  if (child?.kind !== "part") throw Error("Missing placed shuttle");
  return { pos:[child.position.x,child.position.y,partBaseMm(log.head,child)], yaw:child.rotationDeg, level:child.levelId };
}
function stops(run: SliderCheck, enter: number, exit: number) {
  const result = checked(run).answer;
  expect(result.state).toBe("blocked");
  expect(result.unresolved).toEqual([]);
  expect(result.contacts).toHaveLength(1);
  expect(result.contacts[0]?.obstacleId).toBe("post");
  expect(Math.abs(result.contacts[0]!.enterMm-enter)).toBeLessThan(.004);
  expect(Math.abs(result.contacts[0]!.exitMm-exit)).toBeLessThan(.004);
  expect(result.firstContactMm).toBe(result.contacts[0]!.enterMm);
  expect(result.prefix.includesLimit).toBe(false);
  return result;
}

it.each([0,37])("author → accept → reopen: rigid %i° workcell, endpoints clear but the middle is not",async angle=>{
  const original = start();
  expect((await run(original,"author",angle)).steps).toBe(9);
  const log = reopen(original);
  expect(log.head).toEqual(original.head);
  const initial = checked((await run(log,"check",angle)).slide);
  expect(initial.answer.basis.revision).toBe(log.head.revision);
  expect(initial.answer.state).toBe("clear");
  expect(initial.basis).toBe("hypothetical-from-pose");
  expectVector(initial.resolution.parentFrameOriginMm, world(angle,100,0,400));
  expectVector(initial.resolution.from.childOriginMm, world(angle,300,0,380));
  expectVector(initial.resolution.to.childOriginMm, world(angle,2300,0,380));
  expectVector(pose(log).pos, world(angle,300,0,380));
  expect(pose(log).yaw).toBe((angle+270)%360);
  expect(pose(log).level).toBe("bay-layout");
  expectVector(initial.resolution.childAxis,[0,1,0],1e-12);
  const parked = await run(log,"park-home",angle);
  expect(parked.steps).toBe(0);
  expect(isSliderCheckCurrent(initial,parked.slide)).toBe(true);

  await run(log,"post-in",angle);
  const blocked = (await run(log,"check",angle)).slide;
  stops(blocked,1140,1660);
  expect(isSliderCheckCurrent(initial,blocked)).toBe(false);
  for (const action of ["home-only","transfer-only"]) {
    expect(checked((await run(log,action,angle)).slide).answer.state).toBe("clear");
  }
  stops((await run(log,"reverse",angle)).slide,340,860);
  await run(log,"post-out",angle);
  const again = (await run(log,"check",angle)).slide;
  expect(checked(again).answer.state).toBe("clear");
  expect(isSliderCheckCurrent(initial,again)).toBe(false);
  expect(isSliderCheckCurrent(again,(await run(reopen(log),"check",angle)).slide)).toBe(true);
});

it("width and vendor replacement change the body, not the named datums' alignment, across a save", async()=>{
  const log = start();
  await run(log,"author");
  await run(log,"post-in");
  const a = (await run(log,"check")).slide;
  stops(a,1140,1660);
  await run(log,"width");
  const wider = reopen(log);
  const b = (await run(wider,"check")).slide;
  stops(b,940,1660);
  expect(isSliderCheckCurrent(a,b)).toBe(false);
  expectVector(pose(wider).pos, world(0,400,0,380));
  expectVector(checked(b).resolution.from.frameOriginMm, world(0,100,0,400));

  await run(wider,"vendor");
  const swapped = reopen(wider);
  const c = (await run(swapped,"check")).slide;
  stops(c,1070,1690);
  expectVector(pose(swapped).pos, world(0,320,0,380));
  expectVector(checked(c).resolution.from.frameOriginMm, world(0,100,0,400));
  expect(isSliderCheckCurrent(b,c)).toBe(false);
  expect(checked(c).answer.basis.geometryKey).not.toBe(checked(b).answer.basis.geometryKey);

  const oldPose = pose(swapped);
  const absent = await run(swapped,"no-frame");
  expect(absent.steps).toBe(1); // only the type swap; no park/rotate or origin fallback
  expect(absent.slide).toEqual({ state:"unresolved", problem:{ reason:"missing-frame", endpoint:"child", partId:"shuttle", frame:"Shoe" }, answer:null });
  expect(pose(swapped)).toEqual(oldPose);
  expect((await run(reopen(swapped),"check")).slide).toEqual(absent.slide);
});

it("can park at either named pose, but envelopes remain a hypothetical named curve, not a path from the current parking spot",async()=>{
  const log = start();
  await run(log,"author");
  const parkedHome = (await run(log,"check")).slide;
  await run(log,"park-transfer");
  expectVector(pose(log).pos,world(0,2300,0,380));
  const checkedFromHome = checked((await run(reopen(log),"check")).slide);
  expectVector(checkedFromHome.resolution.from.childOriginMm,world(0,300,0,380));
  expect(isSliderCheckCurrent(parkedHome,checkedFromHome)).toBe(false);
  await run(log,"park-home");
  expectVector(pose(log).pos,world(0,300,0,380));
});

it("with no trusted inventory a known blocked interval survives, but the earlier hit and clear path do not",async()=>{
  const log = start();
  await run(log,"author");
  const possible = checked((await run(log,"check",0,false)).slide).answer;
  expect(possible.state).toBe("not-proven");
  expect(possible.unresolved).toEqual(["$linked-inventory"]);
  await run(log,"post-in");
  const blocked = checked((await run(log,"check",0,false)).slide).answer;
  expect(blocked.state).toBe("blocked");
  expect(blocked.contacts).toEqual([{ obstacleId:"post",enterMm:1140,exitMm:1660 }]);
  expect(blocked.firstContactMm).toBeNull();
});

it("never excludes the parent solid or silently ignores a malformed saved frame",async()=>{
  const log = start();
  await run(log,"author");
  const p = log.head.elements["guide-type"];
  if (p?.kind !== "part_type") throw new Error("missing guide type");
  const type = p.definition;
  log.ok({type:"save_part_types",types:[{typeId:p.id,definition:{...type,
    geometry:[{kind:"box",center:[0,100,275],size:[180,1200,100]}]}}]});
  const parent = checked((await run(log,"check")).slide).answer;
  expect(parent.state).toBe("blocked");
  expect(parent.contacts[0]).toMatchObject({ obstacleId:"guide", enterMm:0 });

  const childType = log.head.elements["shuttle-type"];
  if (childType?.kind !== "part_type") throw new Error("missing shuttle type");
  // Read robustness only: a narrower old reader/snapshot must not cause an
  // unbound direct parameter to resolve to 0 through legacy geometry rules.
  log.head = { ...log.head, elements: { ...log.head.elements, [childType.id]: { ...childType,
    definition:{ ...childType.definition, datumFrames:[{ name:"Shoe", originMm:[0,{param:"forgotten_length"},20], yawDeg:90 }] } } } };
  const invalid = await run(log,"check");
  expect(invalid.slide).toEqual({ state:"unresolved",problem:{ reason:"invalid-frame", endpoint:"child",partId:"shuttle",frame:"Shoe" },answer:null });
});

it("uses the same proof for a vise-style named approach and rejects a genuinely incomplete read",async()=>{
  const log = start();
  await run(log,"author");
  await run(log,"post-in");
  const vise = { ...transfer, from:{ name:"Open", travelMm:900 }, to:{ name:"Approach", travelMm:1190 } };
  const task = (all:boolean) => defineScript({kind:"layout",parameters:{},reads:all ? { all:true } : { kinds:["level"] },run(ctx){
    ctx.report("vise",workcells.checkSlide(ctx,vise));
  }});
  const apply = (all:boolean) => runScript(task(all),{slice:sliceModel(log.head,all?{all:true}:{kinds:["level"]},[],[],{}, {moveLinkInventoryComplete:true}),
    scriptHash:"sha256:vise",values:{}});
  const out = await apply(true);
  const throat = checked(sliderCheck(out.report?.[0]?.value)).answer;
  expect(throat.contacts).toEqual([{ obstacleId:"post",enterMm:240,exitMm:290 }]);
  await expect(apply(false)).rejects.toThrow("complete working model");
});


it("protects part-owned frames from an older peer's whole type replacement",async()=>{
  const log = start();
  await run(log,"author");
  const p = log.head.elements["guide-type"];
  if (p?.kind !== "part_type") throw Error("missing guide");
  const { datumFrames: _frames, ...withoutFrames } = p.definition;
  expect(log.refused({type:"save_part_types",types:[{typeId:p.id,definition:withoutFrames}]},
    feature=>feature!==PARTS_DATUM_FRAMES_FEATURE)).toContain("named datum frames can't be changed");
  expect(log.refused({type:"save_part_types",types:[{typeId:"copy-rail",definition:p.definition}]},
    feature=>feature!==PARTS_DATUM_FRAMES_FEATURE)).toContain("named datum frames can't be changed");
  log.ok({type:"set_parameters",id:p.id,scope:"type",values:{width:4300}},feature=>feature!==PARTS_DATUM_FRAMES_FEATURE);
  expect(checked((await run(log,"check")).slide).resolution.from.frameOriginMm).toEqual([1800,2300,400]);
});

it("resolves an imported replacement's authored datum, but never treats the unloaded body as checked",async()=>{
  const log = start();
  await run(log,"author");
  const child = log.head.elements["shuttle-type"];
  if (child?.kind !== "part_type") throw Error("missing shuttle");
  log.ok({type:"set_part_type",partIds:["shuttle"],typeId:"not-loaded",partType:{ ...child.definition,
    geometry:[], model:{ schema:2,id:"vendor",referencePlanes:[],sketches:[],profiles:[],types:[],symbols:[],
      features:[{ kind:"imported",id:"vendor-solid",name:"Vendor solid",operation:"join",
        body:{fileId:"synthetic-absent-file",contentHash:"sha256:synthetic-absent-body",format:"gltf",mmPerUnit:1},at:{x:0,y:0,z:0} }],
      planDisplay:"model" } }});
  const unknown = checked((await run(reopen(log),"check")).slide);
  expect(unknown.resolution.relation.child.frame).toBe("Shoe");
  expect(unknown.answer.state).toBe("not-proven");
  expect(unknown.answer.contacts).toEqual([]);
  expect(unknown.answer.coverage[0]).toEqual({id:"shuttle",grade:"unknown",reason:"unloaded-imported-body"});
});

it("a separate native bench vise uses the same named frame and slide contract",async()=>{
  const log = start();
  log.ok({ type:"create_level", levelId:"floor", name:"Bench level", elevationMm:0 });
  const datum = (name:string,z:number) => [{name,originMm:[0,0,z],yawDeg:0}];
  const box = (familyName:string,width:number,height:number,datumFrames?:unknown) => ({
    familyName,typeName:"Test",category:"generic",source:{kind:"builtin",libraryVersion:"1"},
    instanceParams:[],typeParams:[{name:"width",kind:"length",label:"Width"}],typeValues:{width},
    geometry:[{kind:"box",center:[0,0,0],size:[{param:"width"},100,height]}],
    symbol:[{kind:"rect",center:[0,0],size:[{param:"width"},100]}],connectors:[],tagFields:[],...(datumFrames?{datumFrames}:{}),
  });
  for (const [id, definition, x, base] of [
    ["vise-bed",box("Vise base",800,100,datum("way",200)),0,100],
    ["jaw",box("Moving jaw",100,100,datum("heel",0)),0,300],
    ["stock",box("Stock",120,100),450,300],
  ] as const) log.ok({type:"place_part",partId:id,typeId:id+"-type",partType:definition,levelId:"floor",position:{x,y:0},offsetMm:base});
  const vise = { ...transfer, parent:{partId:"vise-bed",frame:"way"},child:{partId:"jaw",frame:"heel"},
    from:{name:"Open",travelMm:0},to:{name:"Approach",travelMm:500} };
  const ask = async() => {
    const proof=defineScript({kind:"layout",reads:{all:true},parameters:{},run(ctx){ctx.report("vise",workcells.checkSlide(ctx,vise));}});
    const out=await runScript(proof,{slice:sliceModel(log.head,{all:true},[],[],{},{moveLinkInventoryComplete:true}),scriptHash:"sha256:bench-vise",values:{}});
    return checked(sliderCheck(out.report?.[0]?.value));
  };
  const original=await ask();
  expect(original.answer.contacts).toEqual([{obstacleId:"stock",enterMm:340,exitMm:500}]);
  log.ok({type:"set_parameters",id:"stock-type",scope:"type",values:{width:220}});
  const wider=await ask();
  expect(wider.answer.contacts).toEqual([{obstacleId:"stock",enterMm:290,exitMm:500}]);
  expect(wider.resolution.from.frameOriginMm).toEqual(original.resolution.from.frameOriginMm);
  expect(isSliderCheckCurrent(original,wider)).toBe(false);

  log.ok({type:"set_straight_slider",childId:"jaw",attachment:{format:vise.format,parent:vise.parent,childFrame:vise.child.frame,
    from:vise.from,to:vise.to,parked:"Open"}});
  const persisted = reopen(log);
  const inspect = defineScript({kind:"layout",reads:{all:true},parameters:{},run(ctx){
    ctx.report("saved vise",workcells.checkSavedSlide(ctx,"jaw"));
  }});
  const out = await runScript(inspect,{slice:sliceModel(persisted.head,{all:true},[],[],{},{moveLinkInventoryComplete:true}),
    scriptHash:"sha256:saved-vise",values:{}});
  expect(out.report?.[0]?.value).toMatchObject({status:{state:"aligned"},check:{answer:{contacts:[{obstacleId:"stock",enterMm:290,exitMm:500}]}}});
});
