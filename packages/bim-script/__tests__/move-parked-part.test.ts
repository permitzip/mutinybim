/** @jest-environment node */
import { MeshCache } from "@permitzip/bim-geometry";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import {
  exampleFoldingLeaves, isPartModel3, mountPoint, partToWorld, setImportedBodySource, setPartMeshProvider,
  type ModelState, type PartMount, type PartTypeDefinition, type PartTypeElement, type Vec3,
} from "@permitzip/bim-kernel";
import { isMoveAnswerCurrent, type MoveAnswer } from "@permitzip/bim-lint";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import type { Convex, P3 } from "../../bim-lint/src/geometry/convex";
import { moveParkedModeledPart } from "../../bim-lint/src/move-parked-part";
import { DEFAULT_ELEVATIONS, elementSolids, type Solid } from "../../bim-viewer-3d/src/native-geometry";
import { checks, defineScript, runScript, sliceModel, units } from "../src";

const fold=exampleFoldingLeaves();
const box:PartTypeDefinition={...fold,model:undefined,positions:undefined,familyName:"Test probe",typeName:"Test probe",
  typeParams:[],typeValues:{},instanceParams:[],symbol:[{kind:"rect",center:[0,0],size:[20,20]}],geometry:[{kind:"box",center:[0,0,0],size:[20,20,20]}]};
const proof = (partId="probe")=>defineScript({kind:"layout",parameters:{},reads:{all:true},run(ctx){
  ctx.report("answer",checks.move(ctx,{partId,kind:"slide",localAxis:[1,0,0],from:units.mm(0),to:units.mm(2000)}));
}});
async function measure(model:ModelState,partId="probe") {
  const result=await runScript(proof(partId),{slice:sliceModel(model,{all:true},[],[],{}, {moveLinkInventoryComplete:true,linkedSources:[]}),
    values:{},scriptHash:"sha256:parked-fold"});
  if(result.report?.[0]?.label!=="answer")throw new Error(JSON.stringify(result));
  return result.report[0].value as unknown as MoveAnswer;
}

function fixture(rotationDeg=0,mount?:PartMount,q=0,shift:Vec3=[0,0,0],probeY=300,probeZ=1000){
  const m=twoLevels("parked-fold");
  const position={x:shift[0],y:shift[1]};
  m.ok({type:"place_part",partId:"fd",typeId:"fd-type",partType:fold,levelId:"L2",
    position,rotationDeg,offsetMm:shift[2],mount,values:{fold_q:q},mark:"FD-1"});
  // Rigidly move the comparison probe along with the door, not through a
  // conveniently different gap after the mount/turn.
  const [x,y,z]=mountPoint(mount,[-100,probeY,probeZ]);
  m.ok({type:"place_part",partId:"probe",typeId:"probe-type",partType:box,levelId:"L2",
    position:partToWorld({position,rotationDeg},{x,y}),rotationDeg,offsetMm:shift[2]+z,mount,mark:"PROBE"});
  return m;
}
const foldTo=(m:ReturnType<typeof fixture>,q:number)=>
  m.ok({type:"set_parameters",id:"fd",scope:"instance",values:{fold_q:q}});

function withType(m:ModelState,fn:(def:PartTypeDefinition)=>PartTypeDefinition):ModelState {
  const def=m.elements["fd-type"];
  if (def?.kind!=="part_type")throw new Error("missing type");
  const upd:PartTypeElement={...def,definition:fn(def.definition)};
  return {...m,elements:{...m.elements,[upd.id]:upd}};
}

describe("saved modeled obstacle via typed checks.move",()=>{
  it("the accepted fold edit invalidates the receipt and changes which probe poses are clear",async()=>{
    const m=fixture();
    const closed=await measure(m.head);
    expect(closed.state).toBe("clear");
    expect(closed.coverage.find(c=>c.id==="fd")).toMatchObject({grade:"outer",reason:"saved-modeled-rectangular-extrusion-envelope"});
    const initial=m.head.revision;
    foldTo(m,0.5);
    const half=await measure(m.head);
    expect(half.state).toBe("not-proven");
    // Analytic point inside the first 45° leaf: (285,300,1000)
    // maps back to longitudinal +413.66 mm and lateral +10.61 mm.
    // The moving 20 mm box's centre crosses it 385 mm into the stroke.
    const span=half.unresolvedEvidence.find(row=>row.obstacleId==="fd")?.possibleSpanMm;
    expect(span).not.toBeNull();
    expect(span?.[0]).toBeLessThan(385);
    expect(span?.[1]).toBeGreaterThan(385);
    expect(half.contacts).toEqual([]);
    expect(half.firstContactMm).toBeNull();
    expect(half.basis.revision).toBe(initial+1);
    expect(isMoveAnswerCurrent(closed,half)).toBe(false);
    expect(closed.basis.geometryKey).not.toBe(half.basis.geometryKey);
    expect(isMoveAnswerCurrent(half,await measure(m.head))).toBe(true);
    foldTo(m,0.1);
    const reopened=await measure(m.head);
    expect(reopened.state).toBe("clear");
    expect(isMoveAnswerCurrent(half,reopened)).toBe(false);
  });

  it.each([
    [37,"on_side",[-10000,20000,1800]],
    [123,"turned_over",[10000,20000,600]],
    [270,undefined,[-30000,-20000,2800]],
  ] as const)("checks near/far normally authored mounts and turns %#",async (rotation,mount,shift)=>{
    const near=fixture(rotation,mount,0.5,shift);
    const far=fixture(rotation,mount,0.5,shift,1800);
    const n=await measure(near.head),f=await measure(far.head);
    expect(n.state).toBe("not-proven");
    expect(n.unresolvedEvidence[0]?.possibleSpanMm).not.toBeNull();
    expect(n.contacts).toEqual([]);
    expect(f.state).toBe("clear");
  });

  it("the same closed assembly never becomes an eligible mover",async()=>{
    const m=fixture();
    const a=await measure(m.head,"fd");
    expect(a.state).toBe("not-proven");
    expect(a.unresolved).toEqual(["fd"]);
    expect(a.contacts).toEqual([]);
  });

  it.each([
    ["curb", {curbMm:50}],
    ["intake", {intakes:{unknown:{kind:"screen"}}}],
    ["failed saved pose", {values:{fold_q:2}}],
    ["unknown mount", {mount:"legacy-turn"}],
    ["missing level", {levelId:"absent"}],
    ["explicit but unsupported host", {host:{kind:"element",elementId:"missing",stationMm:0}}],
    ["pending plane placement", {planeId:"unresolved-plane"}],
  ])("leaves %s unbounded even at an otherwise clear control",async (_label,edit)=>{
    const m=fixture(0,undefined,0,[0,0,0],1800).head;
    const a=await measure({...m,elements:{...m.elements,fd:{...m.elements.fd!,...edit} as unknown as ModelState["elements"][string]}});
    expect(a.state).toBe("not-proven");
    expect(a.unresolvedEvidence[0]).toMatchObject({obstacleId:"fd",earliestPossibleMm:0,possibleSpanMm:null});
    expect(a.contacts).toEqual([]);
  });

  it("refuses partial native coverage of a mixed feature family or detailed variant",async()=>{
    const m=fixture(0,undefined,0,[0,0,0],1800).head;
    for (const mutation of ["loft","curved-profile","detail-dependent"] as const) {
      const mixed=withType(m,def=>{
        const model=def.model!;
        if (!isPartModel3(model)) throw new Error("missing schema 3");
        const first=model.features[0]!;
        return {...def,model:{...model,
          features:mutation==="loft" ? [...model.features,{kind:"loft",id:"extra",name:"Extra",operation:"join",profiles:["first_outline","track_outline"]}]
            : mutation==="detail-dependent" ? [{...first,visibility:["fine"]},...model.features.slice(1)] : model.features,
          sketches:mutation==="curved-profile" ? model.sketches.map(s=>s.id==="first"
            ? {...s,entities:[{kind:"circle",id:"first_rect",center:"first_a",radius:20}]} : s) : model.sketches,
        }};
      });
      const a=await measure(mixed);
      expect(a.state).toBe("not-proven");
      expect(a.unresolvedEvidence[0]?.possibleSpanMm).toBeNull();
      expect(a.contacts).toEqual([]);
    }
  });

  it("does not promote imported content even when loaded",async()=>{
    const m=fixture(0,undefined,0,[0,0,0],1800).head;
    const mixed=withType(m,def=>{
      const model=def.model!;
      if(!isPartModel3(model))throw new Error("missing schema 3");
      return {...def,model:{...model,features:[...model.features,{kind:"imported",id:"vendor",name:"Vendor",
        operation:"join",body:{fileId:"synthetic",format:"glb",contentHash:"vendor-fixture",mmPerUnit:1},at:{x:0,y:0,z:0}}]}};
    });
    const unloaded=await measure(mixed);
    expect(unloaded.unresolvedEvidence[0]).toMatchObject({obstacleId:"fd",reason:"unloaded-imported-body",possibleSpanMm:null});
    const syntheticMesh={positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2]),triangleCount:1,
      bounds:{min:[0,0,0],max:[1,1,0]}} as const;
    setImportedBodySource({body:()=>syntheticMesh});
    try {
      const loaded=await measure(mixed);
      expect(loaded.state).toBe("not-proven");
      expect(loaded.unresolvedEvidence[0]).toMatchObject({obstacleId:"fd",possibleSpanMm:null});
      expect(loaded.contacts).toEqual([]);
      expect(isMoveAnswerCurrent(unloaded,loaded)).toBe(false);
    } finally {
      setImportedBodySource(null);
    }
  });
});

// The receiver is the actual viewer's native geometry entry point, including
// its f32 metre buffer and rotation. This test does not provide proof geometry
// or a mesh-derived box to the checker.
function inBox(p:P3,piece:Convex):boolean {
  const dot=(a:P3,b:P3)=>a.x*b.x+a.y*b.y+a.z*b.z;
  return piece.normals.every(n=>{
    const projecting=piece.points.map(q=>dot(q,n));
    const v=dot(p,n);
    return v>=Math.min(...projecting)&&v<=Math.max(...projecting);
  });
}
function drawnVertices(s:Solid):P3[] {
  const yaw=s.yaw,c=Math.cos(yaw),sin=Math.sin(yaw);
  const world=(x:number,y:number,z:number)=>({x:1000*(s.center[0]+x*c+z*sin),
    y:-1000*(s.center[2]-x*sin+z*c),z:1000*(s.center[1]+y)});
  if(s.mesh) {
    const out:P3[]=[];
    for(let i=0;i<s.mesh.positions.length;i+=3) {
      out.push(world(s.mesh.positions[i]!,s.mesh.positions[i+1]!,s.mesh.positions[i+2]!));
    }
    return out;
  }
  return [-0.5,0.5].flatMap(x=>[-0.5,0.5].flatMap(y=>[-0.5,0.5].map(z=>world(x*s.size[0],y*s.size[1],z*s.size[2]))));
}

it("encloses every actual FD-1 viewer vertex, track included, with or without provider",async()=>{
  const engine=await nodeManifoldEngine();
  let measured=0;
  for(const [q,angle,mount,shift] of [
    [0,0,undefined,[0,0,0]],[0.1,37,undefined,[0,0,0]],[0.5,37,"on_side",[-10000,20000,1800]],
    [0.5,123,"turned_over",[10000,20000,600]],[0.73,179,"on_side",[110000,-99000,3200]],
    [1,270,undefined,[-30000,-20000,2800]],
  ] as const) {
    const m=fixture(angle,mount,q,shift).head;
    const fd=m.elements.fd!,type=m.elements["fd-type"]!;
    if(fd.kind!=="part"||type.kind!=="part_type")throw new Error("missing fixture part");
    const pieces=moveParkedModeledPart(m,fd,type.definition);
    expect(pieces).toHaveLength(3);
    for(const loaded of [false,true]) {
      setPartMeshProvider(loaded?new MeshCache(engine):null);
      try {
        const solids=elementSolids(fd,DEFAULT_ELEVATIONS,m);
        expect(solids).toHaveLength(loaded?1:3);
        expect(solids[0]?.shape).toBe(loaded?"mesh":"box");
        const vertices=solids.flatMap(drawnVertices);
        expect(vertices).toHaveLength(24);
        expect(vertices.filter(v=>!pieces?.some(p=>inBox(v,p)))).toEqual([]);
        measured+=vertices.length;
      } finally {
        setPartMeshProvider(null);
      }
    }
  }
  expect(measured).toBe(288);
});

it("the actual native Showcase FD-1 has a complete parked-pose cover",async()=>{
  const model=createShowcaseDemoModel();
  const fd=model.elements["showcase-folding-door"]!;
  if(fd.kind!=="part")throw new Error("missing seeded FD-1");
  const t=model.elements[fd.typeId]!;
  if(t.kind!=="part_type")throw new Error("missing seeded FD-1 type");
  const pieces=moveParkedModeledPart(model,fd,t.definition);
  expect(pieces).toHaveLength(3);
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  try {
    const vertices=elementSolids(fd,DEFAULT_ELEVATIONS,model).flatMap(drawnVertices);
    expect(vertices).toHaveLength(24);
    expect(vertices.filter(v=>!pieces?.some(p=>inBox(v,p)))).toEqual([]);
  } finally {
    setPartMeshProvider(null);
  }
});
