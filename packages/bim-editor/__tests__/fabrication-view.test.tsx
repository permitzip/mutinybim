/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { STRUCTURAL_PACK, saveFabricationJob } from '@permitzip/bim-pack-structural'
import { PackSet, bindModelPacks } from '@permitzip/bim-pack'
import { executeCommand, withUpgradePolicy, type ModelState } from '@permitzip/bim-kernel'
import type { DerivedPart } from '@permitzip/bim-viewer-3d'
import { BUILDING_JOB, GRIDS, steelFrame } from '../../bim-pack-structural/__tests__/steel-frame-kit'
import type { WorkflowServices } from '../src/editor/contributions/types'
import { useFabricationView } from '../src/editor/structural/use-fabrication-view'

const packs = PackSet.create([STRUCTURAL_PACK])
function withJob(model: ModelState): ModelState {
  bindModelPacks(model.modelId, packs)
  const r = withUpgradePolicy(() => true, () => executeCommand(model, saveFabricationJob('Frame 1', BUILDING_JOB)))
  if (!r.ok) throw new Error(r.error.message)
  return r.model
}
type Shown = Parameters<NonNullable<WorkflowServices['derived3d']>['setDerivedParts']>[0]
function viewer() {
  const shown: Shown[] = [], listeners = new Set<(id: string | null) => void>()
  return {
    shown,
    click: (id: string | null) => act(() => listeners.forEach((l) => l(id))),
    derived3d: { setDerivedParts: (s: Shown) => void shown.push(s), hideDerived: jest.fn(), selectDerived: jest.fn(), frameDerived: jest.fn(() => Promise.resolve(true)), onPick: (l: (id: string | null) => void) => { listeners.add(l); return () => void listeners.delete(l) } },
  }
}
function Host({ model, ids = [], derived3d }: { readonly model: ModelState; readonly ids?: readonly string[]; readonly derived3d: WorkflowServices['derived3d'] }) {
  const view = useFabricationView({ model, selectedIds: ids, derived3d })
  return <><button onClick={view.action.run} disabled={view.action.blocked !== null}>open</button>{view.overlay}{view.properties}</>
}
const rest = () => act(() => { jest.advanceTimersByTime(200) })
const partsOf = (s: Shown | undefined): readonly DerivedPart[] => s?.parts ?? []
const plain = steelFrame({ more: GRIDS }), kept = withJob(plain)

beforeEach(() => { jest.useFakeTimers() })
afterEach(() => { jest.useRealTimers() })

it('says why there is nothing to open when the model keeps no job', () => {
  render(<Host model={plain} derived3d={viewer().derived3d} />)
  expect(screen.getByText('open')).toBeDisabled()
})

it('puts the made steel in place of the design steel, over it, or away', () => {
  const v = viewer()
  render(<Host model={kept} derived3d={v.derived3d} />)
  fireEvent.click(screen.getByText('open'))
  expect(screen.getByTestId('fabrication-view')).toHaveTextContent('NOT FOR FABRICATION')
  expect(v.shown.at(-1)).toBeNull()
  rest()
  expect(v.shown.at(-1)).toMatchObject({ elements: 'hidden' })
  expect(partsOf(v.shown.at(-1)).filter((p) => p.kind === 'member')).toHaveLength(15)
  expect(v.shown.at(-1)?.of.size).toBe(15)
  expect(screen.getByTestId('fabrication-counts')).toHaveTextContent('15 members')
  fireEvent.click(screen.getByText('Combined'))
  expect(v.shown.at(-1)).toMatchObject({ elements: 'faint' })
  fireEvent.click(screen.getByText('Bolts'))
  expect(v.derived3d.hideDerived).toHaveBeenLastCalledWith(new Set(['bolt']))
  fireEvent.click(screen.getByText('Design'))
  expect(v.shown.at(-1)).toBeNull()
})

it('takes the steel away the moment the model changes, and shows the new steel once it is worked out', () => {
  const v = viewer(), { rerender } = render(<Host model={kept} derived3d={v.derived3d} />)
  fireEvent.click(screen.getByText('open')); rest()
  const before = v.shown.length, other = withJob(steelFrame({ more: GRIDS, values: { f0: { 'struct.section': 'W14X22' } } }))
  // An edit that touches none of what the steel is read from leaves it alone.
  rerender(<Host model={{ ...kept, elements: { ...kept.elements } }} derived3d={v.derived3d} />)
  expect(v.shown).toHaveLength(before)
  rerender(<Host model={other} derived3d={v.derived3d} />)
  expect(v.shown.at(-1)).toBeNull()
  expect(screen.getByText(/Working out the steel/)).toBeInTheDocument()
  rest()
  expect(partsOf(v.shown.at(-1)).filter((p) => p.kind === 'member')).toHaveLength(15)
})

it('shows the facts of the part under the click, and every other part made for that member', () => {
  const v = viewer(), { rerender } = render(<Host model={kept} derived3d={v.derived3d} />)
  fireEvent.click(screen.getByText('open')); rest()
  rerender(<Host model={kept} ids={['g1']} derived3d={v.derived3d} />)
  expect(screen.getByTestId('fabrication-part')).toHaveTextContent('G1')
  const plate = partsOf(v.shown.at(-1)).find((p) => p.kind === 'plate' && p.id.startsWith('g1:start'))
  v.click(plate?.id ?? '')
  expect(screen.getByTestId('fabrication-part')).toHaveTextContent('A36')
  expect(v.derived3d.selectDerived).toHaveBeenLastCalledWith(new Set([plate?.id]))
  fireEvent.click(screen.getByText('Zoom to part'))
  expect(v.derived3d.frameDerived).toHaveBeenLastCalledWith([plate?.id])
})

it('leaves nothing behind in the 3D view when it goes', () => {
  const v = viewer(), { unmount } = render(<Host model={kept} derived3d={v.derived3d} />)
  fireEvent.click(screen.getByText('open')); rest(); unmount()
  expect(v.shown.at(-1)).toBeNull()
})
