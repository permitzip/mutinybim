/** @jest-environment node */
import type { ModelState, PartTypeDefinition, PartVisualAsset } from "@permitzip/bim-kernel";
import { isMoveAnswerCurrent, type MoveAnswer } from "@permitzip/bim-lint";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { DEFAULT_ELEVATIONS, elementSolids } from "../../bim-viewer-3d/src/native-geometry";
import { checks, defineScript, modelSliceSchema, runScript, sliceModel, units } from "../src";

const box:PartTypeDefinition={
  familyName:"Move integration",typeName:"Rectangular solid",category:"generic",typeParams:[],typeValues:{},instanceParams:[],
  geometry:[{kind:"box",center:[0,0,0],size:[100,100,100]}],symbol:[{kind:"rect",center:[0,0],size:[100,100]}],
  connectors:[],tagFields:[],source:{kind:"builtin",libraryVersion:"1"},
};
const proof=defineScript({kind:"layout",parameters:{},reads:{all:true},run(ctx){
  ctx.report("answer",checks.move(ctx,{partId:"probe",kind:"slide",localAxis:[1,0,0],from:units.mm(0),to:units.mm(2000)}));
}});
async function measure(model:ModelState):Promise<MoveAnswer> {
  const r=await runScript(proof,{slice:sliceModel(model,{all:true},[],[],{}, {moveLinkInventoryComplete:true,linkedSources:[]}),
    values:{},scriptHash:"sha256:move-view-integration"});
  if(r.report?.[0]?.label!=="answer")throw new Error(JSON.stringify(r));
  return r.report[0].value as unknown as MoveAnswer;
}

function scene(){
  const m=twoLevels("move-view-integration");
  m.ok({type:"place_part",partId:"probe",typeId:"probe-type",partType:box,levelId:"L1",
    position:{x:1400,y:3200},offsetMm:1000});
  return m;
}

it("a #882 visualOnly asset is handed to the renderer, but the authored body is still the obstacle",async()=>{
  const make=(bodyY:number,visualAsset?:PartVisualAsset)=>{
    const m=scene();
    m.ok({type:"place_part",partId:"guard",typeId:"guard-type",partType:{...box,visualAsset},levelId:"L1",
      position:{x:2600,y:bodyY},offsetMm:1000});
    return m.head;
  };
  const cosmetic={format:"glb",uri:"/fixtures/moves-presentation-only.glb",offsetMm:[0,-1300,0]} satisfies PartVisualAsset;
  const assetInPath=make(4500,cosmetic);
  // Native geometry passes rendering metadata through; no remote asset is
  // loaded by the proof, and a cosmetic offset cannot move the body itself.
  const draw=elementSolids(assetInPath.elements.guard!,DEFAULT_ELEVATIONS,assetInPath);
  expect(draw).toHaveLength(1);
  expect(draw[0]?.visualAsset).toEqual(cosmetic);
  expect((await measure(assetInPath)).state).toBe("clear");
  const base=await measure(make(3200));
  const assetOutOfPath=await measure(make(3200,cosmetic));
  expect(assetOutOfPath.contacts).toEqual([{obstacleId:"guard",enterMm:1100,exitMm:1300}]);
  expect(assetOutOfPath.contacts).toEqual(base.contacts);
  expect(assetOutOfPath.basis.geometryKey).toBe(base.basis.geometryKey);
});

describe("material-split drawing is not different authored geometry",()=>{
  it("reports a closed exact wall witness while the viewer draws both material halves",async()=>{
    const m=scene();
    m.ok({type:"create_element",elementId:"wall",kind:"wall",levelId:"L1",
      placement:{kind:"line",start:{x:2600,y:2700},end:{x:2600,y:3700}},size:{heightMm:2000,thicknessMm:200}});
    const before=await measure(m.head);
    m.ok({type:"set_element_values",elementIds:["wall"],values:{
      "material.exterior_id":"architecture.brick_red","material.interior_id":"architecture.gypsum_partition",
    }});
    const drawn=elementSolids(m.head.elements.wall!,DEFAULT_ELEVATIONS,m.head);
    expect(drawn.map(s=>s.materialId).sort()).toEqual(["architecture.brick_red","architecture.gypsum_partition"]);
    const after=await measure(m.head);
    expect(after.state).toBe("blocked");
    expect(after.contacts).toEqual([{obstacleId:"wall",enterMm:1050,exitMm:1350}]);
    expect(after.contacts).toEqual(before.contacts);
  });

  it("keeps the whole slab authority while #882 splits top and bottom appearances",async()=>{
    const m=scene();
    m.ok({type:"create_level",levelId:"slab-level",name:"Probe-high slab",elevationMm:1020});
    m.ok({type:"create_element",elementId:"slab",kind:"slab",levelId:"slab-level",
      placement:{kind:"area",outline:[{x:2520,y:3000},{x:2680,y:3000},{x:2680,y:3400},{x:2520,y:3400}]},
      size:{thicknessMm:200}});
    const before=await measure(m.head);
    m.ok({type:"set_element_values",elementIds:["slab"],values:{
      "material.top_id":"architecture.wood_oak","material.bottom_id":"architecture.concrete_slab",
    }});
    const drawn=elementSolids(m.head.elements.slab!,DEFAULT_ELEVATIONS,m.head);
    expect(drawn.map(s=>s.materialId).sort()).toEqual(["architecture.concrete_slab","architecture.wood_oak"]);
    const after=await measure(m.head);
    expect(after.state).toBe("blocked");
    expect(after.contacts).toEqual([{obstacleId:"slab",enterMm:1070,exitMm:1330}]);
    expect(after.contacts).toEqual(before.contacts);
  });
});

it("recomputes Clear → Blocked → Clear after accepted obstacle edits on the integrated base",async()=>{
  const m=scene();
  m.ok({type:"place_part",partId:"stop",typeId:"stop-type",partType:box,levelId:"L1",
    position:{x:2600,y:4500},offsetMm:1000});
  const out=await measure(m.head);
  expect(out.prefix).toEqual({distanceMm:2000,includesLimit:true,limits:[]});
  m.ok({type:"move_elements",ids:["stop"],delta:{x:0,y:-1300}});
  const occupied=await measure(m.head);
  expect(occupied.state).toBe("blocked");
  expect(occupied.contacts).toEqual([{obstacleId:"stop",enterMm:1100,exitMm:1300}]);
  expect(occupied.prefix.includesLimit).toBe(false);
  expect(occupied.basis.revision).toBe(out.basis.revision+1);
  expect(isMoveAnswerCurrent(out,occupied)).toBe(false);
  m.ok({type:"move_elements",ids:["stop"],delta:{x:0,y:1300}});
  const again=await measure(m.head);
  expect(again.state).toBe("clear");
  expect(again.basis.revision).toBe(occupied.basis.revision+1);
  expect(again.basis.geometryKey).toBe(out.basis.geometryKey);
  expect(isMoveAnswerCurrent(out,again)).toBe(false);
});

it("an empty linked source survives host-to-runner serialization: unloaded stays Not proven, verified empty can read Clear", async () => {
  const model = scene().head;
  const viaRunner = async (source: { modelId: string; label: string; elements: []; revision: string; verifiedEmpty?: true }) => {
    const slice = sliceModel(model, { all: true }, [], [], {}, { moveLinkInventoryComplete: true, linkedSources: [source] });
    // The runner reads the slice from JSON and validates it, as bim_run_script does.
    const parsed = modelSliceSchema.parse(JSON.parse(JSON.stringify(slice)));
    const r = await runScript(proof, { slice: parsed, values: {}, scriptHash: "sha256:move-empty-source" });
    if (r.report?.[0]?.label !== "answer") throw new Error(JSON.stringify(r));
    return r.report[0].value as unknown as MoveAnswer;
  };
  const unloaded = await viaRunner({ modelId: "arch", label: "Architecture", elements: [], revision: "v7" });
  const verified = await viaRunner({ modelId: "arch", label: "Architecture", elements: [], revision: "v7", verifiedEmpty: true });
  expect(unloaded.state).toBe("not-proven");
  expect(unloaded.unresolved).toContain("arch/$unloaded");
  expect(verified.state).toBe("clear");
  // Same link id, revision and empty body list, yet the receipts differ.
  expect(verified.basis.geometryKey).not.toBe(unloaded.basis.geometryKey);
});
