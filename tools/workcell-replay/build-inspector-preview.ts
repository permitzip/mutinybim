import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { PARTS_SAVED_SLIDER_FEATURE, planCommit, withUpgradePolicy, type Command } from '@permitzip/bim-kernel'
import { parseModelFile } from '../../packages/bim-cli/src/model-file'

async function main() {
  const [file,out] = process.argv.slice(2)
  assert.ok(file && out,'Usage: node --import tsx tools/workcell-replay/build-inspector-preview.ts <synthetic installed.model.json> <out.html>')
  installFirstPartyAddOns()
  let model = parseModelFile(await readFile(file,'utf8'),file)
  const guide=model.elements.guide
  const shuttle=model.elements.shuttle
  assert.ok(guide?.kind==='part' && shuttle?.kind==='part' && shuttle.straightSlider?.parent.partId==='guide',
    'Use the installed saved slider synthetic fixture.')
  // Existing fixture authoring shares the rail and bay rotation at creation.
  // We replay normal accepted commands; the HTML itself cannot submit edits.
  const rad=(guide.rotationDeg+90)*Math.PI/180
  const stages=[{label:'Post out',model}]
  const edit=(command:Command,label:string)=>{
    const result=withUpgradePolicy(feature=>feature===PARTS_SAVED_SLIDER_FEATURE,()=>planCommit(model,[],{idempotencyKey:`slider-preview-${model.revision}`,baseRevision:model.revision,
      actor:{id:'demo:slider',name:'Synthetic demo',kind:'agent'},command},()=> '2026-12-11T00:00:00.000Z'))
    if(!result.ok)throw Error(result.error.message)
    model=result.model
    stages.push({label,model})
  }
  edit({type:'move_elements',ids:['post'],delta:{x:450*Math.sin(rad),y:-450*Math.cos(rad)}},'Post in path')
  edit({type:'set_parameters',scope:'type',id:shuttle.typeId,values:{width:600}},'Width edited')
  edit({type:'park_straight_slider',childId:'shuttle'},'Realigned')
  const bundle=await build({entryPoints:['tools/workcell-replay/inspector-preview.tsx'],write:false,bundle:true,
    platform:'browser',format:'iife',jsx:'automatic',minify:true,define:{'process.env.NODE_ENV':'"production"'}})
  const js=bundle.outputFiles[0]!.text.replace(/<\/script/gi,'<\\/script')
  const data=JSON.stringify(stages).replace(/</g,'\\u003c')
  await writeFile(out,`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Saved slider inspector preview</title>
<style>
:root{font:16px/1.5 system-ui,sans-serif;color:#172b3a;background:#eff4f6}
body{margin:0} main{max-width:960px;margin:auto;padding:36px 24px} h1{font-size:clamp(30px,6vw,48px);line-height:1.1;margin:8px 0}
.overline{font-size:12px;font-weight:700;letter-spacing:.13em;color:#216b63}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:22px 0}
button{border:1px solid #687c90;border-radius:6px;padding:7px 12px;background:#fff;color:#12263a;font:inherit;cursor:pointer}
button[aria-pressed=true]{color:white;background:#214951;border-color:#214951}
.panels{display:grid;grid-template-columns:1fr 1fr;gap:22px;align-items:start}
.panels>div,aside{background:#fff;border:1px solid #c2ccd4;border-radius:12px;padding:18px}
h2{font-size:19px;margin:0 0 .7rem} h3{font-size:16px} dt{display:inline;font-weight:650} dd{display:inline;margin:0}
section p,aside p{font-size:14px} [role=status]{font-weight:700;color:#1b4a52}
footer{font-size:13px;color:#4c5d6c;margin-top:22px}
@media(max-width:650px){.panels{grid-template-columns:1fr}}
</style></head><body><div id="root"></div>
<script id="saved-fixture" type="application/json">${data}</script><script>${js}</script>
</body></html>`)
  console.log(`Built the browser-target editor card with ${stages.length} saved model snapshots.`)
}
void main().catch(err=>{console.error(err);process.exitCode=1})
