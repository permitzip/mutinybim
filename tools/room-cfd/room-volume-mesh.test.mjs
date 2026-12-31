// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { roomVolumeMesh } from "../../packages/bim-pack-mechanical/src/airflow/room-volume-mesh.ts";

const native = { skip:process.env.WM_PROJECT_VERSION !== "14" };
for (const [name,points,volume] of [
  ["notched",[[0,0],[4,0],[4,2],[2,2],[2,4],[0,4]],36],
  ["oblique",[[0,0],[4,0],[4,4],[2,3],[0,4]],42],
  ["rotated",[[0,1],[2,0],[3,2],[1,3]],15],
]) {
  test("OpenFOAM verifies the "+name+" room volume and face topology",native,async t => {
    const outline = points.map(([x,y]) => ({ x:2000+x*1000, y:1000+y*1000 }));
    const elements = [
      {kind:"level",id:"level",name:"Ground",elevationMm:3600},
      {kind:"space",id:"s",number:"S",name:"Space",levelId:"level",bounds:{kind:"outline",outline},origin:{kind:"drawn"}},
      {kind:"ceiling",id:"lid",levelId:"level",outline,form:"flat",heightMm:3000},
    ];
    const source = {modelId:"synthetic",revision:1,settings:DEFAULT_SETTINGS,connections:[],
      elements:Object.fromEntries(elements.map(e=>[e.id,{version:1,authoredRev:{},...e}]))};
    const mesh = roomVolumeMesh(source,{spaceId:"s",maxCellM:0.5,maxCells:10000});
    assert.equal(mesh.status,"review",mesh.refused);
    const cwd = await mkdtemp(join(tmpdir(),"irregular-room-"));
    t.after(()=>rm(cwd,{recursive:true,force:true}));
    const system = join(cwd,"system");
    await mkdir(system);
    await mkdir(join(cwd,"constant"));
    await writeFile(join(system,"blockMeshDict"),mesh.blockMeshDict);
    const control = "application foamRun; startFrom startTime; startTime 0; stopAt endTime; endTime 1; deltaT 1; writeControl timeStep; writeInterval 1;";
    for (const file of ["controlDict","fvSchemes","fvSolution"]) {
      const header = "FoamFile { version 2.0; format ascii; class dictionary; object "+file+"; }\n";
      await writeFile(join(system,file),header+(file==="controlDict"?control:"")+"\n");
    }
    const options = {cwd,encoding:"utf8",timeout:30000};
    execFileSync("blockMesh",[],options);
    const check = execFileSync("checkMesh",[],options);
    assert.match(check,/Mesh OK\./);
    assert.equal(Number(check.match(/Total volume = ([\d.]+)/)?.[1]),volume);
    assert.equal(Number(check.match(/cells:\s+(\d+)/)?.[1]),mesh.cells);
    assert.equal(Number(check.match(/boundary patches:\s+(\d+)/)?.[1]),points.length+2);
  });
}
