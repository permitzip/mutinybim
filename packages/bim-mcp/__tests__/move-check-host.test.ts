/** @jest-environment node */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DEFAULT_SETTINGS, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { createBimToolServer, LOCAL_SCHEMAS } from "../src";
import { createLocalHost, startInMemoryModelServer } from "../src/local";

const source = `import { checks, defineScript, units } from "@permitzip/bim-script";
export default defineScript({kind:"layout", reads:{all:true}, parameters:{},run(ctx){
  ctx.report("proof",checks.move(ctx,{kind:"slide",partId:"sleeve",localAxis:[1,0,0],from:units.mm(0),to:units.mm(2000)}));
}});`;
const raw=(id:string,kind:string,other:Record<string, unknown>)=>({id,kind,version:1,authoredRev:{},...other} as unknown as BimElement);
const pieces=[
  raw("L1","level",{name:"Level 1",elevationMm:0}),
  raw("T","part_type",{definition:{familyName:"Sleeve",typeName:"Test",category:"generic",typeParams:[],instanceParams:[],typeValues:{},
    geometry:[{kind:"box",center:[0,0,0],size:[200,80,80]}],symbol:[],connectors:[],tagFields:[],source:{kind:"builtin",libraryVersion:"1"}}}),
  raw("sleeve","part",{typeId:"T",levelId:"L1",position:{x:0,y:0},rotationDeg:0,offsetMm:200,mark:"S-1",values:{}})
];
it.each([true,false])("real script runner: native seed authority or unattested federation (%s)",async native=>{
  const m=startInMemoryModelServer(native?{nativeOnlySeedSet:true}:{});
  await m.seed({modelId:"bay",revision:0 as ModelState["revision"],elements:Object.fromEntries(pieces.map(p=>[p.id,p])),connections:[],settings:DEFAULT_SETTINGS});
  const h=createLocalHost({server:m,repoRoot:process.cwd()});
  const s=createBimToolServer({host:h,schemas:LOCAL_SCHEMAS}), c=new Client({name:"moves-gate",version:"1"});
  try {
    const [a,b]=InMemoryTransport.createLinkedPair(); await Promise.all([s.connect(a),c.connect(b)]);
    const response=await c.callTool({name:"bim_run_script",arguments:{model_id:"bay",script:{source,reads:{all:true}}}});
    const [first]=response.content as {text:string}[];
    const result=JSON.parse(first!.text);
    expect(result).toMatchObject({status:"reported",nothing_changed:true,report:[{label:"proof",value:{
      state:native?"clear":"not-proven",unresolved:native?[]:["$linked-inventory"]}}]});
    expect((await m.head("bay"))?.revision).toBe(0);
  } finally {await c.close(); await s.close(); h.dispose(); await m.close();}
},120000);
