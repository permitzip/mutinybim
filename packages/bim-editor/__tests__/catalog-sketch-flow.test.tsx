import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { builtinPartTypes, type PartTypeDefinition } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import PartLibrary from '../src/editor/parts-list/PartLibrary'

jest.mock('../src/contracts/bim/part-geometry', () => ({ initPartGeometry: () => new Promise(() => {}) }))

test('the library hands off the edited unsaved copy, retains the original and reopens modeled product copies', () => {
  const source = builtinPartTypes().find(e => e.definition.typeValues.manufacturer === 'Carrier')!
  const entry = { typeId: source.id, definition: source.definition, categoryLabel: 'Mechanical equipment', inModel: false }
  const onOpenSketch = jest.fn((_def: PartTypeDefinition) => {})
  const onEdit = jest.fn()
  const onSaveCopy = jest.fn()
  const library = (definition: PartTypeDefinition, canEdit = true) => (
    <MutinyThemeProvider presentation="standalone" initialStudioPreset="mutiny">
      <PartLibrary entries={[{ ...entry, definition }]} selectedId={null} title="A-101" canEdit={canEdit} usePlan
        firm={{ state: 'none' }} retry={jest.fn()} onPlace={jest.fn()} onClose={jest.fn()} onEdit={onEdit} onNew={jest.fn()}
        onOpenSketch={onOpenSketch} onSaveCopy={onSaveCopy} />
    </MutinyThemeProvider>
  )
  const view = render(library(source.definition))
  fireEvent.click(screen.getByText('Edit a copy'))
  fireEvent.change(screen.getByLabelText('Type name'), { target: { value: 'New rooftop' } })
  fireEvent.click(screen.getByText('Sketch & cut'))
  const copy = onOpenSketch.mock.calls[0]![0]
  expect(copy.typeName).toBe('New rooftop')
  expect(source.definition.typeName).not.toBe(copy.typeName)
  expect(screen.queryByRole('region', { name: 'Edit catalog part' })).toBeNull()
  expect(onSaveCopy).not.toHaveBeenCalled()
  view.rerender(library(copy, false))
  expect(screen.getByText('Edit part')).toBeDisabled()
  view.rerender(library(copy))
  fireEvent.click(screen.getByText('Edit part'))
  expect(onEdit).toHaveBeenCalledWith({ ...entry, definition: copy })
})
