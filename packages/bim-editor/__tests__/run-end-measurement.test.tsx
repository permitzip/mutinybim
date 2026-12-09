import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { asElementId, asRevision, DEFAULT_SETTINGS, type Level, type ModelState, type RunSegment } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { RunEndMeasurement, type RunEndPins } from '../src/editor/RunEndMeasurement'
import { ModelStore } from '../src/editor/model-store'

const id = asElementId
const meta = { version: 0, authoredRev: {} }
const a: Level = { ...meta, id: id('a-level'), kind: 'level', elevationMm: 0, name: 'Lower' }
const b: Level = { ...meta, id: id('b-level'), kind: 'level', elevationMm: 3000, name: 'Upper' }
const lower: RunSegment = { ...meta, id: id('lower'), kind: 'run_segment', domain: 'duct', levelId: a.id, systemId: id('system'),
  start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: -800, z: 0 }, size: { shape: 'round', diameter: 200 }, links: {}, branches: [], flow: 0 }
const upper: RunSegment = { ...lower, id: id('upper'), levelId: b.id, start: { x: 500, y: 0, z: 1000 }, end: { x: 3000, y: 0, z: 1000 } }
const model: ModelState = { modelId: 'site-1', revision: asRevision(8), settings: { ...DEFAULT_SETTINGS, unitSystem: 'metric' }, connections: [],
  elements: { [a.id]: a, [b.id]: b, [lower.id]: lower, [upper.id]: upper } }

function Inspector({ store, selectedRunId, unready = null }: { readonly store: ModelStore; readonly selectedRunId: string | null; readonly unready?: string | null }) {
  const [pins, setPins] = useState<RunEndPins | null>(null)
  return <RunEndMeasurement savedStore={store} selectedRunId={selectedRunId} unready={unready} pins={pins} onPins={setPins} />
}

it.each(['light', 'dark'] as const)('measures two explicit native ends in %s, then withholds the number if an end is removed', (colorScheme) => {
  const store = new ModelStore()
  store.publish(model, null)
  const view = (selectedRunId: string | null, unready: string | null = null) =>
    <MutinyThemeProvider colorScheme={colorScheme}><Inspector store={store} selectedRunId={selectedRunId} unready={unready} /></MutinyThemeProvider>
  const surface = render(view(lower.id))
  const panel = screen.getByTestId('run-end-measurement')
  expect(panel.closest<HTMLElement>('[data-mutiny-root]')?.dataset.mutinyScheme).toBe(colorScheme)
  expect(within(panel).queryByText('3D distance')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Pin first end' }))
  surface.rerender(view(upper.id))
  fireEvent.change(screen.getByRole('combobox', { name: 'End of the selected run' }), { target: { value: 'end' } })
  fireEvent.click(screen.getByRole('button', { name: 'Pin second end' }))
  expect(screen.getByText(/^5\s?000 mm$/)).toBeVisible()
  expect(screen.getByText(/^3\s?000 mm$/)).toBeVisible()
  expect(screen.getByText(/^4\s?000 mm$/)).toBeVisible()
  expect(screen.getByText('8')).toBeVisible()

  surface.rerender(view(upper.id, 'Wait for pending edits to finish.'))
  expect(screen.getByText(/Measurement unavailable.*pending edits/)).toBeVisible()
  expect(screen.queryByText('3D distance')).not.toBeInTheDocument()
  surface.rerender(view(null))
  act(() => store.publish({ ...model, revision: asRevision(9), elements: { [a.id]: a, [b.id]: b, [lower.id]: lower } }, [upper.id]))
  expect(screen.getByText(/A pinned end is no longer available/)).toBeVisible()
  expect(screen.queryByText('3D distance')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Clear measurement' }))
  expect(screen.queryByTestId('run-end-measurement')).not.toBeInTheDocument()
})

it('does not rebind the same IDs to another revision or branch', () => {
  const store = new ModelStore()
  store.publish(model, null)
  const view = render(<Inspector store={store} selectedRunId={lower.id} />)
  fireEvent.click(screen.getByRole('button', { name: 'Pin first end' }))
  act(() => store.publish({ ...model, revision: asRevision(9) }, null))
  expect(screen.getByText(/saved revision changed/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Pin second end' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Pin first end' }))
  view.rerender(<Inspector store={store} selectedRunId={upper.id} />)
  act(() => store.publish({ ...model, modelId: 'site-1~another', revision: asRevision(9) }, null))
  expect(screen.getByText(/model or branch changed/)).toBeVisible()
  expect(screen.queryByText('First: Start of lower')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Pin second end' })).toBeDisabled()
})

it('formats a native 3D distance in the saved model’s imperial units', () => {
  const store = new ModelStore()
  store.publish({ ...model, settings: { ...model.settings, unitSystem: 'imperial' } }, null)
  const pins: RunEndPins = {
    modelId: model.modelId, revision: model.revision,
    first: { elementId: lower.id, end: 'start' }, second: { elementId: upper.id, end: 'end' },
  }
  render(<RunEndMeasurement savedStore={store} selectedRunId={null} pins={pins} onPins={() => undefined} unready={null} />)
  expect(screen.getByText(/^16'-4 7\/8"$/)).toBeVisible()
})
