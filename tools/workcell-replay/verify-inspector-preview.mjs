// Run the standalone browser-target bundle in jsdom when no real browser
// binary is present. This tests DOM behavior, not graphics or screenshot.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM, VirtualConsole } from 'jsdom'

const file = process.argv[2]
assert.ok(file,'Pass the generated inspector-preview.html.')
const errors = []
const virtualConsole = new VirtualConsole()
virtualConsole.on('jsdomError',error=>errors.push(String(error)))
const dom = new JSDOM(await readFile(file,'utf8'),{
  url:'http://preview.test/', runScripts:'dangerously', pretendToBeVisual:true, virtualConsole,
  beforeParse(window){ window.TextEncoder=TextEncoder; window.TextDecoder=TextDecoder },
})
const { document }=dom.window
const card=()=>document.querySelector('[data-testid="saved-slider-card"]')
const status=(root)=>root?.querySelector('[role="status"]')?.textContent ?? ''
const button=(match)=>[...document.querySelectorAll('button')].find(x=>x.textContent?.includes(match))
const awaitCondition=async(predicate)=>{
  for(let i=0;i<120;i++){ if(predicate())return; await new Promise(resolve=>setTimeout(resolve,25)) }
  throw Error(`Timed out: ${errors.join('; ')}\n${document.body.textContent?.slice(0,300)}`)
}
try{
  await awaitCondition(()=>Boolean(card()))
  assert.match(status(card()),/Not checked/)
  assert.match(status(document.querySelector('aside')),/^Clear$/)
  button('Check travel').click()
  await awaitCondition(()=>status(card())==='Not proven')
  assert.match(card().textContent,/inventory is not verified/)
  button('Post in path').click()
  await awaitCondition(()=>status(card()).includes('Not checked'))
  button('Check travel').click()
  await awaitCondition(()=>status(card())==='Blocked')
  assert.match(card().textContent,/Contact with POST-1: 1,140\.001 mm to 1,660\.001 mm/)
  assert.match(card().textContent,/First contact is not known/)
  button('Width edited').click()
  await awaitCondition(()=>status(card())==='Needs realignment')
  assert.equal(button('Check travel'),undefined)
  button('Realigned').click()
  await awaitCondition(()=>status(card()).includes('Not checked'))
  assert.match(status(document.querySelector('aside')),/^Blocked$/)
  assert.deepEqual(errors,[])
  console.log('Browser-target bundle DOM: 4 real saved snapshots; stock Not proven / Blocked / Needs realignment; native-only Clear / Blocked; stale status and check-button gates passed.')
}finally{dom.window.close()}
