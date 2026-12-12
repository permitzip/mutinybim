import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { createBimToolServer, LOCAL_SCHEMAS } from "@permitzip/bim-mcp";
import { createLocalHost, LOCAL_RUNS_WHERE, startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { isSliderCheckCurrent, type SliderCheck } from "@permitzip/bim-script";
import { modelFileText, parseModelFile } from "../../packages/bim-cli/src/model-file";

type Body = Record<string,unknown>;
const repoRoot = process.cwd();
const sourcePath = join(repoRoot, "tools/workcell-replay/workcell.ts");
const seed = (angle: number):ModelState => ({ modelId:`workcell-${angle}`,revision:asRevision(0),settings:DEFAULT_SETTINGS,elements:{},connections:[] });
const checked = (s:SliderCheck) => { assert.equal(s.state,"checked"); if(s.state !== "checked") throw Error(JSON.stringify(s)); return s; };
const near = (actual:number|undefined, expected:number) => { assert.ok(actual !== undefined && Math.abs(actual-expected) < .004, `${actual} != ${expected}`); };

// This host is explicitly native-only only for these generated empty/fixture
// models. A negative control reruns a known blocked snapshot without this
// attestation; parser or absence of external data does not certify completeness.
async function withHost<T>(model:ModelState, source:string, angle:number, native:boolean,
  run:(step:(action:string,apply?:boolean)=>Promise<{slide:SliderCheck,revision:number,steps:number}>, head:()=>Promise<ModelState>)=>Promise<T>):Promise<T> {
  const models = startInMemoryModelServer(native ? { nativeOnlySeedSet:true } : {});
  await models.seed(model);
  const host = createLocalHost({ server:models,repoRoot,approve:"auto" });
  const server = createBimToolServer({ host,schemas:LOCAL_SCHEMAS,runsWhere:LOCAL_RUNS_WHERE });
  const client = new Client({ name:"synthetic-workcell-replay",version:"1" });
  const [a,b] = InMemoryTransport.createLinkedPair();
  const head = async () => {
    const current = await models.head(model.modelId);
    assert.ok(current);
    return current;
  };
  const call = async (name:string, args:Body):Promise<Body> => {
    const result = await client.callTool({name,arguments:args});
    const content = (result.content as {text?:string}[])[0]?.text;
    assert.ok(content,`No result for ${name}`);
    return JSON.parse(content) as Body;
  };
  try {
    await Promise.all([server.connect(a),client.connect(b)]);
    const analysis = await call("bim_check_output",{script:{source}});
    assert.deepEqual(analysis.findings, []);
    return await run(async(action,apply=false)=>{
      const before = await head();
      const preview = await call("bim_run_script",{model_id:model.modelId,script:{source}, values:{action,angle}});
      assert.equal(preview.status,apply?"previewed":"reported",JSON.stringify(preview));
      const reports = preview.report as {label:string,value:SliderCheck}[];
      const slide = reports.find(r=>r.label==="slide")?.value;
      assert.ok(slide,JSON.stringify(preview));
      if (apply) {
        const receipt = await call("bim_apply_output",(preview.apply_with as {args:Body}).args);
        assert.equal(receipt.status,"saved",JSON.stringify(receipt));
      }
      const after = await head();
      assert.equal(after.revision,before.revision+(apply?1:0));
      return {slide,revision:after.revision,steps:Number(preview.steps??0)};
    },head);
  } finally {
    await client.close(); await server.close(); host.dispose(); await models.close();
  }
}

async function main() {
  installFirstPartyAddOns();
  const dest = resolve(process.argv[2] ?? ".");
  assert.notEqual(dest,repoRoot,"Pass a separate writable output directory.");
  await mkdir(dest,{recursive:true});
  const source = await readFile(sourcePath,"utf8");
  const receipts:Body = {format:"mutiny.workcell-replay.v1", fixture:"synthetic transfer bay", diagnostics:"in-process local MCP with real local script runner, authority preview/apply and CLI model-file format", angles:{}};
  const angles = receipts.angles as Body;
  for (const angle of [0,37]) {
    const file = join(dest,`workcell-${angle}.model.json`);
    const author = await withHost(seed(angle),source,angle,true,async(step,head)=>{
      const receipt = await step("author",true);
      const authored = await head();
      await writeFile(file,modelFileText(authored));
      return receipt;
    });
    const reopened = parseModelFile(await readFile(file,"utf8"),file);
    assert.equal(reopened.revision,1);
    const anglesRun = await withHost(reopened,source,angle,true,async(step,head)=>{
      const clear = await step("check");
      assert.equal(checked(clear.slide).answer.state,"clear");
      await step("post-in",true);
      const blocked = await step("check");
      const post = checked(blocked.slide).answer.contacts[0];
      assert.equal(post?.obstacleId,"post"); near(post?.enterMm,1140); near(post?.exitMm,1660);
      const from = await step("home-only"), to = await step("transfer-only");
      assert.equal(checked(from.slide).answer.state,"clear");
      assert.equal(checked(to.slide).answer.state,"clear");
      const blockedSnapshot = await head();
      await writeFile(join(dest,`workcell-${angle}-blocked.model.json`),modelFileText(blockedSnapshot));
      assert.equal(isSliderCheckCurrent(clear.slide,blocked.slide),false);
      await step("width",true);
      const width = await step("check");
      near(checked(width.slide).answer.firstContactMm ?? undefined,940);
      assert.equal(isSliderCheckCurrent(blocked.slide,width.slide),false);
      await step("vendor",true);
      const vendor = await step("check");
      near(checked(vendor.slide).answer.firstContactMm ?? undefined,1070);
      await step("post-out",true);
      const again = await step("check");
      assert.equal(checked(again.slide).answer.state,"clear");
      await step("no-frame",true);
      const noFrame = await step("check");
      assert.deepEqual(noFrame.slide,{state:"unresolved",problem:{reason:"missing-frame",endpoint:"child",partId:"shuttle",frame:"Shoe"},answer:null});
      return {author,clear,blocked,from,to,width,vendor,again,noFrame,blockedSnapshot};
    });
    const {blockedSnapshot,...stages}=anglesRun;
    const unattested = await withHost(blockedSnapshot,source,angle,false,async step=>step("check"));
    assert.equal(checked(unattested.slide).answer.firstContactMm,null);
    assert.deepEqual(checked(unattested.slide).answer.unresolved,["$linked-inventory"]);
    angles[String(angle)] = {...stages,unattested};
    console.log(`angle ${angle}: save/reopen, clear → blocked ${checked(stages.blocked.slide).answer.firstContactMm!.toFixed(3)} → clear; changed width, replacement, both endpoints and missing frame verified`);
  }
  await writeFile(join(dest,"workcell-evidence.json"),JSON.stringify(receipts,null,2)+"\n");
}
void main().catch(err=>{console.error(err);process.exitCode=1;});
