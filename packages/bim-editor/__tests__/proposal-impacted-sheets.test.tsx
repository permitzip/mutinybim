/**
 * @jest-environment jsdom
 *
 * The review queue lists the sheets a proposal shows on. On the Showcase's 579 sheets that check takes seconds. It used
 * to run while the panel was drawn, so the page froze when the queue opened, on Approve and again after it.
 */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as kernel from '@permitzip/bim-kernel'
import { asRevision, compareModels, DEFAULT_SETTINGS, executeCommand, type Command, type ModelState } from '@permitzip/bim-kernel'
import { AgentProposalQueueDrawer, type QueuedAgentProposal, type UseAgentProposalQueueResult } from '../src/editor/proposals/AgentProposalQueue'

jest.mock('@permitzip/bim-kernel', () => {
  const actual = jest.requireActual<typeof kernel>('@permitzip/bim-kernel')
  return { ...actual, impactedSheetsSteps: jest.fn(actual.impactedSheetsSteps) }
})
const checks = jest.mocked(kernel.impactedSheetsSteps)

const run = (model: ModelState, command: Command): ModelState => {
  const result = executeCommand(model, command)
  if (!result.ok) throw new Error(result.error.message)
  return { ...result.model, revision: asRevision(Number(model.revision) + 1) }
}
const sheet = (i: number): Command => ({ type: 'create_sheet', sheetId: `s${i}`, number: `G-00${i}`, name: `Sheet ${i}` })
const MODEL_ID = 'impacted-sheets'
const empty: ModelState = { modelId: MODEL_ID, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
const model = [1, 2, 3].map(sheet).reduce(run, empty)
/** The model after someone else's edit. */
const edited = (number: number) => run(model, sheet(number))

/** Adds one line to sheet `i`. */
function proposal(i: number): QueuedAgentProposal {
  const id = `line-${i}`
  const after = run(model, { type: 'add_drawing_item', itemId: id, ownerId: `s${i}`, shape: 'line', points: [{ x: 20, y: 20 }, { x: 25, y: 20 }] })
  return {
    id: `prop-${i}`, reviewVersion: `rv-${i}`, title: `Line on sheet ${i}`, summary: 'Adds a line.', agent: 'Agent', modelId: MODEL_ID,
    baseRevision: 3, currentRevision: 3, stale: false, rebaseStatus: 'clean', diffBasis: 'head',
    createdAt: '2027-01-01T00:00:00.000Z', status: 'pending', stepCount: 1,
    diff: compareModels(model, after), beforeElements: { [id]: null }, afterElements: { [id]: after.elements[id] ?? null },
  }
}

const proposals = [proposal(1), proposal(2)]
const queue: UseAgentProposalQueueResult = { available: true, proposals, pendingCount: 2, loading: false, error: null, refresh: jest.fn(async () => {}), isCurrent: () => true }
const panel = (shown: ModelState) => <AgentProposalQueueDrawer queue={queue} model={shown} viewer={null} selectedIds={[]} open onOpenChange={jest.fn()} onShowInModel={jest.fn()} />
const list = () => screen.getByTestId('proposal-impacted-sheets')

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  }
})
beforeEach(() => checks.mockClear())

it('opens ready for review, then lists the sheets when the check ends', async () => {
  render(panel(model))
  expect(list()).toHaveTextContent('Checking which sheets these changes show on.')
  expect(list()).not.toHaveTextContent('(0)')
  expect(screen.getByTestId('proposal-approve')).toBeEnabled()

  expect(await screen.findByTestId('proposal-sheet-G-001')).toBeInTheDocument()
  expect(list()).toHaveTextContent('Impacted sheets (1)')
  expect(list()).not.toHaveTextContent('Checking')
})

it('drops the check of a proposal the reviewer left', async () => {
  render(panel(model))
  fireEvent.click(screen.getByTestId('proposal-item-prop-2'))
  expect(list()).toHaveTextContent('Checking which sheets')
  expect(await screen.findByTestId('proposal-sheet-G-002')).toBeInTheDocument()
  expect(screen.queryByTestId('proposal-sheet-G-001')).not.toBeInTheDocument()
})

it('finishes a check while others keep editing, then checks again with the list still on screen', async () => {
  const { rerender } = render(panel(model))
  rerender(panel(edited(4)))
  const last = edited(5)
  rerender(panel(last))
  expect(checks).toHaveBeenCalledTimes(1)

  expect(await screen.findByTestId('proposal-sheet-G-001')).toBeInTheDocument()
  await waitFor(() => expect(checks).toHaveBeenCalledTimes(2))
  expect(checks.mock.lastCall?.[0].revision).toBe(last.revision)
  expect(checks.mock.lastCall?.[0].elements).toHaveProperty('s5')
  expect(screen.getByTestId('proposal-sheet-G-001')).toBeInTheDocument()
})

it('says so when the sheets could not be checked', async () => {
  const logged = jest.spyOn(console, 'error').mockImplementation(() => {})
  checks.mockImplementationOnce(function* () { yield; throw new Error('no drawing') })
  render(panel(model))
  expect(await screen.findByText(/These sheets could not be checked/)).toBeInTheDocument()
  expect(screen.getByTestId('proposal-approve')).toBeEnabled()
  logged.mockRestore()
})
