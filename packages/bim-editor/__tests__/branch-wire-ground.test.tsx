import { fireEvent, render, screen } from '@testing-library/react'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { builtinFormTemplate, evaluateFormSchedule, withUpgradePolicy, type Command } from '@permitzip/bim-kernel'
import { connectedLoadsOnly, electricalLinkDesign, ElectricalLoadEngine } from '@permitzip/bim-pack-electrical'
import { referenceDistribution } from '../../bim-kernel/__tests__/fixtures/electrical-building'
import { EditCircuitDialog } from '../src/editor/electrical/EditCircuitDialog'

beforeAll(() => {
  installFirstPartyAddOns()
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.setPointerCapture ??= () => undefined
  HTMLElement.prototype.releasePointerCapture ??= () => undefined
  HTMLElement.prototype.scrollIntoView ??= () => undefined
})

function model(ratingA = 20, phaseSize?: string, groundSize?: string) {
  const b = referenceDistribution()
  b.place('outlet', 'receptacle', { voltage: 120, load_va: 180 })
  b.ok({ type: 'create_service_link', linkId: 'branch', sourceId: 'l1', positions: [1], electrical: { ratingA, ...(phaseSize && groundSize ? { conductors: { phaseSize, groundSize, sets: 1, material: 'cu' } } : {}) }, members: [{ elementId: 'outlet' }] })
  const form = { kind: 'panel', elementId: 'l1', template: builtinFormTemplate('panel'), rules: 'nec-2020' }
  b.ok({ type: 'create_view', viewId: 'panel', viewType: 'schedule', name: 'L1 circuits', props: { formSchedule: form } })
  const row = () => evaluateFormSchedule(b.head, form).grid.rows[0]
  const wire = () => {
    const link = b.head.elements.branch
    if (link?.kind !== 'service_link') throw new Error('Missing branch')
    return electricalLinkDesign(link)
  }
  return { b, wire, row }
}

test('Edit circuit saves the voltage-drop ground, prints it on the panel and can revert to breaker defaults', async () => {
  const { b, wire, row } = model()
  async function choose(name: string) {
    const dialog = render(<EditCircuitDialog model={b.head} linkId="branch" submit={cmd => { b.ok(cmd); return null }} onClose={() => undefined} />)
    const control = screen.getByLabelText('Wire')
    fireEvent.pointerDown(control, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.pointerUp(control, { button: 0, pointerType: 'mouse' })
    fireEvent.click(control)
    fireEvent.keyDown(await screen.findByRole('option', { name }), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('edit-circuit-save'))
    dialog.unmount()
  }
  expect(row()).toContain('2#12, #12 G')
  await choose('#10')
  expect(wire()).toMatchObject({ ratingA: 20, conductors: { phaseSize: '10', neutralSize: '10', groundSize: '10' } })
  expect(row()).toContain('2#10, #10 G')
  await choose('#8')
  expect(row()).toContain('2#8, #8 G')
  await choose('Default for the breaker')
  expect(wire()?.conductors).toBeUndefined()
  expect(row()).toContain('2#12, #12 G')
})

test('Edit circuit preserves unreadable wire on a description edit and clears it only by choice', async () => {
  const { b, row } = model()
  const conductors = { phaseSize: '10', sets: 1 }
  withUpgradePolicy(() => true, () => b.ok({ type: 'edit_service_link', linkId: 'branch', design: { electrical: { ratingA: 20, conductors } } }))
  let pending = false
  const close = jest.fn()
  const open = () => render(<EditCircuitDialog model={b.head} linkId="branch" submit={cmd => {
    if (pending) return 'Your last change is still saving. Try again in a moment.'
    withUpgradePolicy(() => true, () => b.ok(cmd))
    return null
  }} onClose={close} />)
  const dialog = open()
  expect(screen.getByLabelText('Wire')).toHaveTextContent('Unreadable conductors')
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Kitchen' } })
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  expect(b.el('branch')).toMatchObject({ description: 'Kitchen', design: { electrical: { conductors } } })
  dialog.unmount()
  open()
  fireEvent.click(screen.getByLabelText('Wire'))
  fireEvent.keyDown(await screen.findByRole('option', { name: 'Default for the breaker' }), { key: 'Enter' })
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Island' } })
  pending = true
  close.mockClear()
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  expect(close).not.toHaveBeenCalled()
  expect(screen.getByText(/still saving/)).toBeVisible()
  pending = false
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  expect(b.el('branch')).toMatchObject({ description: 'Island' })
  expect(b.el('branch')).not.toHaveProperty('design.electrical.conductors')
  expect(row()).toContain('2#12, #12 G')
})

test('Take off preserves a pending breaker edit on the same circuit', () => {
  const { b, wire } = model()
  b.place('second', 'receptacle', { voltage: 120, load_va: 180 })
  b.ok({ type: 'add_link_members', linkId: 'branch', members: [{ elementId: 'second' }] })
  const panel = () => <EditCircuitDialog model={b.head} linkId="branch" submit={cmd => { b.ok(cmd); return null }} onClose={() => undefined} />
  const { rerender } = render(panel())
  fireEvent.change(screen.getByLabelText('Breaker (A)'), { target: { value: '30' } })
  fireEvent.click(screen.getByRole('button', { name: /Take second off/i }))
  rerender(panel())
  expect(screen.getByLabelText('Breaker (A)')).toHaveValue('30')
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  expect(wire()?.ratingA).toBe(30)
  expect(b.el('branch')).toMatchObject({ members: [{ elementId: 'outlet' }] })
})

test('a length draft stays editable when Take off leaves a spare', () => {
  const { b, wire } = model()
  const panel = () => <EditCircuitDialog model={b.head} linkId="branch" submit={cmd => { b.ok(cmd); return null }} onClose={() => undefined} />
  const { rerender } = render(panel())
  const length = () => screen.getByLabelText('One-way length (ft)')
  fireEvent.change(length(), { target: { value: '-1' } })
  fireEvent.click(screen.getByRole('button', { name: /Take .* off/i }))
  rerender(panel())
  expect(b.el('branch')).toMatchObject({ members: [] })
  expect(length()).toHaveValue('-1')
  expect(screen.getByTestId('edit-circuit-save')).toBeDisabled()
  fireEvent.change(length(), { target: { value: '50' } })
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  expect(wire()?.lengthFt).toBe(50)
})

test.each(['reset', 'breaker change'])('a %s in transit cannot erase a repair made before it reaches the authority', async action => {
  const { b, wire } = model(60, '2', '8')
  const broken = { phaseSize: '10', sets: 1 }
  if (action === 'reset') withUpgradePolicy(() => true, () => b.ok({ type: 'edit_service_link', linkId: 'branch', design: { electrical: { ratingA: 20, conductors: broken } } }))
  const sent: Command[] = []
  render(<EditCircuitDialog model={b.head} linkId="branch" submit={cmd => { sent.push(cmd); return null }} onClose={() => undefined} />)
  if (action === 'reset') {
    fireEvent.click(screen.getByLabelText('Wire'))
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Default for the breaker' }), { key: 'Enter' })
  } else {
    fireEvent.change(screen.getByLabelText('Breaker (A)'), { target: { value: '20' } })
  }
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  const edit = sent[0]
  if (!edit) throw new Error('Expected wire edit')
  const repaired = { ...broken, material: 'cu' } as const
  b.ok({ type: 'edit_service_link', linkId: 'branch', electrical: { conductors: repaired } })
  const before = b.head
  expect(b.submit(edit)).toMatchObject({ ok: false, error: { code: 'stale_base' } })
  expect(b.head).toBe(before)
  expect(wire()?.conductors).toEqual(repaired)
})

test('a breaker-only edit rechecks a manual set and saves the new ground in the same edit', () => {
  const { b, wire, row } = model(60, '2', '8')
  const start = b.log.length
  render(<EditCircuitDialog model={b.head} linkId="branch" submit={cmd => { b.ok(cmd); return null }} onClose={() => undefined} />)
  fireEvent.change(screen.getByLabelText('Breaker (A)'), { target: { value: '20' } })
  expect(screen.getByText(/Equipment ground #2 /)).toBeTruthy()
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  expect(b.log).toHaveLength(start + 1)
  expect(wire()).toMatchObject({ ratingA: 20, conductors: { phaseSize: '2', groundSize: '2' } })
  expect(row()).toContain('2#2, #2 G')
})

test.each([
  ['40', null, /smaller/],
  ['15', 'Unsupported adoption', /NEC edition/],
  ['', null, /breaker rating/],
] as const)('keeps both saved values if the new rating %s cannot be used (%s)', (value, code, reason) => {
  const { b } = model(20, '10', '10')
  const sizing = { edition: null, engine: new ElectricalLoadEngine(connectedLoadsOnly(code)) }
  const start = b.head
  render(<EditCircuitDialog model={b.head} linkId="branch" sizing={sizing} submit={cmd => { b.ok(cmd); return null }} onClose={() => undefined} />)
  fireEvent.change(screen.getByLabelText('Breaker (A)'), { target: { value } })
  expect(screen.getByTestId('edit-circuit-refusal').textContent).toMatch(reason)
  fireEvent.click(screen.getByTestId('edit-circuit-save'))
  expect(b.head).toBe(start)
})
