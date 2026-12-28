import { fireEvent, render, screen } from '@testing-library/react'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { builtinFormTemplate, evaluateFormSchedule } from '@permitzip/bim-kernel'
import { electricalLinkDesign } from '@permitzip/bim-pack-electrical'
import { referenceDistribution } from '../../bim-kernel/__tests__/fixtures/electrical-building'
import { EditCircuitDialog } from '../src/editor/electrical/EditCircuitDialog'

beforeAll(() => {
  installFirstPartyAddOns()
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.setPointerCapture ??= () => undefined
  HTMLElement.prototype.releasePointerCapture ??= () => undefined
  HTMLElement.prototype.scrollIntoView ??= () => undefined
})

test('Edit circuit saves the voltage-drop ground, prints it on the panel and can revert to breaker defaults', async () => {
  const b = referenceDistribution()
  b.place('outlet', 'receptacle', { voltage: 120, load_va: 180 })
  b.ok({ type: 'create_service_link', linkId: 'branch', sourceId: 'l1', positions: [1], electrical: { ratingA: 20 }, members: [{ elementId: 'outlet' }] })
  const form = { kind: 'panel', elementId: 'l1', template: builtinFormTemplate('panel'), rules: 'nec-2020' }
  b.ok({ type: 'create_view', viewId: 'panel', viewType: 'schedule', name: 'L1 circuits', props: { formSchedule: form } })
  const row = () => evaluateFormSchedule(b.head, form).grid.rows[0]
  const wire = () => {
    const link = b.head.elements.branch
    if (link?.kind !== 'service_link') throw new Error('Missing branch')
    return electricalLinkDesign(link)
  }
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
  expect(wire()).toMatchObject({ ratingA: 20, conductors: { phaseSize: '10', groundSize: '10' } })
  expect(row()).toContain('2#10, #10 G')
  await choose('#8')
  expect(row()).toContain('2#8, #8 G')
  await choose('Default for the breaker')
  expect(wire()?.conductors).toBeUndefined()
  expect(row()).toContain('2#12, #12 G')
})
