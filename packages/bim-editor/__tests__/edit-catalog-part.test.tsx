import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { builtinPartTypes, resolveConnectors, resolveGeometry } from '@permitzip/bim-kernel'
import type { CatalogEntry } from '../src/editor/model-session'
import { EditCatalogPart } from '../src/editor/parts-list/EditCatalogPart'

jest.mock('../src/contracts/bim/part-geometry', () => ({ initPartGeometry: () => new Promise(() => {}) }))

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const change = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
function open(reference: string, inModel = false, failure: string | null = null) {
  const entry = builtinPartTypes().find(t => inModel ? t.id === reference : t.definition.typeValues.reference_type === reference)!
  const source = { typeId: entry.id, definition: entry.definition, categoryLabel: 'Mechanical', inModel }
  const before = JSON.stringify(source)
  const save = jest.fn((_copy: CatalogEntry) => failure)
  const close = jest.fn()
  render(<EditCatalogPart entry={source} onSave={save} onClose={close} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  return { source, before, save, close }
}

test('a manufacturer copy keeps its cut sheet and links edited geometry, nominal size and ports without changing the starter', () => {
  const { source, before, save } = open('builtin:supply-diffuser-24@1')
  change('Type name', 'North lobby')
  change(/Neck diameter/, '152.4')
  change('New length parameter', 'Rim thickness')
  click('Add')
  change('Rim thickness (mm)', '9')
  click('Solids')
  change('Solid material', 'mechanical.galvanized_duct')
  change('Size X', 'rim_thickness * 2')
  click('Ports')
  change('Port label', 'Lobby supply')
  click('Access')
  click('Add clearance')
  change('Depth', '475')
  click('Save copy')
  expect(save).toHaveBeenCalledTimes(1)
  const copy = save.mock.calls[0]![0]
  expect(copy.typeId).not.toBe(source.typeId)
  expect(copy.definition.typeName).toBe('North lobby')
  expect(copy.definition.typeValues.cut_sheet).toEqual(source.definition.typeValues.cut_sheet)
  expect(resolveGeometry(copy.definition)[0]).toMatchObject({ material: 'mechanical.galvanized_duct', size: [18,expect.any(Number),8] })
  expect(resolveConnectors(copy.definition)[0]).toMatchObject({ label: 'Lobby supply', diameter: 152.4 })
  expect(copy.definition.clearances?.[0]?.depth).toBe(475)
  expect(JSON.stringify(source)).toBe(before)
})

test('a pinned primitive type stays untouched after failed validation, undo, a rejected save and discard', () => {
  const { source, before, save, close } = open('builtin:supply-diffuser-24@1', true, 'The model changed')
  click('Solids')
  change('Size X','-10')
  expect(screen.getByRole('alert')).toHaveTextContent(/positive/)
  expect(screen.getByRole('button',{ name:'Save copy' })).toBeDisabled()
  click('Undo edit')
  click('Ports')
  change('Diameter', '0')
  expect(screen.getByRole('alert')).toHaveTextContent(/diameter/i)
  click('Undo edit')
  change('Service','return_air')
  click('Save copy')
  expect(save.mock.calls[0]![0].definition.connectors[0]?.systemKind).toBe('return_air')
  expect(screen.getByRole('alert')).toHaveTextContent('The model changed')
  click('Back to library')
  click('Keep editing')
  expect(close).not.toHaveBeenCalled()
  click('Back to library')
  click('Discard copy')
  expect(close).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(source)).toBe(before)
})

test('a new connection lands on the outside of the body and can be centred on another face', () => {
  const { save } = open('builtin:supply-diffuser-24@1', true)
  click('Ports')
  click('pipe')
  change('Facing', '−X')
  click('Center on −X face')
  click('Save copy')
  expect(save).toHaveBeenCalledTimes(1)
  const port = resolveConnectors(save.mock.calls[0]![0].definition).at(-1)
  expect(port).toMatchObject({ domain: 'pipe', direction: [-1,0,0], position: [expect.any(Number),0,25] })
  expect(port?.position[0]).toBeCloseTo(-304.8)
})
