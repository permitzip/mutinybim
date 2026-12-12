import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { ModelState } from "@permitzip/bim-kernel";
import { createBimToolServer, LOCAL_SCHEMAS } from "@permitzip/bim-mcp";
import { createLocalHost, LOCAL_RUNS_WHERE, startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { isSliderCheckCurrent, type SavedSliderRead } from "@permitzip/bim-script";
import { modelFileText, parseModelFile } from "../../packages/bim-cli/src/model-file";

type ObjectRow = Record<string,unknown>;
const repoRoot=process.cwd();
const oldFile=process.argv[2];
const newFile=process.argv[3];
const folder=process.argv[4];
const angle=Number(process.argv[5]??37);
const checked=(row:SavedSliderRead)=>{
  const proof=row.check;
  assert.ok(proof?.state==="checked",JSON.stringify(row));
  return proof;
};
const near=(actual:number|undefined,expected:number)=>assert.ok(actual!==undefined && Math.abs(actual-expected)<.004,`${actual} != ${expected}`);

async function withSyntheticHost<T>(model:ModelState, native:boolean, run:(call:(name:string,args:ObjectRow)=>Promise<ObjectRow>,head:()=>Promise<ModelState>)=>Promise<T>):Promise<T> {
  const models=startInMemoryModelServer(native?{nativeOnlySeedSet:true}:{});
  await models.seed(model);
  const host=createLocalHost({server:models,repoRoot,approve:"auto"});
  const tools=createBimToolServer({host,schemas:LOCAL_SCHEMAS,runsWhere:LOCAL_RUNS_WHERE});
  const client=new Client({name:"saved-slider-proof",version:"1"});
  const [a,b]=InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([tools.connect(a),client.connect(b)]);
    return await run(async(name,args)=>{
      const response=await client.callTool({name,arguments:args});
      const txt=(response.content as {text?:string}[])[0]?.text;assert.ok(txt);
      return JSON.parse(txt) as ObjectRow;
    },async()=>{const head=await models.head(model.modelId);assert.ok(head);return head;});
  } finally {
    await client.close();await tools.close();host.dispose();await models.close();
  }
}

async function main(){
  assert.ok(oldFile && newFile && folder,"Usage: node --import tsx tools/workcell-replay/verify-persistence.ts <old.model.json> <installed.model.json> <output-dir> [angle]");
  installFirstPartyAddOns();
  await mkdir(folder,{recursive:true});
  const generic=await readFile("tools/workcell-replay/read-saved-slider.ts","utf8");
  const mutate=await readFile("tools/workcell-replay/persist-slider.ts","utf8");
  const old=parseModelFile(await readFile(oldFile,"utf8"),oldFile);
  const persisted=parseModelFile(await readFile(newFile,"utf8"),newFile);
  const report=(json:ObjectRow)=>(json.report as {value:SavedSliderRead}[])[0]!.value;
  const preview=(call:(name:string,args:ObjectRow)=>Promise<ObjectRow>,modelId:string,source:string,values:ObjectRow)=>
    call("bim_run_script",{model_id:modelId,script:{source},values});
  const check=(call:(name:string,args:ObjectRow)=>Promise<ObjectRow>,modelId:string)=>
    preview(call,modelId,generic,{child:"shuttle"}).then(r=>{assert.equal(r.status,"reported",JSON.stringify(r));return report(r);});
  const oldRead=await withSyntheticHost(old,true,call=>check(call,old.modelId));
  assert.equal(oldRead.status.state,"absent");
  const unseen=await withSyntheticHost(persisted,false,call=>check(call,persisted.modelId));
  assert.equal(checked(unseen).answer.state,"not-proven");
  assert.deepEqual(checked(unseen).answer.unresolved,["$linked-inventory"]);

  const stages=await withSyntheticHost(persisted,true,async(call,head)=>{
    // Only the generic reader source and child id are supplied for this
    // first read after reboot. Mutating fixture source isn't used until later.
    const loaded=await check(call,persisted.modelId);
    assert.equal(loaded.status.state,"aligned");
    assert.equal(checked(loaded).answer.state,"clear");
    const edit=async(action:string)=>{
      const before=await head();
      const p=await preview(call,persisted.modelId,mutate,{action,angle});
      assert.equal(p.status,"previewed",JSON.stringify(p));
      const applied=await call("bim_apply_output",(p.apply_with as {args:ObjectRow}).args);
      assert.equal(applied.status,"saved",JSON.stringify(applied));
      assert.equal((await head()).revision,before.revision+1);
      return check(call,persisted.modelId);
    };
    const blocked=await edit("post-in");
    near(checked(blocked).answer.firstContactMm ?? undefined,1140);
    const needsWidth=await edit("width");
    assert.equal(needsWidth.status.state,"needs-realignment");assert.equal(needsWidth.check,null);
    const wide=await edit("park");near(checked(wide).answer.firstContactMm ?? undefined,940);
    const needsGuide=await edit("parent");
    assert.equal(needsGuide.status.state,"needs-realignment");assert.equal(needsGuide.check,null);
    const aligned=await edit("park");near(checked(aligned).answer.firstContactMm ?? undefined,1140);
    assert.equal(isSliderCheckCurrent(checked(blocked),checked(aligned)),false);
    const transfer=await edit("transfer");
    assert.equal(transfer.status.state,"aligned");
    if(transfer.status.state === "aligned")assert.equal(transfer.status.attachment.parked,"Transfer");
    const transferModel=await head();
    await writeFile(join(folder,"transfer-parked.model.json"),modelFileText(transferModel));
    const lost=await edit("remove-frame");
    assert.equal(lost.status.state,"unresolved");assert.equal(lost.check,null);
    return {loaded,blocked,needsWidth,wide,needsGuide,aligned,transfer,lost};
  });
  const parkedPath=join(folder,"transfer-parked.model.json");
  const reopened=parseModelFile(await readFile(parkedPath,"utf8"),parkedPath);
  const afterRestart=await withSyntheticHost(reopened,true,call=>check(call,reopened.modelId));
  assert.deepEqual(afterRestart,stages.transfer);
  await writeFile(join(folder,"saved-slider-evidence.json"),JSON.stringify({format:"mutiny.saved-slider-replay.v1",angle,oldRead,unseen,stages,afterRestart},null,2)+"\n");
  console.log(`Native-only local MCP ${angle}°: uncompanioned baseline absent, CLI-installed saved file read by child ID only; width/rail movement require explicit repark, rotated Transfer pose preserved after second reboot, missing frame unresolved.`);
}
void main().catch(err=>{console.error(err);process.exitCode=1;});
