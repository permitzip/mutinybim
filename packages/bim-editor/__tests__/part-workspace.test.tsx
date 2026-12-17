import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { exampleRooftopUnit } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import PartLibrary from '../src/editor/parts-list/PartLibrary'
import PartEditorWindow from '../src/editor/part-editor/PartEditorWindow'
import { TooltipProvider } from '../src/ui/tooltip'

jest.mock('../src/contracts/bim/part-geometry', () => ({ initPartGeometry: () => new Promise(() => {}) }))

test('catalog search and source filtering pick the right size and clear empty results', () => {
  const definition = exampleRooftopUnit()
  const first = { typeId: 'first', definition, inModel: true, categoryLabel: 'Mechanical equipment' }
  const second = { ...first, typeId: 'second', inModel: false, definition: { ...definition, typeName: 'Industrial 940' } }
  const onPlace = jest.fn()
  render(
    <MutinyThemeProvider presentation="standalone" initialStudioPreset="mutiny">
      <PartLibrary entries={[first, second]} selectedId={null} title="A-101" canEdit usePlan
        firm={{ state: 'none' }} retry={jest.fn()} onPlace={onPlace} onClose={jest.fn()} onEdit={jest.fn()} onNew={jest.fn()} />
    </MutinyThemeProvider>,
  )
  const input = screen.getByLabelText('Search parts')
  fireEvent.change(input, { target: { value: '940 mechanical' } })
  expect(screen.queryByTestId('library-part-first')).toBeNull()
  expect(screen.getByTestId('library-part-second')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getAllByTestId('part-preview')).toHaveLength(2)
  fireEvent.click(screen.getAllByText('Place in plan')[0]!)
  expect(onPlace).toHaveBeenCalledWith(second)
  fireEvent.click(screen.getByRole('button', { name: 'Project' }))
  fireEvent.click(screen.getByText('Clear filters'))
  expect(input).toHaveValue('')
  expect(screen.getByTestId('library-part-first')).toBeVisible()
})

test('the full-page part editor keeps an unsaved draft on tab changes and asks before discarding', () => {
  const close = jest.fn()
  render(
    <TooltipProvider>
      <PartEditorWindow initial={null} canEdit onSave={() => null} onClose={close} />
    </TooltipProvider>,
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  const name = screen.getByLabelText('Part name')
  fireEvent.change(name, { target: { value: 'Supply unit' } })
  for (const tab of ['Parameters', 'Connectors', 'Clearances', 'Test sizes', 'Create']) {
    const button = screen.getByRole('tab', { name: tab })
    fireEvent.mouseDown(button, { button: 0 })
    expect(button).toHaveAttribute('aria-selected', 'true')
  }
  expect(name).toHaveValue('Supply unit')
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  expect(close).not.toHaveBeenCalled()
  expect(name).toHaveValue('Supply unit')
})
