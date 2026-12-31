// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { roomMesh } from "../src/airflow/room-mesh";
import { roomVolumeMesh, roomVolumeMeshRead } from "../src/airflow/room-volume-mesh";

const spec = { spaceId:"s", maxCellM:0.5, maxCells:288 };
const corners = [[0,0],[4,0],[4,2],[2,2],[2,4],[0,4]] as const;
function room(points: readonly (readonly [number,number])[], elevationMm = 3600): ModelState {
  const outline = points.map(([x,y]) => ({ x:2000+x*1000, y:1000+y*1000 }));
  const levelId = asElementId("floor-1");
  const elements: BimElement[] = [
    { kind:"level", id:levelId, version:1, authoredRev:{}, name:"Level", elevationMm },
    { kind:"space", id:asElementId("s"), version:1, authoredRev:{}, number:"A", name:"Room", levelId,
      bounds:{ kind:"outline", outline }, origin:{ kind:"drawn" } },
    { kind:"ceiling", id:asElementId("lid"), version:1, authoredRev:{}, levelId, outline, form:"flat", heightMm:3000 },
  ];
  return { modelId:"study", revision:asRevision(12), settings:DEFAULT_SETTINGS, connections:[],
    elements:Object.fromEntries(elements.map(e => [e.id,e])) };
}

it("preserves a concavity, source walls, absolute placement and a closed mesh at the exact budget", () => {
  const source = room(corners);
  const result = roomVolumeMesh(source,spec);
  if ("refused" in result) throw Error(result.refused);
  // Three 2 × 2 × 3 m quadrants at 0.5 m spacing. Never fill the missing fourth.
  expect(result).toMatchObject({ status:"review", revision:12, originM:[2,1,3.6], volumeM3:36, blocks:3, cells:288 });
  expect(result.blockMeshDict).not.toContain("(4 4 0)");
  expect(result.blockMeshDict.match(/hex .*\(4 4 6\)/g)).toHaveLength(3);
  expect(result.patches.map(p => p.surfaceId).sort()).toEqual([
    "s:floor","s:roof",...corners.map((_,i) => "s:wall:"+i),
  ]);
  expect(result.blockMeshDict).not.toContain("s:wall");
  expect(roomVolumeMesh(source,spec)).toEqual(result);
  expect(roomVolumeMesh(source,{...spec,maxCells:287})).toHaveProperty("refused");
  expect(roomMesh(source,spec)).toHaveProperty("refused");
});

it("keeps oblique walls and does not fill in a non-orthogonal notch", () => {
  // 4 × 4 rectangle minus a 4 × 1 triangle, all 3 m high.
  const model = room([[0,0],[4,0],[4,4],[2,3],[0,4]],-2000);
  const result = roomVolumeMesh(model,{...spec,maxCells:10000});
  if ("refused" in result) throw Error(result.refused);
  expect(result.volumeM3).toBeCloseTo(42,8);
  expect(result.blocks).toBe(9);
  expect(result.patches).toHaveLength(7);
  expect(result.originM).toEqual([2,1,-2]);
  expect(result.blockMeshDict).toContain("(2 3 3)");
  expect(result.review.join(" ")).toContain("checkMesh");
});

it("requires full read scope and refuses unsupported shapes and untrusted extra inputs", () => {
  const source = room(corners);
  const run = roomVolumeMeshRead.run;
  expect(run(source,spec)).toEqual({refused:expect.stringContaining("reads.all")});
  expect(run(source,spec,{complete:false,holdsAll:() => true})).toHaveProperty("refused");
  expect(run(source,spec,{complete:true,holdsAll:() => true})).toMatchObject({status:"review",cells:288});
  expect(roomVolumeMesh(room([[0,0],[4,3],[4,0],[0,3]]),spec)).toHaveProperty("refused");
  for (const bad of [{spaceId:"missing"},{maxCellM:0},{maxCellM:NaN},{maxCells:2_000_001},{approved:true},{vertices:[]}]) {
    expect(roomVolumeMesh(source,{...spec,...bad})).toHaveProperty("refused");
  }
});

it("retains each source wall when two collinear walls share a ceiling edge", () => {
  const model = room([[0,0],[4,0],[4,3],[0,3]]);
  const pieces: BimElement[] = [0,1].map((i): BimElement => {
    const start = {x:2000+i*2000,y:1000}, end = {x:start.x+2000,y:1000};
    return {
      kind:"wall", id:asElementId("partition-"+i), version:1, authoredRev:{},
      partition:{level:"Level",zone:"A",discipline:"architecture"},
      placement:{kind:"line",levelId:asElementId("floor-1"),start,end,startOffsetMm:0,endOffsetMm:0,lateral:"center",vertical:"bottom"},
      start,end,height:3000,thickness:200,wallType:"Exterior",
    };
  });
  const elements = {...model.elements,...Object.fromEntries(pieces.map(e => [e.id,e]))};
  const result = roomVolumeMesh({...model,elements},spec);
  if ("refused" in result) throw Error(result.refused);
  expect(result).toMatchObject({cells:288,blocks:2,volumeM3:36});
  expect(result.patches.map(p => p.sourceElementId)).toEqual(expect.arrayContaining(["partition-0","partition-1"]));
});
