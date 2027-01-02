// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portTemperature, terminalBudget } from "./terminal-ports.mjs";
import { thermalRoom } from "./thermal-foam.mjs";

const inlet = Object.freeze({id:"low",name:"low",kind:"supply",band:"low",flowM3s:0.1,areaM2:2,temperatureK:300});
const outlet = Object.freeze({id:"high",name:"high",kind:"exhaust",band:"high",flowM3s:0.1,areaM2:2});

test("a room rejects invalid specific heat before starting a worker or reading terminal meters",async ()=>{
  for (const specificHeatJkgK of [null,NaN,Infinity,-1,0,999.9,1400.1,"1005",{}]) {
    await assert.rejects(thermalRoom({specificHeatJkgK}),/specific heat/);
    assert.throws(()=>portTemperature(outlet,specificHeatJkgK),/specific heat/);
    await assert.rejects(terminalBudget("",[],0,1,1,specificHeatJkgK),/specific heat/);
  }
  for (const cp of [1000,1400]) assert.doesNotThrow(()=>portTemperature(inlet,cp));
});

test("simultaneous rooms use their own inlet film coefficient and sensible heat meters",async t=>{
  assert.equal(portTemperature(inlet),portTemperature(inlet,1005));
  assert.match(portTemperature(inlet,1200),/h uniform 72;/);
  const root = await mkdtemp(join(tmpdir(),"room-heat-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  async function meter(cp) {
    const cwd = join(root,String(cp));
    // Incoming air at 300 K reaches the face at 299 K. Diffusion carries the remaining wattage.
    for (const [port,kgS,faceK,q] of [[inlet,-0.12,299,-0.12*cp],[outlet,0.12,290,0]]) {
      for (const [key,value] of Object.entries({mass:kgS,thermal:kgS*faceK,q})) {
        const dir = join(cwd,"postProcessing",port.name+key,"0");
        await mkdir(dir,{recursive:true});
        await writeFile(join(dir,"surfaceFieldValue.dat"),"# Area : 2\n1 "+value+"\n");
      }
    }
    return specificHeatJkgK=>terminalBudget(cwd,[inlet,outlet],0,1,1,specificHeatJkgK);
  }
  const [dry,moist] = await Promise.all([meter(1005),meter(1200)]);
  const [baseline,humid,explicit] = await Promise.all([dry(),moist(1200),dry(1005)]);
  assert.deepEqual(baseline,explicit);
  for (const [result,cp] of [[baseline,1005],[humid,1200]]) {
    assert.ok(Math.abs(result.netJ-0.12*cp*10)<1e-8);
    assert.equal(result.openingJ,result.netJ);
    assert.equal(result.records[0].diffusiveJ,0.12*cp);
    assert.ok(Math.abs(result.records[0].temperatureK-299)<1e-8);
    assert.ok(Math.abs(result.records[1].temperatureK-290)<1e-8);
  }
  await assert.rejects(moist(),/inlet band sensible heat/);
});
