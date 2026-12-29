/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, type BranchRef, type CoordinationView, type ModelState } from '@permitzip/bim-kernel'
import { AgentCoordinationDrawer } from '../src/editor/branches/AgentCoordinationDrawer'
import { BranchApprovalDialog } from '../src/editor/branches/BranchApprovalDialog'
import { useCoordinationBoard } from '../src/editor/branches/useCoordination'

const SAMPLE_DECISION = {
  id: 'dec-1',
  line: 'branch-mech',
  lineName: 'Mechanical RTU',
  questionId: 'q-curb',
  questionText: 'What is the required roof curb height under RTU-3?',
  title: 'Hold 18 in. roof curb height under RTU-3',
  decision: 'Use 18 in. insulated seismic curb per OAC alignment.',
  status: 'proposed' as const,
  source: {
    kind: 'meeting' as const,
    title: 'OAC Meeting Minutes #7',
    ref: 'Item 3.4',
    excerpt: 'Confirmed 18 in. minimum curb height for snow drift clearance.',
  },
  proposedBy: { personId: 'p-maya', personName: 'Maya', kind: 'agent' as const, agentId: 'a-claude', name: 'Claude Mechanical' },
  proposedAt: '2026-12-28T05:20:00.000Z',
  seq: 5,
  unseen: true,
  canConfirm: true,
  sourceRedacted: false,
  elementIds: ['rtu-3'],
}

const SAMPLE_VIEW: CoordinationView = {
  note: 'Shared coordination records written on other branches by other people and their agents.',
  currentLine: { id: 'branch-struct', name: 'Structural Framing' },
  latestSeq: 5,
  lastSeenSeq: 2,
  claims: [
    {
      id: 'c-mech',
      line: 'branch-mech',
      lineName: 'Mechanical RTU',
      title: 'Rooftop mechanical equipment',
      summary: 'Sizing RTU-3 and rooftop curb loads.',
      status: 'active',
      role: 'lead',
      actor: { personId: 'p-maya', personName: 'Maya', kind: 'agent', agentId: 'a-claude', name: 'Claude Mechanical' },
      scope: { disciplines: ['mechanical'], areas: ['Roof'], elementIds: ['rtu-3'] },
      claimedAt: '2026-12-28T05:00:00.000Z',
      updatedAt: '2026-12-28T05:00:00.000Z',
      yours: false,
      onCurrentLine: false,
      stale: false,
      overlapsCurrentLine: false,
    },
    {
      id: 'c-struct',
      line: 'branch-struct',
      lineName: 'Structural Framing',
      title: 'Roof steel dunnage',
      status: 'active',
      role: 'lead',
      actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
      scope: { disciplines: ['structure'], areas: ['Roof'], elementIds: ['rtu-3'] },
      claimedAt: '2026-12-28T05:05:00.000Z',
      updatedAt: '2026-12-28T05:05:00.000Z',
      yours: true,
      onCurrentLine: true,
      stale: false,
      overlapsCurrentLine: false,
    },
  ],
  dependencies: [
    {
      id: 'dep-1',
      line: 'branch-struct',
      actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
      origin: 'declared',
      kind: 'element',
      elementIds: ['rtu-3'],
      fields: ['weight'],
      assumption: 'Roof dunnage beams sized for RTU-3 at 10,800 lb',
      recordedAt: '2026-12-28T05:05:00.000Z',
      updatedAt: '2026-12-28T05:05:00.000Z',
      status: 'changed',
      matchingEvents: [],
      sources: [
        {
          line: 'branch-mech',
          lineName: 'Mechanical RTU',
          revision: 9,
          drifts: [{ field: 'weight', label: 'Operating weight', unit: 'lb', previous: 10800, next: 12400, elementId: 'rtu-3' }],
          liveBaseline: { 'rtu-3': { weight: 12400 } },
          livePresence: { 'rtu-3': true },
        },
      ],
    },
  ],
  relevantChanges: [
    {
      event: {
        seq: 4,
        id: 'ev-4',
        sourceLine: 'branch-mech',
        sourceBranchName: 'Mechanical RTU',
        sourceRevision: 9,
        actor: { personId: 'p-maya', personName: 'Maya', kind: 'agent', agentId: 'a-claude', name: 'Claude Mechanical' },
        at: '2026-12-28T05:15:00.000Z',
        kind: 'element_changed',
        elementId: 'rtu-3',
        elementLabel: 'RTU-3',
        deltas: [
          { field: 'typeValues.weight', label: 'Operating weight', unit: 'lb', previous: 10800, next: 12400 },
          { field: 'typeValues.operating_weight', label: 'Operating weight allowance (lb)', unit: 'none', previous: 1300, next: 1850 },
        ],
        summary: 'RTU-3 Operating weight changed 10,800 lb -> 12,400 lb',
      },
      sourceLineName: 'Mechanical RTU',
      matchKind: 'declared_dependency',
      reason: 'Matches declared dependency: Roof dunnage beams sized for RTU-3 at 10,800 lb',
      unseen: true,
    },
  ],
  decisions: [SAMPLE_DECISION],
  pendingConfirmations: [SAMPLE_DECISION],
}

const BRANCHES: readonly BranchRef[] = [
  { branchId: 'branch-mech', modelId: 'm~branch-mech', baseModelId: 'm', name: 'Mechanical RTU', state: 'open', baseRevision: 1, createdBy: 'Maya', createdAt: '2026-12-28T00:00:00.000Z' },
  { branchId: 'branch-struct', modelId: 'm~branch-struct', baseModelId: 'm', name: 'Structural Framing', state: 'open', baseRevision: 1, createdBy: 'Devon', createdAt: '2026-12-28T00:00:00.000Z' },
]

const SAMPLE_REPLY = { type: 'coordination_state' as const, requestId: 'r-1', view: SAMPLE_VIEW, policy: { routine: 'autonomous' as const } }

function makeBoard(overrides?: Partial<ReturnType<typeof useCoordinationBoard>>): ReturnType<typeof useCoordinationBoard> {
  return {
    available: true,
    state: { status: 'ready', view: SAMPLE_VIEW, policy: { routine: 'autonomous' } },
    reload: jest.fn(),
    loadLine: jest.fn(async () => SAMPLE_REPLY),
    needsAttentionCount: 2,
    claimsByBranch: new Map(),
    claimWork: jest.fn(async () => SAMPLE_REPLY),
    recordDependency: jest.fn(async () => SAMPLE_REPLY),
    removeDependency: jest.fn(async () => SAMPLE_REPLY),
    shareHandoff: jest.fn(async () => SAMPLE_REPLY),
    proposeDecision: jest.fn(async () => SAMPLE_REPLY),
    confirmDecision: jest.fn(async () => SAMPLE_REPLY),
    acknowledge: jest.fn(async () => SAMPLE_REPLY),
    acknowledgeEvent: jest.fn(async () => SAMPLE_REPLY),
    ...overrides,
  }
}

describe('AgentCoordinationDrawer & BranchApprovalDialog (#2793)', () => {
  it('renders Needs-you block, supports keyboard tab navigation, confirms sourced decisions and submits claims', async () => {
    const board = makeBoard()
    const onSelectElements = jest.fn()
    const onOpenBranch = jest.fn()
    render(
      <AgentCoordinationDrawer
        board={board}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={['rtu-3']}
        onSelectElements={onSelectElements}
        onOpenBranch={onOpenBranch}
        onOpenRules={jest.fn()}
        onClose={jest.fn()}
      />,
    )

    // Needs-you block shows pending sourced decision with question text and unseen equipment delta.
    expect(screen.getByTestId('coordination-attention')).toBeVisible()
    expect(screen.getByText(/Hold 18 in. roof curb height/)).toBeVisible()
    expect(screen.getByText(/What is the required roof curb height/)).toBeVisible()
    expect(screen.getAllByText(/10,800 lb/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/12,400 lb/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('1,300')).toBeVisible()
    expect(screen.getByText('1,850')).toBeVisible()
    expect(screen.queryByText(/1,300 none/)).toBeNull()

    // Individual "Mark seen" calls per-event acknowledgeEvent(4), NOT cumulative acknowledge.
    fireEvent.click(screen.getByTestId('coordination-ack-change'))
    await waitFor(() => {
      expect(board.acknowledgeEvent).toHaveBeenCalledWith(4)
      expect(board.acknowledge).not.toHaveBeenCalled()
    })

    // Bulk button uses singular phrasing for 1 item ("Mark seen") and calls cumulative acknowledge.
    expect(screen.getByTestId('coordination-mark-all-seen')).toHaveTextContent('Mark seen')

    // Expand compact decision card and confirm sourced decision bound to its exact proposal seq.
    fireEvent.click(screen.getByTestId('coordination-expand-decision'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => {
      expect(board.confirmDecision).toHaveBeenCalledWith('dec-1', 'confirmed', 5, '', undefined)
    })
    // The confirmed card leaves the list, so the keyboard stays in the panel.
    await waitFor(() => expect(screen.getByTestId('coordination-tab-work')).toHaveFocus())

    // Keyboard tab navigation (ArrowRight -> changes -> ArrowRight -> decisions -> Home -> work)
    const workTab = screen.getByTestId('coordination-tab-work')
    const changesTab = screen.getByTestId('coordination-tab-changes')
    const decisionsTab = screen.getByTestId('coordination-tab-decisions')
    workTab.focus()
    fireEvent.keyDown(workTab, { key: 'ArrowRight' })
    expect(changesTab).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(screen.getByTestId('coordination-dep-adopt'))
    fireEvent.change(screen.getByTestId('coordination-dep-review-input'), {
      target: { value: 'Roof dunnage beams re-checked for RTU-3 at 12,400 lb' },
    })
    fireEvent.click(screen.getByTestId('coordination-dep-save-review'))
    await waitFor(() => {
      expect(board.recordDependency).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dep-1',
          origin: 'declared',
          assumption: 'Roof dunnage beams re-checked for RTU-3 at 12,400 lb',
        }),
      )
    })
    fireEvent.click(screen.getByTestId('coordination-dep-remove'))
    await waitFor(() => {
      expect(board.removeDependency).toHaveBeenCalledWith('dep-1')
    })

    fireEvent.keyDown(changesTab, { key: 'ArrowRight' })
    expect(decisionsTab).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(decisionsTab, { key: 'Home' })
    expect(workTab).toHaveAttribute('aria-selected', 'true')

    // Create a new claim
    fireEvent.click(screen.getByTestId('coordination-new-claim-toggle'))
    fireEvent.change(screen.getByLabelText('What are you working on?'), { target: { value: 'Roof hatch framing' } })
    fireEvent.click(screen.getByTestId('coordination-claim-submit'))
    await waitFor(() => {
      expect(board.claimWork).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Roof hatch framing',
          scope: expect.objectContaining({ elementIds: ['rtu-3'] }),
        }),
      )
    })
  })

  it('renders rejected wording, untracked dependencies, non-actionable pending decisions, and search filtering across tabs', () => {
    const view: CoordinationView = {
      ...SAMPLE_VIEW,
      dependencies: [
        ...SAMPLE_VIEW.dependencies.map((d) => ({ ...d, status: 'holds' as const })),
        {
          id: 'dep-untracked',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'assumption',
          assumption: 'Owner will confirm screen color before CD',
          recordedAt: '2026-12-28T05:05:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'untracked',
          matchingEvents: [],
        },
      ],
      decisions: [
        {
          ...SAMPLE_DECISION,
          id: 'dec-other-pending',
          title: 'Other person proposal',
          canConfirm: false,
        },
        {
          ...SAMPLE_DECISION,
          id: 'dec-rejected',
          title: 'Rejected curb option',
          status: 'rejected',
          canConfirm: false,
          confirmedBy: { personId: 'p-maya', personName: 'Maya', kind: 'human', name: 'Maya' },
          confirmedAt: '2026-12-28T05:25:00.000Z',
          confirmationNote: 'Superseded by 18 in. spec',
        },
      ],
      pendingConfirmations: [
        {
          ...SAMPLE_DECISION,
          id: 'dec-other-pending',
          title: 'Other person proposal',
          canConfirm: false,
        },
      ],
      relevantChanges: [],
    }
    const board = makeBoard({ state: { status: 'ready', view, policy: { routine: 'autonomous' } } })
    render(
      <AgentCoordinationDrawer
        board={board}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )

    // Non-actionable pending decision (canConfirm: false) must NOT trigger Needs-you banner.
    expect(screen.queryByTestId('coordination-attention')).toBeNull()
    expect(screen.getByTestId('coordination-policy-badge')).toHaveTextContent('Coordination: Autonomous')

    // Changes tab renders "Not tracked" badge and responds to search filter.
    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    expect(screen.getByText('Not tracked')).toBeVisible()
    fireEvent.change(screen.getByLabelText('Filter coordination items'), { target: { value: 'screen color' } })
    expect(screen.getByText(/Owner will confirm screen color/)).toBeVisible()
    expect(screen.queryByText(/Roof dunnage beams/)).toBeNull()

    // Decisions tab renders "Rejected by Maya" (not "Confirmed by") and NEVER shows "Answered question" on a rejected decision.
    fireEvent.change(screen.getByLabelText('Filter coordination items'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('coordination-tab-decisions'))
    expect(screen.getByText(/Rejected by Maya/)).toBeVisible()
    expect(screen.queryByText(/Confirmed by Maya/)).toBeNull()
    expect(screen.queryByText('Answered question')).toBeNull()
  })

  it('handles offline, unavailable, error and empty states cleanly', () => {
    const onClose = jest.fn()
    const { rerender } = render(
      <AgentCoordinationDrawer
        board={makeBoard({ state: { status: 'error', message: 'Network timeout' } })}
        connected={false}
        canEdit={false}
        currentBranch={null}
        branches={[]}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={onClose}
      />,
    )
    expect(screen.getByTestId('coordination-offline')).toBeVisible()
    expect(screen.getByTestId('coordination-error')).toBeVisible()

    rerender(
      <AgentCoordinationDrawer
        board={makeBoard({ state: { status: 'unavailable' } })}
        connected
        canEdit={false}
        currentBranch={null}
        branches={[]}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={onClose}
      />,
    )
    expect(screen.getByTestId('coordination-unavailable')).toBeVisible()
  })

  it('exposes the routine cross-branch coordination rule in BranchApprovalDialog', () => {
    const main: ModelState = { modelId: 'sample', revision: asRevision(5), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
    const submitCoordination = jest.fn(() => null)
    render(
      <BranchApprovalDialog
        main={main}
        pending={false}
        submit={jest.fn(() => null)}
        submitCoordination={submitCoordination}
        onClose={jest.fn()}
      />,
    )
    const coordSelect = screen.getByTestId('coordination-policy-select')
    expect(coordSelect).toHaveValue('autonomous')
    fireEvent.change(coordSelect, { target: { value: 'ask_each_time' } })
    fireEvent.click(screen.getByTestId('coordination-policy-save'))
    expect(submitCoordination).toHaveBeenCalledWith('ask_each_time')
  })

  it('never displays All clear when dependencies are changed or unverified with no feed events', () => {
    const viewWithFlaggedDep = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          id: 'dep-flagged',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'agent' as const, agentId: 'codex-struct', name: 'Codex Structural' },
          origin: 'declared' as const,
          kind: 'element' as const,
          elementIds: ['rtu-1'],
          assumption: 'Roof framing sized for RTU-1',
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'unverified' as const,
          matchingEvents: [],
        },
      ],
      relevantChanges: [],
      pendingConfirmations: [],
      decisions: [],
    }
    render(
      <AgentCoordinationDrawer
        board={makeBoard({ state: { status: 'ready', view: viewWithFlaggedDep, policy: { routine: 'autonomous' } } })}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    // Flagged dependencies without feed events appear in Needs you so header & drawer attention counts match 1:1.
    expect(screen.getByTestId('coordination-attention')).toBeVisible()
    expect(screen.getByTestId('coordination-attention-dep')).toBeVisible()
    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    expect(screen.queryByText('All clear')).toBeNull()
    expect(screen.getByText('Dependencies need review')).toBeVisible()
    expect(screen.getByTestId('coordination-dep-again')).toHaveTextContent('Check again')
  })

  it('shows what a dependency is based on with real labels and units', () => {
    const view: CoordinationView = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          id: 'dep-units',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'element',
          elementIds: ['rtu-1'],
          fields: ['operating_weight', 'mca', 'supply_cfm'],
          assumption: 'Sized for RTU-1 at 840 kg',
          baseline: { 'rtu-1': { operating_weight: 840, mca: 28, supply_cfm: 2800 } },
          baselineFieldMeta: {
            'rtu-1': {
              operating_weight: { label: 'Operating weight', unit: 'kg' },
              mca: { label: 'MCA', unit: 'A' },
              supply_cfm: { label: 'Supply airflow', unit: 'CFM' },
            },
          },
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'holds',
          matchingEvents: [],
        },
        {
          id: 'dep-multi-el',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'element',
          elementIds: ['deck-a', 'deck-b'],
          fields: ['elevationMm'],
          assumption: 'Both decks verified',
          baseline: { 'deck-a': { elevationMm: 3200 }, 'deck-b': { elevationMm: 3500 } },
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'holds',
          matchingEvents: [],
        },
      ],
      relevantChanges: [],
      pendingConfirmations: [],
      decisions: [],
    }
    render(
      <AgentCoordinationDrawer
        board={makeBoard({ state: { status: 'ready', view, policy: { routine: 'autonomous' } } })}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    const baselines = screen.getAllByTestId('coordination-dep-baseline')
    expect(baselines[0]).toHaveTextContent('Based on Operating weight: 840 kg · MCA: 28 A · Supply airflow: 2,800 CFM')
    expect(baselines[1]).toHaveTextContent('Based on deck-a · Elevation: 3,200 mm · deck-b · Elevation: 3,500 mm')
  })

  it('drops a branch it was asked to read once that branch is out of reach, and keeps showing the rest', async () => {
    let closed = false
    const request = jest.fn(async (req: { readonly focusLine?: string }) => {
      if (closed && req.focusLine) return { type: 'request_refused' as const, requestId: 'r', reason: 'Focus branch was not found.' }
      return { type: 'coordination_state' as const, requestId: 'r', view: SAMPLE_VIEW, policy: { routine: 'autonomous' as const } }
    })
    const channel = { coordinationAvailable: () => true, request }
    let board: ReturnType<typeof useCoordinationBoard> | null = null
    function Harness() {
      board = useCoordinationBoard(channel as never, true)
      return <div data-testid="status">{board.state.status === 'ready' ? `ready ${board.state.refreshError ?? ''}` : board.state.status}</div>
    }
    render(<Harness />)
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('ready'))
    await act(async () => { await board?.loadLine('branch-mech') })
    closed = true
    await act(async () => { board?.reload() })
    await waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.not.objectContaining({ focusLine: expect.anything() })))
    expect(screen.getByTestId('status')).toHaveTextContent(/^ready$/)
  })

  it('opens the dependency to review with the keyboard on it, whatever was filtered', () => {
    render(
      <AgentCoordinationDrawer board={makeBoard({ state: { status: 'ready', view: SAMPLE_VIEW, policy: { routine: 'autonomous' } } })} connected canEdit currentBranch={BRANCHES[1]!} branches={BRANCHES} selectedIds={[]} onSelectElements={jest.fn()} onClose={jest.fn()} />,
    )
    fireEvent.change(screen.getByLabelText('Filter coordination items'), { target: { value: 'nothing like it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(screen.getByTestId('coordination-dependency-card')).toHaveFocus()
  })
})
