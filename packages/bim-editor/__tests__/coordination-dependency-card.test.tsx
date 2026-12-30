/** @jest-environment jsdom */
// SPDX-License-Identifier: Apache-2.0
import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { DependencySource, DependencyViewItem } from '@permitzip/bim-kernel'
import { DependencyCard } from '../src/editor/branches/DependencyCard'

const weighs = (weight: number) => ({ 'rtu-1': { weight } })
const mechanical: DependencySource = {
  line: 'b-mech',
  lineName: 'Mechanical',
  revision: 7,
  drifts: [{ field: 'weight', label: 'Operating weight', unit: 'lb', previous: 10800, next: 12400, elementId: 'rtu-1' }],
  liveBaseline: weighs(12400),
  livePresence: { 'rtu-1': true },
}
const dependency: DependencyViewItem = {
  id: 'dep-1',
  line: 'b-struct',
  actor: { personId: 'devon', personName: 'Devon', kind: 'agent', agentId: 'run-1', name: 'Framing agent' },
  origin: 'declared',
  kind: 'element',
  elementIds: ['rtu-1'],
  fields: ['weight'],
  assumption: 'Roof beams sized for RTU-1 at 10,800 lb',
  baseline: weighs(10800),
  recordedAt: '2026-12-28T05:00:00.000Z',
  updatedAt: '2026-12-28T05:00:00.000Z',
  status: 'changed',
  matchingEvents: [],
  sources: [mechanical],
  liveSourceLine: 'b-mech',
  evaluatedAtSeq: 12,
  canManage: true,
}

function show(dep: DependencyViewItem, canEdit = true) {
  const spies = { onSelectElements: jest.fn(), onSave: jest.fn(async () => {}), onReadBranch: jest.fn(async () => {}), onRemove: jest.fn(async () => {}) }
  const card = (next: DependencyViewItem) => <DependencyCard dep={next} here={{ id: 'b-struct', name: 'Structural' }} canEdit={canEdit} {...spies} />
  const { rerender } = render(card(dep))
  return { ...spies, update: (next: DependencyViewItem) => rerender(card(next)) }
}

test('using another branch’s value saves the values shown, with the new assumption', async () => {
  const { onSave } = show(dependency)
  expect(screen.getByTestId('coordination-dep-source')).toHaveTextContent('Operating weight:10,800 lb12,400 lb')
  fireEvent.click(screen.getByTestId('coordination-dep-adopt'))
  const input = screen.getByTestId('coordination-dep-review-input')
  expect(input).toHaveFocus()
  fireEvent.change(input, { target: { value: 'Roof beams checked for RTU-1 at 12,400 lb' } })
  fireEvent.submit(screen.getByTestId('coordination-dep-review-form'))
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: 'dep-1', reviewFromLine: 'b-mech', expectedBaseline: weighs(12400), expectedPresence: { 'rtu-1': true }, expectedEventSeq: 12, assumption: 'Roof beams checked for RTU-1 at 12,400 lb' })))
  expect(onSave).not.toHaveBeenCalledWith(expect.objectContaining({ keepBaseline: true }))
  await waitFor(() => expect(screen.queryByTestId('coordination-dep-review-form')).toBeNull())
})

test('keeping yours is one click', async () => {
  const { onSave } = show(dependency)
  fireEvent.click(screen.getByTestId('coordination-dep-keep'))
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ reviewFromLine: 'b-mech', keepBaseline: true, expectedBaseline: weighs(12400) })))
})

test('a value that changes again during a review can’t be saved until it is shown, and typing is kept', () => {
  const { update } = show(dependency)
  fireEvent.click(screen.getByTestId('coordination-dep-adopt'))
  fireEvent.change(screen.getByTestId('coordination-dep-review-input'), { target: { value: 'Checked' } })
  update({ ...dependency, evaluatedAtSeq: 14, liveSourceRevision: 8 })
  expect(screen.getByTestId('coordination-dep-save-review')).toBeEnabled()
  update({ ...dependency, sources: [{ ...mechanical, drifts: [{ ...mechanical.drifts[0]!, next: 13100 }], liveBaseline: weighs(13100) }] })
  expect(screen.getByTestId('coordination-dep-save-review')).toBeDisabled()
  fireEvent.click(within(screen.getByTestId('coordination-dep-review-stale')).getByRole('button'))
  expect(screen.getByTestId('coordination-dep-source')).toHaveTextContent('13,100 lb')
  fireEvent.click(screen.getByTestId('coordination-dep-adopt'))
  expect(screen.getByTestId('coordination-dep-review-input')).toHaveValue('Checked')
})

test('Escape closes the review and nothing else', () => {
  const outside = jest.fn()
  render(
    <div onKeyDown={outside}>
      <DependencyCard dep={dependency} here={{ id: 'b-struct', name: 'Structural' }} canEdit onSelectElements={jest.fn()} onSave={jest.fn()} onReadBranch={jest.fn()} onRemove={jest.fn()} />
    </div>,
  )
  fireEvent.click(screen.getByTestId('coordination-dep-adopt'))
  fireEvent.keyDown(screen.getByTestId('coordination-dep-review-input'), { key: 'Escape' })
  expect(screen.queryByTestId('coordination-dep-review-form')).toBeNull()
  expect(outside).not.toHaveBeenCalled()
})

test('each branch is settled on its own: a value, a note and one that couldn’t be read', async () => {
  const note = { seq: 11, id: 'ev', line: 'main', sourceLine: 'main', sourceRevision: 3, at: '2026-12-28T05:00:00.000Z', kind: 'handoff_note' as const, deltas: [], summary: 'Curb moves 2 ft east', actor: { personId: 'maya', personName: 'Maya', kind: 'human' as const, name: 'Maya' } }
  const { onSave, onReadBranch } = show({ ...dependency, sources: [mechanical, { line: 'main', lineName: 'Main', drifts: [], notes: [{ ...note, note: 'Keep 14 in. clear' }] }, { line: 'b-elec', lineName: 'Electrical', drifts: [], unread: true }] })
  const rows = screen.getAllByTestId('coordination-dep-source')
  expect(rows).toHaveLength(3)
  expect(rows[1]).toHaveTextContent(/Curb moves 2 ft east.*Keep 14 in. clear/)
  fireEvent.click(screen.getByTestId('coordination-dep-read-note'))
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ reviewFromLine: 'main', keepBaseline: true, expectedEventSeq: 12 })))
  await waitFor(() => expect(screen.getByTestId('coordination-dep-read')).toBeEnabled())
  fireEvent.click(screen.getByTestId('coordination-dep-read'))
  await waitFor(() => expect(onReadBranch).toHaveBeenCalledWith('b-elec'))
})

test('a value from a branch that closed is replaced by this branch’s, including one that isn’t there', async () => {
  const { sources: _sources, liveSourceLine: _line, ...closed } = dependency
  const { onSave } = show({ ...closed, status: 'unverified', targetLine: 'b-mech', targetClosedUnmerged: true, closedBaselineLines: ['b-mech'], recoveryBaseline: weighs(9900), recoveryPresence: { 'rtu-1': true, 'rtu-2': false } })
  expect(screen.getByText('Source branch closed')).toBeVisible()
  fireEvent.click(screen.getByTestId('coordination-dep-recover'))
  expect(screen.getByTestId('coordination-dep-review-form')).toHaveTextContent(/9,900.*rtu-2 isn’t on Structural/)
  fireEvent.submit(screen.getByTestId('coordination-dep-review-form'))
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ reviewFromLine: 'b-struct', expectedBaseline: weighs(9900), expectedPresence: { 'rtu-1': true, 'rtu-2': false }, expectedEventSeq: 12 })))
  expect(onSave).not.toHaveBeenCalledWith(expect.objectContaining({ targetLine: 'b-mech' }))
})

test('people who can’t change it see everything and no buttons that would fail', () => {
  show(dependency, false)
  expect(screen.getByTestId('coordination-dep-source')).toHaveTextContent('12,400 lb')
  expect(screen.queryByTestId('coordination-dep-adopt')).toBeNull()
  expect(screen.queryByTestId('coordination-dep-keep')).toBeNull()
  expect(screen.queryByTestId('coordination-dep-remove')).toBeNull()
})

test('a rejected proposal says so, with who and why, and never reads as decided', () => {
  const { sources: _sources, liveSourceLine: _line, elementIds: _ids, fields: _fields, baseline: _baseline, ...rest } = dependency
  show({ ...rest, kind: 'decision', decisionId: 'dec-1', assumption: 'Curb is 20 in.', outcome: { status: 'rejected', line: 'b-mech', lineName: 'Mechanical', title: 'Curb height', decision: 'Use a 20 in. curb', by: 'Maria', note: 'Submittal was withdrawn' } })
  const card = screen.getByTestId('coordination-dependency-card')
  expect(card).toHaveTextContent('Proposal rejected')
  expect(card).toHaveTextContent('Curb heightUse a 20 in. curb“Submittal was withdrawn”Rejected by Maria on Mechanical')
  expect(card).not.toHaveTextContent(/decided|Decision made/)
})

test('what was decided, by whom and why is shown to people who can’t mark it read', () => {
  const { sources: _sources, liveSourceLine: _line, elementIds: _ids, fields: _fields, baseline: _baseline, ...rest } = dependency
  const decided: DependencyViewItem = { ...rest, kind: 'decision', decisionId: 'dec-1', assumption: 'Curb is 20 in.', outcome: { status: 'rejected', line: 'b-mech', lineName: 'Mechanical', title: 'Curb height', decision: 'Use a 20 in. curb', by: 'Maria', note: 'Submittal was withdrawn' } }
  for (const [dep, canEdit] of [[{ ...decided, canManage: false }, true], [decided, false]] as const) {
    show(dep, canEdit)
    expect(screen.getByTestId('coordination-dep-outcome')).toHaveTextContent('Curb heightUse a 20 in. curb“Submittal was withdrawn”Rejected by Maria on Mechanical')
    expect(screen.queryByTestId('coordination-dep-again')).toBeNull()
    cleanup()
  }
})

test('a changed shape says so instead of showing its data', () => {
  show({ ...dependency, sources: [{ ...mechanical, drifts: [{ field: 'geometry', label: 'Geometry', previous: 'obj:12:aa', next: 'obj:12:bb' }] }] })
  expect(screen.getByTestId('coordination-dep-source')).toHaveTextContent('Geometry changed')
  expect(screen.getByTestId('coordination-dep-source')).not.toHaveTextContent('obj:')
})
