import { DEFAULT_SETTINGS, asElementId, asRevision, type BimElement, type ModelState, type Wall } from '@permitzip/bim-kernel'
import { confirmedProposalObject, proposalObjectFocus } from '../src/editor/ifc-import/proposal-object-focus'
import { ModelSession } from '../src/editor/model-session'
import { getSelectionLocks, setSelectionLocks } from '../src/editor/selection-locks'

const MODEL = 'model~proposal'
const LANDING = { modelId: MODEL, revision: 5 }
const REQUEST = { ...LANDING, branchId: 'proposal', elementId: 'imp.model.wall', globalId: '000000000000000000001A', sourceVersion: 'source-version' }
const wall: Wall = { kind: 'wall', id: asElementId(REQUEST.elementId), version: 1, authoredRev: {}, start: { x: 0, y: 0 }, end: { x: 5000, y: 0 },
  height: 3000, thickness: 200, wallType: 'Synthetic wall', provenance: { ifcGlobalId: REQUEST.globalId, source: REQUEST.sourceVersion } }
const state = (modelId: string, el: BimElement = wall): ModelState => ({ modelId, revision: asRevision(5), settings: DEFAULT_SETTINGS,
  connections: [], elements: { [el.id]: el } })

it('does not substitute an object on Main, in another branch, or with different import provenance', () => {
  expect(proposalObjectFocus(LANDING, 'invalid?', REQUEST.elementId, REQUEST.globalId, REQUEST.sourceVersion)).toBeNull()
  expect(proposalObjectFocus(LANDING, 'proposal', REQUEST.elementId, 'not-a-guid', REQUEST.sourceVersion)).toBeNull()
  expect(proposalObjectFocus({ ...LANDING, modelId: 'model~other' }, 'proposal', REQUEST.elementId, REQUEST.globalId, REQUEST.sourceVersion)).toBeNull()
  expect(confirmedProposalObject(state(MODEL), MODEL, REQUEST)).toBe(wall)
  expect(confirmedProposalObject(state('model'), 'model', REQUEST)).toBeNull()
  expect(confirmedProposalObject(state('other~proposal'), MODEL, REQUEST)).toBeNull()
  expect(confirmedProposalObject(state('model~other'), MODEL, REQUEST)).toBeNull()
  expect(confirmedProposalObject(state(MODEL, { ...wall, provenance: { ifcGlobalId: REQUEST.globalId, source: 'other-version' } }), MODEL, REQUEST)).toBeNull()
  expect(confirmedProposalObject({ ...state(MODEL), elements: {} }, MODEL, REQUEST)).toBeNull()
  expect(confirmedProposalObject({ ...state(MODEL), revision: asRevision(6) }, MODEL, REQUEST)).toBeNull()
  const duplicate = { ...wall, id: asElementId('other-wall') }
  expect(confirmedProposalObject({ ...state(MODEL), elements: { [wall.id]: wall, [duplicate.id]: duplicate } }, MODEL, REQUEST)).toBeNull()
  expect(confirmedProposalObject(state('other~proposal'), 'other~proposal', REQUEST)).toBeNull()
})

it('selects only the confirmed imported object and drops a callback if the branch changes while the viewer responds', async () => {
  let head = state(MODEL)
  const callback = jest.fn()
  const drawingPick = jest.fn()
  const session: ModelSession = Object.assign(Object.create(ModelSession.prototype), {
    confirmedModel: () => head, liveModelId: () => head.modelId, selectionToken: 0, setGroup: jest.fn(),
    events: { onSelection: callback }, viewer: { selectElement: drawingPick },
  })
  expect(await session.selectProposalObject(REQUEST, MODEL)).toBe('selected')
  expect(callback).toHaveBeenCalledWith({ kind: 'authored', element: wall })
  expect(drawingPick).toHaveBeenCalledWith(REQUEST.elementId)
  callback.mockClear()
  drawingPick.mockImplementationOnce(async () => { head = state('model~other') })
  expect(await session.selectProposalObject(REQUEST, MODEL)).toBe('superseded')
  expect(callback).not.toHaveBeenCalled()
  expect(drawingPick).toHaveBeenLastCalledWith(null)
  expect(await session.selectProposalObject(REQUEST, MODEL)).toBe('unavailable')
  head = state(MODEL, { ...wall, locked: { state: 'existing', reason: 'Synthetic selection lock' } })
  const before = getSelectionLocks().locked
  try {
    setSelectionLocks({ locked: false })
    expect(await session.selectProposalObject(REQUEST, MODEL)).toBe('locked')
    expect(callback).not.toHaveBeenCalled()
  } finally { setSelectionLocks({ locked: before }) }
})
