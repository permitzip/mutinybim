import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import {
  asRevision, DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE,
  PARTS_DATUM_FRAMES_FEATURE, savedSliderStatus, type Command, type ModelState,
} from '@permitzip/bim-kernel'
import { checkResolvedSliderTravel } from '@permitzip/bim-lint'
import { runScript, sliceModel } from '@permitzip/bim-script'
import { modelFileText, parseModelFile } from '../../packages/bim-cli/src/model-file'
import type { ModelSession } from '../../packages/bim-editor/src/editor/model-session'
import { ModelStore } from '../../packages/bim-editor/src/editor/model-store'
import { SelectionPanel } from '../../packages/bim-editor/src/editor/SelectionPanel'
import { SavedSliderProof } from '../../packages/bim-editor/src/editor/inspector/SavedSliderCard'
import { savedSliderSource } from '../../packages/bim-editor/src/editor/inspector/saved-slider-source'
import { Log } from '../../packages/bim-kernel/__tests__/a13a-fixtures'
import fixture, { transfer } from './workcell'

// Only stub the existing unrelated parameter/form chrome in this integration
// test. The actual selected-part router, card, solver and command are live.
// No Three.js viewer, WebGL, or bridge client is created by the fixture.
jest.mock('../../packages/bim-editor/src/editor/PartProperties', () => ({
  PartProperties: ({ children }: { children?: ReactNode }) => children ?? null,
}))

async function makeSaved() {
  const seed = new Log({ modelId:'editor-workcell',revision:asRevision(0),settings:DEFAULT_SETTINGS,elements:{},connections:[] })
  const out = await runScript(fixture,{slice:sliceModel(seed.head,{all:true},[],[
    ELEMENTS_CREATE_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_DATUM_FRAMES_FEATURE,
  ]),scriptHash:'sha256:editor-fixture',values:{action:'author',angle:0}})
  if (out.kind !== 'edits') throw Error('Fixture authoring refused')
  for (const b of out.batches) seed.ok(b)
  seed.ok({type:'set_straight_slider',childId:'shuttle',attachment:{format:transfer.format,
    parent:transfer.parent,childFrame:transfer.child.frame,from:transfer.from,to:transfer.to,parked:'Home'}})
  return new Log(parseModelFile(modelFileText(seed.head),'editor-workcell.model.json'))
}

function mount(log: Log) {
  const store = new ModelStore()
  store.publish(log.head,null)
  const flags = { ready:true, pending:0 }
  const channel = { scheduleReady:() => flags.ready, currentInterest:() => undefined,
    confirmedModel:() => log.head, pendingCount:() => flags.pending }
  const submit = jest.fn((c: Command, _label?: string) => {
    const output = log.submit(c)
    if (!output.ok) return output.message
    store.publish(log.head,null)
    return null
  })
  const session = {
    syncChannel:() => channel, submitCommand:submit, partCatalog:() => [], partsOfType:() => 1, actorName:() => 'Fixture',
  } as unknown as ModelSession
  const ui = (saved = true, canEdit = true) => <SelectionPanel projectId="editor-workcell"
    travelViewOpen={false} equipmentParameters={[]} selection={{ kind:'authored',element:log.head.elements.shuttle! }}
    session={session} viewStore={store} onResize={() => null} canEdit={canEdit} saveLabel={saved ? 'saved' : 'saving'}
    saveMessage={null} onDelete={() => {}} editTypeRequest={0} onEditDefinition={() => {}} onRouteLike={() => {}} />
  return {store,submit,flags,ui,...render(ui())}
}

const readCard = async () => within(await screen.findByRole('region',{ name:'Saved slider' }))

it('reopens the actual part selection card and checks only the current saved snapshot, without WebGL or writes',async()=>{
  const log = await makeSaved()
  const h = mount(log)
  const pane = await readCard()
  expect(pane.getByText('RAIL-1 · Rail')).toBeInTheDocument()
  expect(pane.getByText('Home (0 mm) to Transfer (2,000 mm)')).toBeInTheDocument()
  expect(pane.getByText('Saved revision 2')).toBeInTheDocument()
  expect(pane.getByRole('status')).toHaveTextContent('Not checked for this revision')
  fireEvent.click(pane.getByRole('button',{name:'Check travel'}))
  expect(pane.getByRole('status')).toHaveTextContent('Not proven')
  expect(pane.getByText('Linked model inventory is not verified.')).toBeInTheDocument()
  expect(h.submit).not.toHaveBeenCalled()

  // A different part changed; the child instance and type did not rerender
  // by version key. The old receipt must nevertheless disappear immediately.
  act(()=>{
    log.ok({type:'move_elements',ids:['post'],delta:{x:0,y:-450}})
    h.store.publish(log.head,['post'])
  })
  expect(pane.getByText('Saved revision 3')).toBeInTheDocument()
  expect(pane.queryByText('Linked model inventory is not verified.')).not.toBeInTheDocument()
  expect(pane.getByRole('status')).toHaveTextContent('Not checked for this revision.')
  fireEvent.click(pane.getByRole('button',{name:'Check travel'}))
  expect(pane.getByRole('status')).toHaveTextContent('Blocked')
  expect(pane.getByText('Contact with POST-1: 1,140 mm to 1,660 mm.')).toBeInTheDocument()
  expect(pane.getByText('First contact is not known.')).toBeInTheDocument()
  expect(pane.getByText('No clear prefix established.')).toBeInTheDocument()
  expect(h.submit).not.toHaveBeenCalled()

  h.rerender(h.ui(false))
  expect(pane.queryByText('Contact with POST-1: 1,140 mm to 1,660 mm.')).not.toBeInTheDocument()
  expect(pane.getByRole('status')).toHaveTextContent('Wait for the full saved model')
  act(()=>{
    log.ok({type:'move_elements',ids:['post'],delta:{x:0,y:450}})
    h.store.publish(log.head,['post'])
  })
  h.rerender(h.ui())
  expect(pane.getByText('Saved revision 4')).toBeInTheDocument()
  expect(pane.queryByText('First contact is not known.')).not.toBeInTheDocument()
  fireEvent.click(pane.getByRole('button',{name:'Check travel'}))
  expect(pane.getByRole('status')).toHaveTextContent('Not proven')
})

it('realign is one explicit authority command; returning to alignment does not start a check or send any extra edit', async()=>{
  const log=await makeSaved()
  const h=mount(log)
  let pane=await readCard()
  fireEvent.click(pane.getByRole('button',{name:'Check travel'}))
  act(()=>{
    log.ok({type:'set_parameters',scope:'type',id:'shuttle-type',values:{width:600}})
    h.store.publish(log.head,['shuttle-type'])
  })
  pane = await readCard()
  expect(pane.getByRole('status')).toHaveTextContent('Needs realignment')
  expect(pane.queryByRole('button',{name:'Check travel'})).not.toBeInTheDocument()
  expect(h.submit).not.toHaveBeenCalled()
  h.rerender(h.ui(true,false))
  expect(pane.queryByRole('button',{name:'Realign parked pose'})).not.toBeInTheDocument()
  h.rerender(h.ui())
  fireEvent.click(pane.getByRole('button',{name:'Realign parked pose'}))
  expect(h.submit).toHaveBeenCalledTimes(1)
  expect(h.submit).toHaveBeenCalledWith({type:'park_straight_slider',childId:'shuttle'},'Realign saved slider')
  pane = await readCard()
  expect(pane.getByRole('status')).toHaveTextContent('Not checked for this revision.')
  expect(pane.getByText('Saved revision 4')).toBeInTheDocument()
  const head=log.head.elements.shuttle!
  expect(head.kind==='part' && head.position.x).toBe(2100)
})

it('the display accepts a native-only fixture proof and draws an exclusive contact limit correctly',async()=>{
  const log=await makeSaved()
  const ask = () => {
    const status=savedSliderStatus(log.head,'shuttle')
    if(status.state!=='aligned') throw Error('Fixture not aligned')
    // The test owns this reopened synthetic model and knows it has no links.
    // SelectionPanel has no way to set this attestation in production.
    return checkResolvedSliderTravel(log.head,status.resolution,[])
  }
  const h=render(<SavedSliderProof answer={ask()} name={id=>id} />)
  expect(screen.getByRole('status')).toHaveTextContent('Clear')
  expect(screen.getByText('Clear through 2,000 mm.')).toBeVisible()
  expect(screen.getByText('Touching counts as contact. No clearance margin is applied.')).toBeVisible()
  log.ok({type:'move_elements',ids:['post'],delta:{x:0,y:-450}})
  h.rerender(<SavedSliderProof answer={ask()} name={id=>id} />)
  expect(screen.getByRole('status')).toHaveTextContent('Blocked')
  expect(screen.getByText('First contact at 1,140 mm.')).toBeVisible()
  expect(screen.getByText('Clear before 1,140 mm (limit not included).')).toBeVisible()
})

it('decouples partial, stale view copies and pending placement from saved evidence', async()=>{
  const {head}=await makeSaved()
  const channel={pendingCount:()=>0,scheduleReady:()=>true,currentInterest:()=>undefined,confirmedModel:()=>head}
  expect(savedSliderSource(head,channel,true)).toBe(head)
  expect(savedSliderSource(head,{...channel,scheduleReady:()=>false},true)).toBeNull()
  expect(savedSliderSource(head,{...channel,currentInterest:()=>({ areas:[{ level:'bay-deck' }] })},true)).toBeNull()
  expect(savedSliderSource(head,{...channel,pendingCount:()=>1},true)).toBeNull()
  const newItems={...head,elements:{...head.elements}} as ModelState
  expect(savedSliderSource(newItems,channel,true)).toBeNull()
  expect(savedSliderSource(head,channel,false)).toBeNull()
})


it('a renamed child frame is unresolved, not aligned to the origin and not parkable',async()=>{
  const log=await makeSaved()
  const h=mount(log)
  const opened=await readCard()
  fireEvent.click(opened.getByRole('button',{name:'Check travel'}))
  const type=log.head.elements['shuttle-type']
  if(type?.kind!=='part_type')throw Error('No fixture type')
  act(()=>{
    log.ok({type:'save_part_types',types:[{typeId:type.id,definition:{...type.definition,datumFrames:[]}}]})
    h.store.publish(log.head,[type.id])
  })
  const pane=await readCard()
  expect(pane.getByRole('status')).toHaveTextContent('Not proven')
  expect(pane.getByText('The child part has no named frame “Shoe”.')).toBeInTheDocument()
  expect(pane.queryByRole('button',{name:'Check travel'})).not.toBeInTheDocument()
  expect(pane.queryByRole('button',{name:'Realign parked pose'})).not.toBeInTheDocument()
  expect(h.submit).not.toHaveBeenCalled()
})

it('expires the displayed check across identical link reloads without a host edit or an interim check', async () => {
  const { setLinkedReferenceModels, clearLinkedReference } = await import('../../packages/bim-editor/src/editor/linked-reference/linked-reference-store')
  const log = await makeSaved()
  const saved = log.head
  const h = mount(log)
  const pane = await readCard()
  const link = { modelId:'structural', version:'B', label:'Structure', elements:[{
    globalId:'p1', name:'Post', ifcClass:'IfcColumn', box:[3340,2260,300,3460,2340,500] as const,
  }] }
  try {
    act(() => setLinkedReferenceModels([link], undefined, saved.modelId))
    fireEvent.click(pane.getByRole('button',{name:'Check travel'}))
    expect(pane.getByRole('status')).toHaveTextContent('Not proven')
    expect(pane.getByText(/Possible overlap with linked bound structural\/p1: 1,140 mm to 1,660 mm/)).toBeInTheDocument()
    act(() => { clearLinkedReference(); setLinkedReferenceModels([link], undefined, saved.modelId) })
    expect(pane.getByRole('status')).toHaveTextContent('Not checked')
    expect(h.submit).not.toHaveBeenCalled()
    expect(log.head).toBe(saved)
  } finally { act(() => clearLinkedReference()) }
})
