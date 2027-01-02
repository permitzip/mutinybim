import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { useElectricalWorkflow } from '../src/editor/electrical/use-electrical-workflow'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import type { Command } from '@permitzip/bim-kernel'
import { CONNECTED_LOAD_ONLY, ElectricalLoadEngine } from '@permitzip/bim-pack-electrical'
import { Building, referenceDistribution } from '../../bim-kernel/__tests__/fixtures/electrical-building'
import { EditCircuitDialog } from '../src/editor/electrical/EditCircuitDialog'
import { AddToCircuitDialog } from '../src/editor/electrical/AddToCircuitDialog'
import { describeCommand } from '../src/editor/model-session'

beforeAll(() => {
  installFirstPartyAddOns()
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.setPointerCapture ??= () => undefined
  HTMLElement.prototype.releasePointerCapture ??= () => undefined
  HTMLElement.prototype.scrollIntoView ??= () => undefined
})

test('Continue circuit takes only local placements and refuses if its real __new__ target disappears', async () => {
  const b = new Building()
  b.place('l1', 'panel208', { panel_name: 'L1' })
  b.ok({ type: 'create_service_link', linkId: '__new__', sourceId: 'l1', positions: [3], members: [] })
  const submit = jest.fn(() => null)
  let placed: (id: string, typeId: string) => void = () => undefined
  const observe = (listener: typeof placed) => {
    placed = listener
    return () => { placed = () => undefined }
  }
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  function Circuit({ generation }: { generation?: string }) {
    const workflow = useElectricalWorkflow({
      projectId: b.head.modelId, actorName: 'Sample', model: b.head, selectedIds: [], editBlocked: null,
      modelToolsBlocked: null, submit, place: () => null, activeTab: '', notify: jest.fn(), select: jest.fn(),
      pickPartAt: jest.fn(), subscribePlacement: observe, modelCopy: { scope: 'main', generation },
    })
    return <><button onClick={workflow.ribbon.continueCircuit?.run}>Continue</button>{workflow.overlay}</>
  }
  const panel = (generation = 'first') => <EditorHostProvider host={host}><Circuit generation={generation || undefined} /></EditorHostProvider>
  const view = render(panel())
  fireEvent.click(screen.getByText('Continue'))
  const control = screen.getByTestId('continue-circuit-circuit-pick')
  fireEvent.pointerDown(control, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.pointerUp(control, { button: 0, pointerType: 'mouse' })
  fireEvent.click(control)
  fireEvent.keyDown(await screen.findByRole('option', { name: /0 on it/ }), { key: 'Enter' })
  fireEvent.click(screen.getByTestId('continue-circuit-start'))
  expect(screen.getByTestId('continue-circuit-status')).toHaveTextContent('L1-3')
  // A short disconnect clears the welcome generation, then restores it.
  view.rerender(panel(''))
  view.rerender(panel())
  expect(screen.getByTestId('continue-circuit-status')).toHaveTextContent('L1-3')
  b.place('other', 'receptacle', { voltage: 120, load_va: 180 })
  view.rerender(panel())
  expect(submit).not.toHaveBeenCalled()
  act(() => placed('other', 'other-device'))
  expect(submit).not.toHaveBeenCalled()
  b.place('mine', 'receptacle', { voltage: 120, load_va: 180 })
  act(() => placed('mine', 'builtin:duplex-receptacle@1'))
  view.rerender(panel())
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ type: 'add_link_members', linkId: '__new__', members: [{ elementId: 'mine' }] }), expect.any(String))
  submit.mockClear()
  b.ok({ type: 'delete_elements', ids: ['__new__'], policy: 'disconnect' })
  b.place('next', 'receptacle', { voltage: 120, load_va: 180 })
  act(() => placed('next', 'builtin:duplex-receptacle@1'))
  view.rerender(panel())
  expect(submit).not.toHaveBeenCalled()
  expect(screen.getByTestId('continue-circuit-problem')).toHaveTextContent('circuit is gone')
  view.rerender(panel('replacement'))
  expect(screen.queryByTestId('continue-circuit-status')).toBeNull()
})

test.each(['Escape', 'Cancel', 'Reopen'])('keeps the circuit draft with its own Add session after %s', async key => {
  const b = new Building()
  b.place('l1', 'panel208', { panel_name: 'L1' })
  b.place('device', 'receptacle', { voltage: 120, load_va: 180 })
  b.place('other', 'receptacle', { voltage: 120, load_va: 180 })
  b.ok({ type: 'create_service_link', linkId: 'old', sourceId: 'l1', positions: [1], members: [{ elementId: 'device' }] })
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  function Circuit({ device }: { device: string }) {
    const workflow = useElectricalWorkflow({
      projectId: b.head.modelId, actorName: 'Sample', model: b.head, selectedIds: [device], editBlocked: null,
      modelToolsBlocked: null, submit: jest.fn(), activeTab: '', place: jest.fn(), notify: jest.fn(), select: jest.fn(), pickPartAt: jest.fn(),
    })
    return <>{workflow.properties}{workflow.overlay}</>
  }
  const session = (device: string) => <EditorHostProvider host={host}><Circuit device={device} /></EditorHostProvider>
  const { rerender } = render(session('device'))
  await act(async () => {})
  fireEvent.click(screen.getByTestId('electrical-props-add'))
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Lobby outlets' } })
  fireEvent.click(screen.getByTestId('circuit-pick-on-plan'))
  const pick = screen.getByTestId('circuit-pick-banner')
  if (key === 'Reopen') {
    rerender(session('other'))
    fireEvent.click(screen.getByTestId('electrical-props-add'))
    expect(screen.queryByTestId('circuit-pick-banner')).toBeNull()
    expect(screen.getByLabelText('Description')).not.toHaveValue('Lobby outlets')
    return
  }
  // The plan clears its selection on an unhandled Escape.
  if (key === 'Escape') expect(fireEvent.keyDown(document.body, { key })).toBe(false)
  else fireEvent.click(within(pick).getByText('Cancel'))
  expect(screen.getByLabelText('Description')).toHaveValue('Lobby outlets')
})

test.each(['new', 'deleted'])('keeps an explicitly picked circuit "%s" distinct from creating a circuit', picked => {
  const b = referenceDistribution()
  b.place('device', 'receptacle', { voltage: 120, load_va: 180 })
  b.ok({ type: 'create_service_link', linkId: 'old', sourceId: 'l1', positions: [1], members: [{ elementId: 'device' }] })
  b.ok({ type: 'create_service_link', linkId: 'new', sourceId: 'l1', positions: [3], electrical: { ratingA: 20 }, members: [] })
  const submit = jest.fn(() => null)
  render(<AddToCircuitDialog model={b.head} memberIds={['device']} initialPanelId="l1" initialCircuitId={picked} newLinkId="fresh"
    submit={submit} onClose={jest.fn()} onDone={jest.fn()} onPlacePanel={jest.fn()} />)
  const add = screen.getByTestId('circuit-submit')
  fireEvent.click(add)
  if (picked === 'deleted') {
    expect(submit).not.toHaveBeenCalled()
    expect(add).toBeDisabled()
  } else {
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      commands: [expect.objectContaining({ linkId: 'old' }), expect.objectContaining({ type: 'add_link_members', linkId: 'new' })],
    }), expect.any(String))
  }
})

test('changing circuit sends one edit and leaves the dialog open on refusal', () => {
  const b = referenceDistribution()
  b.place('device', 'receptacle', { voltage: 120, load_va: 180 })
  b.ok({ type: 'create_service_link', linkId: 'old', sourceId: 'l1', members: [{ elementId: 'device' }] })
  const submit = jest.fn((_command: Command): string | null => null).mockReturnValueOnce('The selected slots were taken.')
  const onDone = jest.fn()
  render(<AddToCircuitDialog model={b.head} memberIds={['device']} initialPanelId="l1" newLinkId="new"
    submit={submit} onClose={jest.fn()} onDone={onDone} onPlacePanel={jest.fn()} />)
  const add = screen.getByTestId('circuit-submit')
  fireEvent.click(add)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    type: 'batch_service_links',
    commands: [
      expect.objectContaining({ type: 'remove_link_members', linkId: 'old' }),
      expect.objectContaining({ type: 'create_service_link', linkId: 'new' }),
    ],
  }), expect.stringContaining('put 1 device on'))
  expect(onDone).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent('The selected slots were taken.')
  fireEvent.click(add)
  expect(submit).toHaveBeenCalledTimes(2)
  const move = submit.mock.calls[1]?.[0]
  if (!move) throw new Error('Missing circuit move')
  expect(describeCommand(b.head, move)).toMatch(/^put 1 device on L1-/)
  expect(onDone).toHaveBeenCalledWith('l1')
})

test('Edit circuit and the panel findings distinguish a recorded zero from a missing load', () => {
  const b = referenceDistribution()
  b.place('zero', 'receptacle', { voltage: 120, load_va: 0 })
  b.place('unknown', 'receptacle', { voltage: 120 })
  b.ok({ type: 'create_service_link', linkId: 'branch', sourceId: 'l1', members: [{ elementId: 'zero' }, { elementId: 'unknown' }] })
  render(<EditCircuitDialog model={b.head} linkId="branch" submit={() => null} onClose={() => undefined} />)
  expect(screen.getByText(/connected load unknown/)).toBeVisible()
  expect(screen.getByText('0 VA')).toBeVisible()
  expect(screen.getByText('no load set')).toBeVisible()
  const report = new ElectricalLoadEngine(CONNECTED_LOAD_ONLY).report(b.head, 'l1')
  expect(report?.findings.find((f) => f.kind === 'no_load')?.elementIds).toEqual(['unknown'])
})
