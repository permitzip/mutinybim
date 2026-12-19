// SPDX-License-Identifier: Apache-2.0
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createShowcaseDemoModel } from '@permitzip/bim-first-party/seed'
import { DEFAULT_GROUP_ID, executeCommand, withUpgradePolicy, type Command, type ModelState } from '@permitzip/bim-kernel'
import { readFieldSummary } from '@permitzip/bim-pack-architecture'
import { ReflectionOverlay } from '../src/editor/architecture/ReflectionOverlay'

// Build the full Showcase fixture once, outside the timed interaction with the overlay.
const model = createShowcaseDemoModel('room-response')

function shortImpulse() {
  // Direct is frame 4. The remaining 272 frames at 24 kHz end before W03's 11.34 ms return.
  const wav = Buffer.alloc(44 + 276 * 2)
  wav.write('RIFF')
  wav.write('WAVEfmt ', 8)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(24000, 24)
  wav.writeUInt32LE(48000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.writeUInt32LE(wav.length - 44, 40)
  wav.writeInt16LE(16384, 44 + 4 * 2)
  return { name: 'short.wav', size: wav.length, arrayBuffer: async () => Uint8Array.from(wav).buffer }
}

it('preserves a checked recording and A through invalid geometry or a changed seat group, withholding stale results', async () => {
  const viewer = { canvasPointOf: () => null, onProjectionChange: () => () => undefined }
  const overlay = (state: ModelState) => <ReflectionOverlay model={state} viewer={viewer}
    services={{ editBlocked: null, submit: () => null }} close={() => undefined} />
  const { rerender } = render(overlay(model))
  fireEvent.click(screen.getByText('Room response'))
  fireEvent.click(screen.getByText('Pin A'))
  fireEvent.click(screen.getByText('Import a room reading'))
  fireEvent.change(screen.getByLabelText('Test source'), { target: { value: 'Synthetic' } })
  fireEvent.change(screen.getByLabelText('Ventilation'), { target: { value: 'Air off' } })
  fireEvent.change(screen.getByLabelText('Setup notes'), { target: { value: '測定' } })
  fireEvent.change(screen.getByPlaceholderText('From analyzer, not peak'), { target: { value: '4' } })
  // Flush the mock file's resolved arrayBuffer and the resulting render together.
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Mono impulse WAV or octave CSV'), { target: { files: [shortImpulse()] } })
  })
  expect(screen.getByText('Original file loaded')).toBeTruthy()
  expect(screen.getByText(/through 11\.333 ms/)).toBeTruthy()
  expect(screen.getByRole('img').querySelector('path[stroke-dasharray]')).toBeNull()
  const download = () => screen.getByText('Save original summary').getAttribute('href')!
  const original = download()
  const json = decodeURIComponent(original.slice(original.indexOf(',') + 1))
  expect(readFieldSummary(json).notes).toBe('測定')
  expect(json).toBe(JSON.stringify(JSON.parse(json)))

  const edits: Command[] = [
    { type: 'assign_elements_to_group', ids: ['seat-201-S2'], groupId: DEFAULT_GROUP_ID },
    { type: 'set_parameters', scope: 'instance', id: 'ac-201-W03', values: { ac_gap: null } },
  ]
  for (const edit of edits) {
    const changed = withUpgradePolicy(() => true, () => executeCommand(model, edit))
    if (!changed.ok) throw new Error(changed.error.message)
    rerender(overlay(changed.model))
    expect(screen.getByRole('alert').textContent).toContain('Not proven')
    expect(screen.getByRole('alert').getAttribute('data-slot')).toBe('alert')
    expect(screen.queryByTestId('listening-map')).toBeNull()
    expect(screen.queryByText('Play through import')).toBeNull()
    expect(download()).toBe(original)
    rerender(overlay(model))
    expect(screen.getByTestId('listening-map')).toBeTruthy()
    expect(screen.getByText('Play through import')).toBeTruthy()
    expect(download()).toBe(original)
  }
})

it('limits revalidation to the captured group and refuses an added seat', () => {
  const unrelated = model.elements['dc-rack-dh1-A1']
  const seat = model.elements['seat-201-S1']
  if (unrelated?.kind !== 'part' || seat?.kind !== 'part' || !seat.groupId) throw new Error('Showcase groups missing')
  const readType = jest.fn(() => unrelated.typeId)
  const source = { ...model, elements: { ...model.elements, [unrelated.id]: { ...unrelated, get typeId() { return readType() } } } }
  const viewer = { canvasPointOf: () => null, onProjectionChange: () => () => undefined }
  const overlay = (state: ModelState) => <ReflectionOverlay model={state} viewer={viewer}
    services={{ editBlocked: null, submit: () => 'Exchange refused' }} close={() => undefined} />
  const { rerender } = render(overlay(source))
  expect(readType).toHaveBeenCalled()
  const changed = withUpgradePolicy(() => true, () => executeCommand(source, {
    type: 'create_group', groupId: 'other-room', name: 'Other room',
  }))
  if (!changed.ok) throw new Error(changed.error.message)
  readType.mockClear()
  rerender(overlay(changed.model))
  expect(readType).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Exchange types'))
  const alert = screen.getByRole('alert')
  expect(alert.getAttribute('data-slot')).toBe('alert')
  expect(alert.querySelector('[data-slot="alert-description"]')?.textContent).toBe('Exchange refused')
  const added = withUpgradePolicy(() => true, () => executeCommand(changed.model, {
    type: 'assign_elements_to_group', ids: ['vanity-l1'], groupId: seat.groupId!,
  }))
  if (!added.ok) throw new Error(added.error.message)
  rerender(overlay(added.model))
  expect(screen.getByRole('alert').textContent).toContain('Group membership changed')
  expect(screen.queryByText('Exchange types')).toBeNull()
})

it('uses a shared refusal and disables playback for a pair missing acoustic evidence', () => {
  const viewer = { canvasPointOf: () => null, onProjectionChange: () => () => undefined }
  render(<ReflectionOverlay model={model} viewer={viewer}
    services={{ editBlocked: null, submit: () => null }} close={() => undefined} />)
  fireEvent.click(screen.getByText('Room response'))
  fireEvent.change(screen.getByLabelText('Listener'), { target: { value: 'seat-201-S5' } })
  const alert = screen.getByRole('alert')
  expect(alert.querySelector('[data-slot="alert-description"]')?.textContent).toContain('Not proven')
  expect((screen.getByText('Play current') as HTMLButtonElement).disabled).toBe(true)
})

it('follows a renamed study group without switching the captured seats', () => {
  const groupId = 'other-room'
  const edit = (state: ModelState, command: Command) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(state, command))
    if (!result.ok) throw new Error(result.error.message)
    return result.model
  }
  const created = edit(model, { type: 'create_group', groupId, name: 'Studio A' })
  const split = edit(created, {
    type: 'assign_elements_to_group', groupId, ids: ['seat-201-S5', 'seat-201-S6', 'ac-201-W05'],
  })
  const viewer = { canvasPointOf: () => null, onProjectionChange: () => () => undefined }
  const overlay = (state: ModelState) => <ReflectionOverlay model={state} viewer={viewer}
    services={{ editBlocked: null, submit: () => null }} close={() => undefined} />
  const { rerender } = render(overlay(split))
  const option = screen.getByRole('option', { name: 'Studio A' }) as HTMLOptionElement
  fireEvent.change(screen.getByLabelText('Study group'), { target: { value: option.value } })
  expect((screen.getByLabelText('Speaker') as HTMLSelectElement).value).toBe('seat-201-S5')
  rerender(overlay(edit(split, { type: 'update_group', groupId, name: 'Studio B' })))
  expect(screen.queryByRole('option', { name: 'Studio A' })).toBeNull()
  expect((screen.getByRole('option', { name: 'Studio B' }) as HTMLOptionElement).selected).toBe(true)
  expect((screen.getByLabelText('Speaker') as HTMLSelectElement).value).toBe('seat-201-S5')
})
