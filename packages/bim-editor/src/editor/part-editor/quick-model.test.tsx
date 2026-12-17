import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { partTypeIssues, resolveConnectors } from '@permitzip/bim-kernel'
import { addStarterBox, blankDraft, MM_PER_IN, setTypeValue, sizedDefinition, type Draft } from './draft'
import { connectAt, services, starterCylinder, type SurfaceHit } from './quick-model'
import { QuickModel } from './QuickModel'

const hit: SurfaceHit = { point: [18 * MM_PER_IN, 0, 12 * MM_PER_IN], normal: [1, 0, 0] }

test('a port dropped on a box follows the face when the body is resized', () => {
  const box = addStarterBox(blankDraft()).draft
  const connected = connectAt(box, services[0], hit).draft
  const tall = setTypeValue(connected, connected.typeName, 'height', 800)
  const wide = setTypeValue(tall, tall.typeName, 'length', 1200)
  expect(resolveConnectors(sizedDefinition(wide))[0]).toMatchObject({
    systemKind: 'supply_air', shape: 'rect', position: [600, 0, 400], direction: [1, 0, 0],
  })
  expect(partTypeIssues(wide.definition)).toEqual([])
  expect(box.definition.connectors).toHaveLength(0)
})

test('a cylinder carries its connections as the diameter changes', () => {
  const cylinder = starterCylinder(blankDraft())
  const point: SurfaceHit = { point: [0, -12 * MM_PER_IN, 0], normal: [0, -1, 0] }
  for (const service of services) {
    const next = connectAt(cylinder, service, point).draft
    const bigger = setTypeValue(next, next.typeName, 'width', 1000)
    expect(resolveConnectors(sizedDefinition(bigger))[0]).toMatchObject({ position: [0, -500, 0], systemKind: service.systemKind })
    expect(partTypeIssues(bigger.definition)).toEqual([])
  }
})

test('quick controls give click and drag paths to the same service and respect read-only access', () => {
  const draft = addStarterBox(blankDraft()).draft
  const edit = jest.fn((change: (d: Draft) => Draft) => change(draft))
  const choose = jest.fn()
  const ui = (canEdit: boolean) => <QuickModel draft={draft} canEdit={canEdit} edit={edit} service={null} choose={choose} onConnectors={() => {}} hasBody />
  const view = render(ui(true))
  const service = screen.getByTestId('pe-service-power')
  fireEvent.click(service)
  expect(choose).toHaveBeenLastCalledWith(services[3])
  const transfer = { setData: jest.fn() }
  fireEvent.dragStart(service, { dataTransfer: transfer })
  expect(transfer.setData).toHaveBeenCalledWith('application/x-mutiny-service', 'power')
  fireEvent.dragEnd(service)
  expect(choose).toHaveBeenLastCalledWith(null)
  fireEvent.click(screen.getByRole('button', { name: 'mm' }))
  const size = screen.getByLabelText('Height')
  fireEvent.change(size, { target: { value: '550' } })
  fireEvent.blur(size)
  expect(sizedDefinition(edit.mock.results[0]!.value).typeValues.height).toBe(550)
  view.rerender(ui(false))
  expect(service).toBeDisabled()
  expect(service).toHaveAttribute('draggable', 'false')
  expect(screen.getByLabelText('Height')).toBeDisabled()
})
