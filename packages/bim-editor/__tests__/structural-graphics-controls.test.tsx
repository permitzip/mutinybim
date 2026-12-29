/** @jest-environment jsdom */
// The editor's graphics controls: choosing or clearing a detail view's profile, and a drawn item's graphic style.
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { asElementId, asRevision, commandSchema, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type DrawingItem, type ModelState, type ViewElement } from '@permitzip/bim-kernel'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { LinesFields } from '../src/editor/views-sheets/ViewPropertyFields'
import { DetailSelectionProperties } from '../src/editor/views-sheets/draft/DetailSelectionProperties'

beforeAll(() => {
  installFirstPartyAddOns()
  Element.prototype.scrollIntoView = jest.fn()
  Element.prototype.hasPointerCapture = jest.fn(() => false)
})

function run(model: ModelState, command: unknown): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(command)))
  if (!r.ok) throw new Error(r.error.message)
  return r.model
}
const EMPTY: ModelState = { modelId: 'ui', revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
const withView = (discipline: string) => run(EMPTY, { type: 'create_view', viewId: 'v', name: 'DETAIL', viewType: 'detail', props: { scale: 16, discipline } })
const viewOf = (m: ModelState) => m.elements[asElementId('v')] as ViewElement
const open = (testId: string) => fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' })

it('shows a new structural detail on the profile, and turns it off', () => {
  const set = jest.fn()
  render(<LinesFields view={viewOf(withView('structure'))} canEditDetail canEditVisual set={set} setQuick={jest.fn()} />)
  expect(screen.getByTestId('vp-graphics-profile')).toHaveTextContent('Structural graphics')
  open('vp-graphics-profile')
  fireEvent.click(screen.getByRole('option', { name: 'None' }))
  expect(set).toHaveBeenCalledWith({ graphicsProfile: null }, 'turn the graphics profile off')
})

it('offers built-in styles on a detail item, and keeps an outline-only region from turning grey when one is removed', () => {
  const m = run(withView('structure'), { type: 'add_drawing_item', itemId: 'r', ownerId: 'v', shape: 'region', points: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }], styleRef: 'struct.cut-outline' })
  const send = jest.fn(() => true)
  render(<DetailSelectionProperties items={[m.elements[asElementId('r')] as DrawingItem]} model={m} ownerId="v" canEdit blockedReason="" send={send} onCleared={jest.fn()} />)
  expect(screen.getByTestId('detail-graphic-style')).toHaveTextContent('Structural: cut outline')
  expect(screen.getByTestId('detail-region-hatch')).toHaveTextContent('From the graphic style')
  open('detail-graphic-style')
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toContain('Structural: reinforcement')
  fireEvent.click(screen.getByRole('option', { name: 'None' }))
  const [command] = send.mock.calls[0] as unknown as [unknown]
  expect(command).toMatchObject({ type: 'update_drawing_item', itemId: 'r', styleRef: null, fill: { pattern: 'solid', grey: 1 } })
  expect(() => run(m, command)).not.toThrow()
})

it('does not offer structural styles on a detail of another discipline', () => {
  const m = run(withView('mechanical'), { type: 'add_drawing_item', itemId: 'l', ownerId: 'v', shape: 'line', points: [{ x: 0, y: 0 }, { x: 9, y: 0 }] })
  render(<DetailSelectionProperties items={[m.elements[asElementId('l')] as DrawingItem]} model={m} ownerId="v" canEdit blockedReason="" send={jest.fn(() => true)} onCleared={jest.fn()} />)
  expect(screen.queryByTestId('detail-graphic-style')).toBeNull()
})
