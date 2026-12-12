/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE,
  PARTS_DATUM_FRAMES_FEATURE, PARTS_SAVED_SLIDER_FEATURE, type Command, type ModelState, type PartInstance, type StraightSliderAttachment } from "@permitzip/bim-kernel";
import { defineScript, isSliderCheckCurrent, runScript, sliceModel, workcells, type SavedSliderRead } from "@permitzip/bim-script";
import { InMemoryCommitStore, Sequencer } from "@permitzip/bim-sync";
import { modelFileText, parseModelFile } from "../../packages/bim-cli/src/model-file";
import { Log } from "../../packages/bim-kernel/__tests__/a13a-fixtures";
import fixture, { transfer } from "./workcell";
import installer from "./persist-slider";
import genericReader from "./read-saved-slider";

const FEATURES = [ELEMENTS_CREATE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_DATUM_FRAMES_FEATURE, PARTS_SAVED_SLIDER_FEATURE];
const attachment: StraightSliderAttachment = {format:transfer.format,parent:transfer.parent,childFrame:transfer.child.frame,
  from:transfer.from,to:transfer.to,parked:"Home"};
const reopen = (m: ModelState)=>new Log(parseModelFile(modelFileText(m),"saved-slider.model.json"));
const direct = (log:Log)=>log.ok({type:"set_straight_slider",childId:"shuttle",attachment});
async function author(angle=0) {
  const m = new Log({modelId:"persisted-slider",revision:asRevision(0),settings:DEFAULT_SETTINGS,elements:{},connections:[]});
  const out = await runScript(fixture,{slice:sliceModel(m.head,{all:true},[],FEATURES,{}, {moveLinkInventoryComplete:true}),scriptHash:"sha256:author",values:{action:"author",angle}});
  if(out.kind!=="edits")throw Error("Expected layout");
  for(const b of out.batches)m.ok(b);
  return m;
}
async function read(m:Log, inventory=true, child="shuttle"):Promise<SavedSliderRead> {
  const out=await runScript(genericReader,{slice:sliceModel(m.head,{all:true},[],FEATURES,{},inventory?{moveLinkInventoryComplete:true}:{}),scriptHash:"sha256:generic",values:{child}});
  if(out.kind!=="edits")throw Error("Expected layout report");
  expect(out.steps).toBe(0);
  return out.report?.[0]?.value as SavedSliderRead;
}
async function edit(m:Log,action:string,angle=0) {
  const out=await runScript(installer,{slice:sliceModel(m.head,{all:true},[],FEATURES,{}, {moveLinkInventoryComplete:true}),scriptHash:"sha256:install",values:{action,angle}});
  if(out.kind!=="edits")throw Error("Expected layout");
  for(const b of out.batches)m.ok(b);
}
const proof = (r:SavedSliderRead) => {
  const c=r.check;
  if (!c || c.state!=="checked") throw Error(JSON.stringify(r));
  return c;
};
function part(m:Log,id="shuttle"):PartInstance {
  return savedPart(m.head,id);
}
function savedPart(model:ModelState,id="shuttle"):PartInstance {
  const p=model.elements[id];
  if(p?.kind!=="part")throw Error("Expected part");
  return p;
}
function incident(r:SavedSliderRead,a:number,b:number){
  const x=proof(r).answer;
  expect(x.state).toBe("blocked");
  expect(x.unresolved).toEqual([]);
  expect(x.contacts).toHaveLength(1);
  expect(x.contacts[0]?.obstacleId).toBe("post");
  expect(x.contacts[0]?.enterMm).toBeCloseTo(a,2);
  expect(x.contacts[0]?.exitMm).toBeCloseTo(b,2);
  expect(x.prefix.includesLimit).toBe(false);
}
it.each([0,37])("old reopen has no relation; new %i° reopen needs only the child ID",async angle=>{
  const authored=await author(angle);
  const old=reopen(authored.head);
  const baseline=await read(old);
  expect(baseline).toMatchObject({status:{state:"absent"},check:null});
  expect(part(old).straightSlider).toBeUndefined();
  await edit(authored,"install",angle);
  const saved=reopen(authored.head);
  const attached=await read(saved);
  expect(saved.head).toEqual(authored.head);
  expect(part(saved).straightSlider).toEqual(attachment);
  expect(attached.status.state).toBe("aligned");
  expect(attached.basis.revision).toBe(saved.head.revision);
  expect(proof(attached).answer.state).toBe("clear");
  await edit(saved,"post-in",angle);
  const blocked=await read(reopen(saved.head));incident(blocked,1140,1660);
  expect(isSliderCheckCurrent(proof(attached),proof(blocked))).toBe(false);

  // Parking selects an authored layout pose, not a claim to have followed a
  // physical trajectory; the same saved relation is checked from Home.
  await edit(saved,"transfer",angle);
  const atTransfer=reopen(saved.head);
  expect(part(atTransfer).straightSlider?.parked).toBe("Transfer");
  const transferRead=await read(atTransfer);
  expect(transferRead.status.state).toBe("aligned");
  incident(transferRead,1140,1660);
  expect(isSliderCheckCurrent(proof(blocked),proof(transferRead))).toBe(false);
});
it.each([0,37])("a normal %i° width/axis change reports its mismatch; only explicit parking realigns",async angle=>{
  const m=await author(angle);
  direct(m);
  await edit(m,"post-in",angle);
  const first=await read(m);
  const oldPark=part(m).position;
  await edit(m,"width",angle);
  const afterWidth=await read(m);
  expect(afterWidth.status.state).toBe("needs-realignment");
  expect(afterWidth.check).toBeNull();
  expect(part(m).position).toEqual(oldPark);
  await edit(m,"park",angle);
  const afterPark=await read(reopen(m.head));
  incident(afterPark,940,1660);
  expect(isSliderCheckCurrent(proof(first),proof(afterPark))).toBe(false);
  await edit(m,"parent",angle);
  const movedParent=await read(reopen(m.head));
  expect(movedParent.status.state).toBe("needs-realignment");
  expect(movedParent.check).toBeNull();
  await edit(m,"park",angle);
  const realigned=await read(m);
  incident(realigned,1140,1860);
  expect(m.head.revision).toBe(realigned.basis.revision);
  expect(isSliderCheckCurrent(proof(afterPark),proof(realigned))).toBe(false);
  await edit(m,"remove-frame",angle);
  expect(await read(reopen(m.head))).toMatchObject({status:{state:"unresolved",problem:{reason:"missing-frame",endpoint:"child",frame:"Shoe"}},check:null});
  expect(m.refused({type:"park_straight_slider",childId:"shuttle"})).toContain("missing-frame");
});
it("protects old peers, does not copy the relation, and refuses ordinary orphaning", async()=>{
  const m=await author();
  const oldPeer=(f:string)=>f!==PARTS_SAVED_SLIDER_FEATURE;
  expect(m.refused({type:"set_straight_slider",childId:"shuttle",attachment},oldPeer)).toContain("cannot store");
  direct(m);
  expect(m.refused({type:"set_straight_slider",childId:"shuttle",attachment:null},oldPeer)).toContain("cannot store");
  expect(m.refused({type:"park_straight_slider",childId:"shuttle",at:"Transfer"},oldPeer)).toContain("cannot park");
  m.ok({type:"move_elements",ids:["shuttle"],delta:{x:0,y:0}},oldPeer);
  expect(part(m).straightSlider).toEqual(attachment);
  m.ok({type:"copy_elements",ids:["shuttle"],newIds:["copy"],delta:{x:0,y:600}});
  expect(part(m,"copy").straightSlider).toBeUndefined();
  expect(m.refused({type:"delete_elements",ids:["guide"],policy:"cascade"})).toContain("before deleting its parent");
  const deleted = {...m.head.elements};delete deleted.guide;
  expect(await read(reopen({...m.head,elements:deleted}))).toMatchObject({
    status:{state:"unresolved",problem:{reason:"part-unavailable",endpoint:"parent",partId:"guide"}},check:null});
  m.ok({type:"set_straight_slider",childId:"shuttle",attachment:null});
  m.ok({type:"delete_elements",ids:["guide"],policy:"disconnect"});
  expect((await read(m)).status.state).toBe("absent");
});
it("refuses duplicate occupancy, self/cyclic references, and ambiguous names; restored bad topology cannot prove a path",async()=>{
  const m=await author();
  direct(m);
  m.ok({type:"copy_elements",ids:["shuttle"],newIds:["copy"],delta:{x:0,y:600}});
  expect(m.refused({type:"set_straight_slider",childId:"copy",attachment})).toContain("occupied-parent-frame");
  expect(m.refused({type:"set_straight_slider",childId:"guide",attachment})).toContain("cyclic-relation");
  const reverse={...attachment,parent:{partId:"shuttle",frame:"Shoe"},childFrame:"Rail"};
  expect(m.refused({type:"set_straight_slider",childId:"guide",attachment:reverse})).toContain("cyclic-relation");
  expect(m.refused({type:"set_straight_slider",childId:"copy",attachment:{...attachment,to:{name:"Home",travelMm:500}}})).toContain("distinct");
  const duplicate=reopen({...m.head,elements:{...m.head.elements,copy:{...part(m,"copy"),straightSlider:attachment}}});
  for(const id of ["shuttle","copy"])expect(await read(duplicate,true,id)).toMatchObject({status:{state:"unresolved",problem:{reason:"occupied-parent-frame"}},check:null});
  const cycle=reopen({...m.head,elements:{...m.head.elements,guide:{...part(m,"guide"),straightSlider:reverse}}});
  expect(await read(cycle)).toMatchObject({status:{state:"unresolved",problem:{reason:"cyclic-relation"}},check:null});
  const malformed = reopen({...m.head,elements:{...m.head.elements,shuttle:{...part(m),straightSlider:{...attachment,parked:"Nowhere"}}}});
  expect(await read(malformed)).toMatchObject({status:{state:"unresolved",problem:{reason:"invalid-attachment"}},check:null});
});
it("old receipts never become current; unknown linked inventory and partial reads cannot claim clearance",async()=>{
  const m=await author();direct(m);
  const trusted=await read(m);
  const unattested=proof(await read(m,false)).answer;
  expect(unattested.state).toBe("not-proven");
  expect(unattested.unresolved).toContain("$linked-inventory");
  await edit(m,"post-in");
  const seen=proof(await read(m,false)).answer;
  expect(seen.state).toBe("blocked");
  expect(seen.firstContactMm).toBeNull();
  expect(isSliderCheckCurrent(proof(trusted),proof(await read(m)))).toBe(false);
  const partial=defineScript({kind:"layout",parameters:{},reads:{levels:true},run(ctx){ctx.report("proof",workcells.checkSavedSlide(ctx,"shuttle"));}});
  await expect(runScript(partial,{slice:sliceModel(m.head,{levels:true},[],FEATURES,{}, {moveLinkInventoryComplete:true}),
    scriptHash:"sha256:partial",values:{}})).rejects.toThrow("complete working model");
});

it("saved frame yaw edit changes the world slide axis, and never auto-moves its child",async()=>{
  const m=await author(); direct(m);
  const before=part(m);
  const a=await read(m);
  const gt=m.head.elements["guide-type"];
  if(gt?.kind!=="part_type")throw Error("Guide definition missing");
  m.ok({type:"save_part_types",types:[{typeId:gt.id,definition:{...gt.definition,
    datumFrames:gt.definition.datumFrames?.map(f=>({...f,yawDeg:0}))}}]});
  const drift=await read(reopen(m.head));
  expect(drift.status).toMatchObject({state:"needs-realignment",expected:{position:{x:1800,y:2100},rotationDeg:180}});
  expect(drift.check).toBeNull();
  expect(part(m).position).toEqual(before.position);
  await edit(m,"park");
  const aligned=await read(reopen(m.head));
  const b=proof(aligned);
  expect(aligned.status.state).toBe("aligned");
  expect(b.resolution.from.frameOriginMm).toEqual([1800,2300,400]);
  expect(b.resolution.to.frameOriginMm[1]).toBeCloseTo(300,8);
  expect(b.resolution.to.frameOriginMm[0]).toBeCloseTo(1800,8);
  expect(b.answer.state).toBe("clear");
  expect(isSliderCheckCurrent(proof(a),b)).toBe(false);
});

it("slider removal: checks the edited draft without enumerating the whole element table", async () => {
  const m = await author();
  direct(m);
  const values = Object.values;
  let wholeTableReads = 0;
  const spy = jest.spyOn(Object, "values").mockImplementation((record: object) => {
    // This is the post-removal model draft, not the command's input or undo log.
    if (Object.hasOwn(record, "deck") && Object.hasOwn(record, "shuttle") && !Object.hasOwn(record, "guide")) {
      wholeTableReads += 1;
    }
    return values(record);
  });
  let refused: string;
  try {
    refused = m.refused({type:"delete_elements",ids:["guide"],policy:"cascade"});
  } finally {
    spy.mockRestore();
  }
  expect(refused).toContain('Detach "shuttle"');
  expect(wholeTableReads).toBe(0);
});

/** The actual authority supplies the no-upgrades scope during undo. */
async function sliderAuthority(start: ModelState) {
  const store = new InMemoryCommitStore(start);
  const authority = await Sequencer.start(store);
  authority.setUpgradePolicy(() => true);
  let key = 0;
  const submit = async (command: Command) => authority.submit({
    idempotencyKey: `slider-authority-${++key}`,
    actor: {id:"slider-author",name:"Slider author",kind:"human"},
    baseRevision: (await store.head()).revision, command,
  });
  return {
    authority, store, submit,
    commit: async (command: Command): Promise<number> => {
      const outcome = await submit(command);
      if (outcome.status !== "committed") throw Error(`${command.type}: ${outcome.error.message}`);
      return outcome.revision;
    },
  };
}

it("slider removal: undo of guide creation cannot strand a later attachment", async () => {
  const { store, submit, commit } = await sliderAuthority((await author()).head);
  const create = await commit({type:"copy_elements",ids:["guide"],newIds:["late-guide"],delta:{x:0,y:0}});
  const saved = {...attachment,parent:{...attachment.parent,partId:"late-guide"}};
  const attach = await commit({type:"set_straight_slider",childId:"shuttle",attachment:saved});
  const before = await store.head();
  const attempt = await submit({type:"undo",revision:create});
  const decided = await store.head();
  expect({
    attempt, guideRemains: decided.elements["late-guide"]?.kind === "part",
    relationRemains: savedPart(decided).straightSlider?.parent.partId,
  }).toMatchObject({
    attempt:{status:"rejected", error:{code:"undo_refused", message:expect.stringContaining('Detach "shuttle"')}},
    guideRemains:true, relationRemains:"late-guide",
  });
  expect(decided).toBe(before);
  expect(savedPart(before).straightSlider).toEqual(saved);

  await commit({type:"undo",revision:attach});
  await commit({type:"undo",revision:create});
  const after = await store.head();
  expect(after.elements["late-guide"]).toBeUndefined();
  expect(savedPart(after).straightSlider).toBeUndefined();
});

it.each(["delete pair","detach then delete"] as const)("slider removal: %s remains undoable without feature-gating the historic records", async (mode) => {
  const { authority, store, commit } = await sliderAuthority((await author()).head);
  await commit({type:"set_straight_slider",childId:"shuttle",attachment});
  const before = await store.head();
  const remove = mode === "delete pair"
    ? await commit({type:"delete_elements",ids:["guide","shuttle"],policy:"cascade"})
    : await commit({type:"batch_edits",commands:[
      {type:"set_straight_slider",childId:"shuttle",attachment:null},
      {type:"delete_elements",ids:["guide"],policy:"cascade"},
    ]});
  const deleted = await store.head();
  expect(deleted.elements.guide).toBeUndefined();
  if (mode === "delete pair") expect(deleted.elements.shuttle).toBeUndefined();
  else expect(savedPart(deleted).straightSlider).toBeUndefined();

  authority.setUpgradePolicy((f) => f !== PARTS_SAVED_SLIDER_FEATURE);
  const undo = await commit({type:"undo",revision:remove});
  const restored = await store.head();
  // Revision/authorship metadata advances; the original relationship and the
  // geometry/placement records are restored unchanged.
  const values = ({version:_version,authoredRev:_authoredRev,...rest}:PartInstance)=>rest;
  for (const id of ["guide","shuttle"]) expect(values(savedPart(restored,id))).toEqual(values(savedPart(before,id)));

  // The inverse again removes the guide and either removes or detaches the
  // rider in the same draft. The guard must look at that draft, not its base.
  await commit({type:"undo",revision:undo});
  const redone = await store.head();
  expect(redone.elements.guide).toBeUndefined();
  if (mode === "delete pair") expect(redone.elements.shuttle).toBeUndefined();
  else expect(savedPart(redone).straightSlider).toBeUndefined();
});

it("slider restoration: undo cannot restore a detached relation after the guide is deleted", async () => {
  const { store, submit, commit } = await sliderAuthority((await author()).head);
  await commit({type:"set_straight_slider",childId:"shuttle",attachment});
  await commit({type:"park_straight_slider",childId:"shuttle",at:"Transfer"});
  const attached = savedPart(await store.head()).straightSlider;
  expect(attached?.parked).toBe("Transfer");
  const detach = await commit({type:"set_straight_slider",childId:"shuttle",attachment:null});
  const remove = await commit({type:"delete_elements",ids:["guide"],policy:"cascade"});
  const detached = await store.head();
  expect(detached.elements.guide).toBeUndefined();
  expect(savedPart(detached).straightSlider).toBeUndefined();

  expect(await submit({type:"undo",revision:detach})).toMatchObject({
    status:"rejected", error:{code:"undo_refused",elementIds:["guide","shuttle"]},
  });
  expect(await store.head()).toBe(detached);
  expect(await store.changesSince(detached.revision)).toEqual([]);

  await commit({type:"undo",revision:remove});
  await commit({type:"undo",revision:detach});
  expect(savedPart(await store.head()).straightSlider).toEqual(attached);
});

it.each(["occupied-parent-frame", "cyclic-relation", "nested-relation"] as const)(
  "slider restoration: undo rejects a new %s in the restored draft", async reason => {
    const { store, submit, commit } = await sliderAuthority((await author()).head);
    await commit({type:"copy_elements",ids:["shuttle"],newIds:["copy"],delta:{x:0,y:600}});
    await commit({type:"set_straight_slider",childId:"shuttle",attachment});
    const detach = await commit({type:"set_straight_slider",childId:"shuttle",attachment:null});
    // The later change only writes a different part, so normal undo overlap
    // checks cannot detect its interaction with the original attachment.
    const conflict = await commit(reason === "occupied-parent-frame"
      ? {type:"set_straight_slider",childId:"copy",attachment}
      : {type:"set_straight_slider",childId:"guide",attachment:{
        ...attachment,childFrame:"Rail",parent:{partId:reason === "cyclic-relation" ? "shuttle" : "copy",frame:"Shoe"},
      }});
    const before = await store.head();
    expect(await submit({type:"undo",revision:detach})).toMatchObject({
      status:"rejected",error:{code:"undo_refused",message:expect.stringContaining(reason)},
    });
    expect(await store.head()).toBe(before);
    expect(await store.changesSince(before.revision)).toEqual([]);

    await commit({type:"undo",revision:conflict});
    await commit({type:"undo",revision:detach});
    expect(savedPart(await store.head()).straightSlider).toEqual(attachment);
  },
);

it("slider restoration: undo restores the exact attachment if the guide is still present", async () => {
  const { authority, store, commit } = await sliderAuthority((await author()).head);
  await commit({type:"set_straight_slider",childId:"shuttle",attachment});
  await commit({type:"park_straight_slider",childId:"shuttle",at:"Transfer"});
  const before = await store.head();
  const detach = await commit({type:"set_straight_slider",childId:"shuttle",attachment:null});
  expect(savedPart(await store.head()).straightSlider).toBeUndefined();

  authority.setUpgradePolicy((f) => f !== PARTS_SAVED_SLIDER_FEATURE);
  await commit({type:"undo",revision:detach});
  const restored = await store.head();
  const values = ({version:_version,authoredRev:_authoredRev,...rest}:PartInstance)=>rest;
  expect(values(savedPart(restored))).toEqual(values(savedPart(before)));
  expect(restored.elements.guide).toEqual(before.elements.guide);
});

it("slider restoration: undo of an unrelated pose edit leaves an unchanged historic reference alone", async () => {
  const model = await author();
  direct(model);
  const elements = {...model.head.elements};
  delete elements.guide; // Historic/imported input, not a new reference made by undo.
  const { store, commit } = await sliderAuthority({...model.head,elements});
  const original = savedPart(await store.head());
  const move = await commit({type:"move_elements",ids:["shuttle"],delta:{x:0,y:60}});
  await commit({type:"undo",revision:move});
  const restored = await store.head();
  expect(restored.elements.guide).toBeUndefined();
  expect(savedPart(restored).straightSlider).toEqual(original.straightSlider);
  expect(savedPart(restored).position).toEqual(original.position);
});

it("checks the repeated post at its virtual placement even when the original misses", async () => {
  const m = await author();
  direct(m);
  m.ok({ type:"create_group", groupId:"g-unit", name:"Unit 001" });
  m.ok({ type:"assign_elements_to_group", ids:["post"], groupId:"g-unit" });
  expect(proof(await read(m)).answer.state).toBe("clear");
  m.ok({ type:"set_group_typical", groupId:"g-unit", mark:"001", basePoint:{x:0,y:0},
    copies:[{mark:"002",offset:{x:0,y:-450}}] });
  expect(proof(await read(m)).answer.contacts).toEqual([{obstacleId:"g-unit#002/post",enterMm:1140,exitMm:1660}]);
});

it("counts closed grazing contact after composing the guide and shoe rotations", async () => {
  const m = await author();
  direct(m);
  m.ok({type:"move_elements",ids:["post"],delta:{x:0,y:-360}});
  incident(await read(m),1140,1660);
});
