/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, type BranchRef, type CoordinationView, type ModelState } from '@permitzip/bim-kernel'
import { AgentCoordinationDrawer } from '../src/editor/branches/AgentCoordinationDrawer'
import { BranchApprovalDialog } from '../src/editor/branches/BranchApprovalDialog'
import type { useCoordinationBoard } from '../src/editor/branches/useCoordination'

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

    // Individual "Mark seen" calls per-event acknowledgeEvent(4), NOT cumulative acknowledge (B9).
    fireEvent.click(screen.getByTestId('coordination-ack-change'))
    await waitFor(() => {
      expect(board.acknowledgeEvent).toHaveBeenCalledWith(4)
      expect(board.acknowledge).not.toHaveBeenCalled()
    })

    // Bulk button uses singular phrasing for 1 item ("Mark seen") and calls cumulative acknowledge.
    expect(screen.getByTestId('coordination-mark-all-seen')).toHaveTextContent('Mark seen')

    // Expand compact decision card and confirm sourced decision bound to its exact proposal seq (N4).
    fireEvent.click(screen.getByTestId('coordination-expand-decision'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm decision' }))
    await waitFor(() => {
      expect(board.confirmDecision).toHaveBeenCalledWith('dec-1', 'confirmed', 5, '', undefined)
    })

    // Keyboard tab navigation (ArrowRight -> changes -> ArrowRight -> decisions -> Home -> work)
    const workTab = screen.getByTestId('coordination-tab-work')
    const changesTab = screen.getByTestId('coordination-tab-changes')
    const decisionsTab = screen.getByTestId('coordination-tab-decisions')
    workTab.focus()
    fireEvent.keyDown(workTab, { key: 'ArrowRight' })
    expect(changesTab).toHaveAttribute('aria-selected', 'true')

    // Dependency card offers inline Mark reviewed (preserving links + updating assumption) and Remove actions (B6 / Codex #8).
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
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

    // Decisions tab renders "Rejected by Maya" (not "Confirmed by") and NEVER shows "Answered question" on a rejected decision (N7).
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

  it('freezes reviewed baseline snapshot when Mark reviewed opens and supports cancel/reopen cleanly (Claude B2 / Codex B5)', async () => {
    const depInitial = {
      id: 'dep-rtu-review',
      line: 'b-struct',
      actor: { personId: 'p-devon', personName: 'Devon', kind: 'agent' as const, agentId: 'codex-struct', name: 'Codex Structural' },
      origin: 'declared' as const,
      kind: 'element' as const,
      elementIds: ['rtu-1'],
      fields: ['weight'],
      assumption: 'Beams sized for 10,800 lb',
      baseline: { 'rtu-1': { weight: 10800 } },
      liveSourceLine: 'b-mech',
      liveSourceRevision: 5,
      liveBaseline: { 'rtu-1': { weight: 12400 } },
      livePresence: { 'rtu-1': true },
      baselineDrifts: [
        { field: 'weight', label: 'Operating weight', elementId: 'rtu-1', elementLabel: 'RTU-1', previous: 10800, next: 12400, unit: 'lb', sourceLine: 'b-mech', sourceBranchName: 'Mechanical' },
      ],
      recordedAt: '2026-12-28T05:00:00.000Z',
      updatedAt: '2026-12-28T05:05:00.000Z',
      status: 'changed' as const,
      matchingEvents: [
        {
          seq: 12,
          id: 'ev-12',
          sourceLine: 'b-mech',
          sourceBranchName: 'Mechanical',
          sourceRevision: 5,
          actor: { personId: 'p-maya', personName: 'Maya', kind: 'agent' as const, agentId: 'claude-mech', name: 'Claude Mechanical' },
          at: '2026-12-28T05:10:00.000Z',
          kind: 'element_changed' as const,
          elementId: 'rtu-1',
          elementLabel: 'RTU-1',
          deltas: [{ field: 'weight', label: 'Operating weight', previous: 10800, next: 12400, unit: 'lb' }],
          summary: 'RTU-1 updated',
        },
      ],
      canManage: true,
    }
    const baseView = {
      ...SAMPLE_VIEW,
      dependencies: [depInitial],
      relevantChanges: [],
      pendingConfirmations: [],
      decisions: [],
    }
    const recordDependency = jest.fn(async (_dep: unknown) => ({
      type: 'coordination_state' as const,
      requestId: 'req-1',
      view: baseView,
      policy: { routine: 'autonomous' as const },
    }))
    const board = makeBoard({
      state: { status: 'ready', view: baseView, policy: { routine: 'autonomous' } },
      recordDependency,
    })
    const { rerender } = render(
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

    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    expect(screen.getByTestId('coordination-dep-review-form')).toBeVisible()

    // Cancel and reopen resets draft cleanly:
    fireEvent.change(screen.getByTestId('coordination-dep-review-input'), { target: { value: 'Draft to discard' } })
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByTestId('coordination-dep-review-form')).toBeNull()
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    expect(screen.getByTestId('coordination-dep-review-input')).toHaveValue('Beams sized for 10,800 lb')

    // An unrelated commit on the source branch bumps `liveSourceRevision` without changing watched values ->
    // MUST NOT trigger the stale warning banner!
    const depUnrelatedCommit = {
      ...depInitial,
      liveSourceRevision: 6,
    }
    rerender(
      <AgentCoordinationDrawer
        board={makeBoard({
          state: { status: 'ready', view: { ...baseView, dependencies: [depUnrelatedCommit] }, policy: { routine: 'autonomous' } },
          recordDependency,
        })}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    expect(screen.queryByTestId('coordination-dep-review-stale')).toBeNull()

    // While the form is open showing 12,400 lb, a live prop update arrives with 15,000 lb!
    const depLater = {
      ...depInitial,
      liveSourceRevision: 7,
      liveBaseline: { 'rtu-1': { weight: 15000 } },
      baselineDrifts: [
        { field: 'weight', label: 'Operating weight', elementId: 'rtu-1', elementLabel: 'RTU-1', previous: 10800, next: 15000, unit: 'lb', sourceLine: 'b-mech', sourceBranchName: 'Mechanical' },
      ],
      matchingEvents: [{ ...depInitial.matchingEvents[0]!, seq: 13, sourceRevision: 6 }],
    }
    rerender(
      <AgentCoordinationDrawer
        board={makeBoard({
          state: { status: 'ready', view: { ...baseView, dependencies: [depLater] }, policy: { routine: 'autonomous' } },
          recordDependency,
        })}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )

    // The visible review form MUST stay frozen on 12,400 lb, show the stale notice, and disable saving until Cancel + reopen.
    const reviewForm = screen.getByTestId('coordination-dep-review-form')
    expect(reviewForm).toHaveTextContent('12,400')
    expect(reviewForm).not.toHaveTextContent('15,000')
    expect(screen.getByTestId('coordination-dep-review-stale')).toBeVisible()
    expect(screen.getByTestId('coordination-dep-save-review')).toBeDisabled()

    // Cancel and reopen picks up the latest 15,000 lb snapshot cleanly and submits exact frozen guards (omitting expectedSourceRevision).
    fireEvent.click(screen.getByText('Cancel'))
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    expect(screen.getByTestId('coordination-dep-review-form')).toHaveTextContent('15,000')
    expect(screen.queryByTestId('coordination-dep-review-stale')).toBeNull()
    fireEvent.change(screen.getByTestId('coordination-dep-review-input'), { target: { value: 'Beams resized for 15,000 lb' } })
    fireEvent.click(screen.getByTestId('coordination-dep-save-review'))
    await waitFor(() => expect(recordDependency).toHaveBeenCalledTimes(1))
    expect(recordDependency).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'dep-rtu-review',
        reviewFromLine: 'b-mech',
        expectedBaseline: { 'rtu-1': { weight: 15000 } },
        expectedPresence: { 'rtu-1': true },
        expectedEventSeq: 13,
        assumption: 'Beams resized for 15,000 lb',
      }),
    )
    expect(recordDependency.mock.calls[0]?.[0]).not.toHaveProperty('expectedSourceRevision')
    expect(recordDependency.mock.calls[0]?.[0]).not.toHaveProperty('displayDrifts')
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
    // Flagged dependencies without feed events appear in Needs you so header & drawer attention counts match 1:1 (Codex R8 Note 1).
    expect(screen.getByTestId('coordination-attention')).toBeVisible()
    expect(screen.getByTestId('coordination-attention-dep')).toBeVisible()
    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    expect(screen.queryByText('All clear')).toBeNull()
    expect(screen.getByText('Dependencies need review')).toBeVisible()
    // Unverified (non-redacted) dependencies expose a direct "Re-verify baseline" action:
    expect(screen.getByTestId('coordination-dep-mark-reviewed')).toHaveTextContent('Re-verify baseline')
  })

  it('formats Watching fields and Current baseline values with server-derived labels, units, and multi-element prefixes', () => {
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
    expect(screen.getByText('Watching: Operating weight, MCA, Supply airflow')).toBeVisible()
    const baselines = screen.getAllByTestId('coordination-dep-baseline')
    expect(baselines[0]).toHaveTextContent('Current baseline: Operating weight: 840 kg · MCA: 28 A · Supply airflow: 2,800 CFM')
    expect(baselines[1]).toHaveTextContent('Current baseline: deck-a · Elevation: 3,200 mm · deck-b · Elevation: 3,500 mm')
  })

  it('re-verifies unverified dependency against current open branch when reviewed branch closed unmerged (Claude R10 #1) and displays 3D Z coordinates (Codex R10)', async () => {
    const closedBranch: BranchRef = {
      ...BRANCHES[0]!,
      branchId: 'branch-closed',
      name: 'Abandoned Mech Study',
      state: 'closed',
    }
    const view: CoordinationView = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          id: 'dep-closed-unverified',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'element',
          elementIds: ['rtu-1'],
          baselineLine: 'branch-closed',
          assumption: 'Sized from abandoned branch',
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'unverified',
          matchingEvents: [],
        },
      ],
      relevantChanges: [
        {
          ...SAMPLE_VIEW.relevantChanges[0]!,
          event: {
            ...SAMPLE_VIEW.relevantChanges[0]!.event,
            seq: 9,
            deltas: [
              { field: 'position', label: 'Position', previous: { x: 1000, y: 2000, z: 3000 }, next: { x: 1000, y: 2000, z: 3500 }, unit: 'mm' },
            ],
          },
        },
      ],
      pendingConfirmations: [],
      decisions: [],
    }
    const board = makeBoard({ state: { status: 'ready', view, policy: { routine: 'autonomous' } } })
    render(
      <AgentCoordinationDrawer
        board={board}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={[...BRANCHES, closedBranch]}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    // 3D point deltas include distinct Z coordinates (3000 -> 3500).
    expect(screen.getByText('(1000, 2000, 3000) mm')).toBeVisible()
    expect(screen.getByText('(1000, 2000, 3500) mm')).toBeVisible()

    // Re-verifying a dependency whose reviewed branch closed unmerged recaptures from currentBranch (branch-struct), not branch-closed.
    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    fireEvent.click(screen.getByTestId('coordination-dep-save-review'))
    await waitFor(() => {
      expect(board.recordDependency).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dep-closed-unverified',
          reviewFromLine: 'branch-struct',
        }),
      )
    })
  })

  it('preserves open-branch baseline on history-trimmed Re-verify and clears closed explicit targetLine (Claude R11 B2 / Codex R11 B1)', async () => {
    const firstBranch = BRANCHES[0]
    const structBranch = BRANCHES[1]
    if (!firstBranch || !structBranch) throw new Error('Expected seeded branches')
    const closedBranch: BranchRef = {
      ...firstBranch,
      branchId: 'branch-closed-explicit',
      name: 'Closed Mech Target',
      state: 'closed',
    }
    const view: CoordinationView = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          id: 'dep-open-trimmed',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'element',
          elementIds: ['lvl-roof'],
          fields: ['elevationMm'],
          baseline: { 'lvl-roof': { elevationMm: 4800 } },
          baselineLine: 'branch-mech',
          baselineSourceLines: ['branch-mech'],
          evaluatedAtSeq: 602,
          assumption: 'Roof elevation 4,800 mm from open Mech branch',
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'unverified',
          matchingEvents: [],
        },
        {
          id: 'dep-closed-explicit-target',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'element',
          targetLine: 'branch-closed-explicit',
          elementIds: ['lvl-roof'],
          fields: ['elevationMm'],
          baseline: { 'lvl-roof': { elevationMm: 4800 } },
          baselineLine: 'branch-closed-explicit',
          baselineSourceLines: ['branch-closed-explicit'],
          closedBaselineLines: ['branch-closed-explicit'],
          targetClosedUnmerged: true,
          evaluatedAtSeq: 603,
          assumption: 'Explicitly targeted closed Mech branch',
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'unverified',
          matchingEvents: [],
        },
      ],
      relevantChanges: [],
      pendingConfirmations: [],
      decisions: [],
    }
    const board = makeBoard({ state: { status: 'ready', view, policy: { routine: 'autonomous' } } })
    render(
      <AgentCoordinationDrawer
        board={board}
        connected
        canEdit
        currentBranch={structBranch}
        branches={[...BRANCHES, closedBranch]}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    const reverifyButtons = screen.getAllByTestId('coordination-dep-mark-reviewed')
    expect(reverifyButtons).toHaveLength(2)

    // 1. Open-branch history-trimmed dep: omits `reviewFromLine` so Mech's 4,800 mm is preserved, and sends `expectedEventSeq: 602`!
    const firstBtn = reverifyButtons[0]
    if (!firstBtn) throw new Error('Expected first re-verify button')
    fireEvent.click(firstBtn)
    expect(screen.getByText(/Preserving recorded baseline/i)).toBeVisible()
    fireEvent.click(screen.getByTestId('coordination-dep-save-review'))
    await waitFor(() => {
      const firstCall = (board.recordDependency as jest.Mock).mock.calls[0]?.[0] as Record<string, unknown> | undefined
      expect(firstCall).toMatchObject({
        id: 'dep-open-trimmed',
        expectedEventSeq: 602,
      })
      expect(firstCall?.reviewFromLine).toBeUndefined()
    })

    // 2. Closed-unmerged explicit target dep: sets `reviewFromLine: 'branch-struct'` AND clears dead `targetLine`!
    const remainingButtons = screen.getAllByTestId('coordination-dep-mark-reviewed')
    const secondBtn = remainingButtons[1]
    if (!secondBtn) throw new Error('Expected second re-verify button')
    fireEvent.click(secondBtn)
    expect(screen.getByText(/clear the closed branch target/i)).toBeVisible()
    fireEvent.click(screen.getByTestId('coordination-dep-save-review'))
    await waitFor(() => {
      const secondCall = (board.recordDependency as jest.Mock).mock.calls[1]?.[0] as Record<string, unknown> | undefined
      expect(secondCall).toMatchObject({
        id: 'dep-closed-explicit-target',
        reviewFromLine: 'branch-struct',
      })
      expect(secondCall?.targetLine).toBeUndefined()
    })
  })

  it('displays authoritative multi-element baselineDrifts matching review submission (Codex R12 B1), shows Source branch closed with recoveryBaseline binding (Codex R12 B3 / Claude #2/#3), and toggles Needs you', async () => {
    const firstBranch = BRANCHES[0]
    const structBranch = BRANCHES[1]
    if (!firstBranch || !structBranch) throw new Error('Expected seeded branches')
    const closedBranch: BranchRef = {
      ...firstBranch,
      branchId: 'branch-closed-r12',
      name: 'Abandoned Mech',
      state: 'closed',
    }
    const view: CoordinationView = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          id: 'dep-multi-cd',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'element',
          elementIds: ['lvl-c', 'lvl-d'],
          fields: ['elevationMm'],
          baseline: { 'lvl-c': { elevationMm: 3000 }, 'lvl-d': { elevationMm: 3000 } },
          baselineDrifts: [
            {
              field: 'elevationMm',
              label: 'Elevation',
              elementId: 'lvl-c',
              elementLabel: 'Level C',
              previous: 3000,
              next: 3600,
              unit: 'mm',
              sourceLine: 'branch-mech',
              sourceBranchName: 'MEP option: 2N CRAH study',
            },
          ],
          liveSourceLine: 'branch-mech',
          liveBaseline: { 'lvl-c': { elevationMm: 3600 }, 'lvl-d': { elevationMm: 3000 } },
          evaluatedAtSeq: 11,
          assumption: 'Levels C and D at 3,000 mm',
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'changed',
          matchingEvents: [
            {
              seq: 11,
              id: 'ev-elec-d',
              sourceLine: 'branch-elec',
              sourceBranchName: 'Elec',
              sourceRevision: 5,
              actor: { personId: 'p-elec', kind: 'human', name: 'Elec' },
              at: '2026-12-28T05:05:00.000Z',
              kind: 'element_changed',
              elementId: 'lvl-d',
              elementLabel: 'Level D',
              deltas: [{ field: 'elevationMm', label: 'Elevation', elementId: 'lvl-d', elementLabel: 'Level D', previous: 3000, next: 3600, unit: 'mm' }],
              summary: 'Level D updated (3,000 mm -> 3,600 mm)',
            },
          ],
        },
        {
          id: 'dep-closed-rec',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'human', name: 'Devon' },
          origin: 'declared',
          kind: 'element',
          elementIds: ['lvl-c', 'lvl-d'],
          fields: ['elevationMm'],
          baseline: { 'lvl-c': { elevationMm: 3500 }, 'lvl-d': { elevationMm: 3600 } },
          baselineLine: 'branch-closed-r12',
          baselineSourceLines: ['branch-closed-r12', 'branch-elec'],
          closedBaselineLines: ['branch-closed-r12'],
          recoveryBaseline: { 'lvl-c': { elevationMm: 3900 } },
          assumption: 'Closed branch recovery test',
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'unverified',
          matchingEvents: [],
        },
      ],
      relevantChanges: [],
      pendingConfirmations: [],
      decisions: [],
    }
    const board = makeBoard({ state: { status: 'ready', view, policy: { routine: 'autonomous' } } })
    render(
      <AgentCoordinationDrawer
        board={board}
        connected
        canEdit
        currentBranch={structBranch}
        branches={[...BRANCHES, closedBranch]}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    // Needs you toggle hides & restores the attention cards cleanly.
    const toggleBtn = screen.getByTestId('coordination-toggle-attention')
    expect(toggleBtn).toHaveTextContent('Hide')
    fireEvent.click(toggleBtn)
    expect(toggleBtn).toHaveTextContent('Show')
    fireEvent.click(toggleBtn)
    expect(toggleBtn).toHaveTextContent('Hide')

    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    // Codex R12 B1: Card MUST display Mech's authoritative Level C drift (matching what Mark reviewed submits), NOT Elec's Level D!
    expect(screen.getByText(/Live values on MEP option: 2N CRAH study/)).toBeVisible()
    expect(screen.getByText(/Level C · Elevation:/)).toBeVisible()
    expect(screen.queryByText(/Level D updated/)).toBeNull()

    // Claude R12 #2/#3 + Codex R12 B3: Closed branch displays "Source branch closed" (not "History incomplete"),
    // previews exact recovery value (3,900 mm), and binds `expectedBaseline` to `recoveryBaseline`!
    expect(screen.getAllByText('Source branch closed').length).toBeGreaterThanOrEqual(1)
    const buttons = screen.getAllByTestId('coordination-dep-mark-reviewed')
    const closedReverifyBtn = buttons[1]
    if (!closedReverifyBtn) throw new Error('Expected closed re-verify button')
    fireEvent.click(closedReverifyBtn)
    expect(screen.getByText(/3,900 mm/)).toBeVisible()
    fireEvent.click(screen.getByTestId('coordination-dep-save-review'))
    await waitFor(() => {
      expect(board.recordDependency).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dep-closed-rec',
          reviewFromLine: 'branch-struct',
          expectedBaseline: { 'lvl-c': { elevationMm: 3900 } },
        }),
      )
    })
  })

  it('binds absent elements in closed-branch recovery and shows pending decisions in Decisions tab when Needs you is collapsed', async () => {
    const viewWithAbsentAndPending = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          id: 'dep-absent-rec',
          line: 'branch-struct',
          actor: { personId: 'p-devon', personName: 'Devon', kind: 'agent' as const, agentId: 'codex-struct', name: 'Codex Structural' },
          origin: 'declared' as const,
          kind: 'element' as const,
          elementIds: ['lvl-abs'],
          fields: ['elevationMm'],
          assumption: 'Level abs at 3,500 mm',
          baseline: { 'lvl-abs': { elevationMm: 3500 } },
          baselineLine: 'branch-closed',
          baselineSourceLines: ['branch-closed'],
          closedBaselineLines: ['branch-closed'],
          recoveryPresence: { 'lvl-abs': false },
          recordedAt: '2026-12-28T05:00:00.000Z',
          updatedAt: '2026-12-28T05:05:00.000Z',
          status: 'unverified' as const,
          matchingEvents: [],
          canManage: true,
        },
      ],
      relevantChanges: [],
    }
    const board = makeBoard({ state: { status: 'ready', view: viewWithAbsentAndPending, policy: { routine: 'autonomous' } } })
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

    // Collapsing Needs you keeps pending decisions visible inside the Decisions tab (no empty-tab trap).
    fireEvent.click(screen.getByTestId('coordination-toggle-attention'))
    fireEvent.click(screen.getByTestId('coordination-tab-decisions'))
    expect(screen.getByText(/Hold 18 in\. roof curb height under RTU-3/)).toBeVisible()

    // Closed-branch absent recovery previews absent element and binds `expectedPresence: { 'lvl-abs': false }` (Codex R13 B4).
    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    expect(screen.getByTestId('coordination-dep-review-form')).toHaveTextContent(/Will record as absent on Structural Framing: lvl-abs/)
    fireEvent.click(screen.getByTestId('coordination-dep-save-review'))
    await waitFor(() => {
      expect(board.recordDependency).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dep-absent-rec',
          reviewFromLine: 'branch-struct',
          expectedPresence: { 'lvl-abs': false },
        }),
      )
    })

    // Recovery preview displays ALL 7 recovered elements (never silently truncating past 6 before submit).
    const sevenRecovery: Record<string, Record<string, number>> = {}
    for (let i = 1; i <= 7; i += 1) sevenRecovery[`lvl-${i}`] = { elevationMm: 3000 + i * 100 }
    const viewSeven = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          ...viewWithAbsentAndPending.dependencies[0]!,
          id: 'dep-seven-rec',
          elementIds: Object.keys(sevenRecovery),
          recoveryBaseline: sevenRecovery,
          recoveryPresence: Object.fromEntries(Object.keys(sevenRecovery).map((k) => [k, true])),
        },
      ],
      relevantChanges: [],
    }
    render(
      <AgentCoordinationDrawer
        board={makeBoard({ state: { status: 'ready', view: viewSeven, policy: { routine: 'autonomous' } } })}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    const changesTabs = screen.getAllByTestId('coordination-tab-changes')
    fireEvent.click(changesTabs[changesTabs.length - 1]!)
    const reviewBtns = screen.getAllByTestId('coordination-dep-mark-reviewed')
    fireEvent.click(reviewBtns[reviewBtns.length - 1]!)
    const forms = screen.getAllByTestId('coordination-dep-review-form')
    expect(forms[forms.length - 1]).toHaveTextContent(/lvl-7/)
    expect(forms[forms.length - 1]).toHaveTextContent(/3,700 mm/)
  })

  it('offers direct Adopt and Keep my baseline actions with live drifts, frozen guards, and stale-state disable when a dependency has historyGapLines', async () => {
    const viewWithGap: CoordinationView = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          ...SAMPLE_VIEW.dependencies[0]!,
          id: 'dep-gap-ui',
          status: 'unverified',
          baselineDrifts: undefined,
          liveBaseline: undefined,
          liveSourceLine: undefined,
          matchingEvents: [],
          evaluatedAtSeq: 13,
          historyGapLines: ['branch-mech'],
          historyGapDetails: [
            {
              line: 'branch-mech',
              lineName: 'Mechanical Option A',
              revision: 42,
              drifts: [
                {
                  field: 'elevationMm',
                  label: 'Elevation',
                  elementId: 'lvl-x',
                  previous: 3000,
                  next: 4200,
                  unit: 'mm',
                  sourceLine: 'branch-mech',
                  sourceBranchName: 'Mechanical Option A',
                },
              ],
              liveBaseline: { 'lvl-x': { elevationMm: 4200 } },
              livePresence: { 'lvl-x': true },
            },
          ],
        },
      ],
      relevantChanges: [],
      pendingConfirmations: [],
      decisions: [],
    }
    const board = makeBoard({ state: { status: 'ready', view: viewWithGap, policy: { routine: 'autonomous' } } })
    const { rerender } = render(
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

    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    expect(screen.getByTestId('coordination-dep-gap-actions')).toBeVisible()
    expect(screen.getByTestId('coordination-dep-gap-drifts-branch-mech')).toHaveTextContent(/4,200 mm/)
    expect(screen.getByTestId('coordination-dep-save-review')).toHaveTextContent('Verify unchanged')

    fireEvent.click(screen.getByTestId('coordination-dep-gap-keep-branch-mech'))
    await waitFor(() => {
      expect(board.recordDependency).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dep-gap-ui',
          reviewFromLine: 'branch-mech',
          keepBaseline: true,
          expectedEventSeq: 13,
          expectedBaseline: { 'lvl-x': { elevationMm: 4200 } },
          expectedPresence: { 'lvl-x': true },
        }),
      )
    })

    // Reopen and adopt the gapped branch directly with frozen guards:
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    fireEvent.click(screen.getByTestId('coordination-dep-gap-adopt-branch-mech'))
    await waitFor(() => {
      expect(board.recordDependency).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dep-gap-ui',
          reviewFromLine: 'branch-mech',
          keepBaseline: undefined,
          expectedEventSeq: 13,
          expectedBaseline: { 'lvl-x': { elevationMm: 4200 } },
          expectedPresence: { 'lvl-x': true },
        }),
      )
    })

    // Reopen and simulate newer values arriving (5100 mm) -> stale warning disables Adopt, Keep, and Verify unchanged!
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    const updatedView: CoordinationView = {
      ...viewWithGap,
      dependencies: [
        {
          ...viewWithGap.dependencies[0]!,
          evaluatedAtSeq: 14,
          historyGapDetails: [
            {
              ...viewWithGap.dependencies[0]!.historyGapDetails![0]!,
              liveBaseline: { 'lvl-x': { elevationMm: 5100 } },
            },
          ],
        },
      ],
    }
    rerender(
      <AgentCoordinationDrawer
        board={makeBoard({ state: { status: 'ready', view: updatedView, policy: { routine: 'autonomous' } } })}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    expect(screen.getByTestId('coordination-dep-review-stale')).toBeVisible()
    expect(screen.getByTestId('coordination-dep-gap-adopt-branch-mech')).toBeDisabled()
    expect(screen.getByTestId('coordination-dep-gap-keep-branch-mech')).toBeDisabled()
    expect(screen.getByTestId('coordination-dep-save-review')).toBeDisabled()
  })

  it('disables Adopt and Keep when a gapped branch snapshot was not preloaded and loads its live diff on demand (Codex R17 B3)', async () => {
    const unloadedGapView: CoordinationView = {
      ...SAMPLE_VIEW,
      dependencies: [
        {
          ...SAMPLE_VIEW.dependencies[0]!,
          id: 'dep-gap-unloaded',
          status: 'unverified',
          baselineDrifts: undefined,
          liveBaseline: undefined,
          liveSourceLine: undefined,
          matchingEvents: [],
          evaluatedAtSeq: 20,
          historyGapLines: ['branch-mech'],
          historyGapDetails: [
            {
              line: 'branch-mech',
              lineName: 'Mechanical RTU',
              drifts: [],
            },
          ],
        },
      ],
      relevantChanges: [],
      pendingConfirmations: [],
      decisions: [],
    }
    const loadedGapView: CoordinationView = {
      ...unloadedGapView,
      dependencies: [
        {
          ...unloadedGapView.dependencies[0]!,
          historyGapDetails: [
            {
              line: 'branch-mech',
              lineName: 'Mechanical RTU',
              revision: 15,
              drifts: [
                {
                  field: 'weight',
                  label: 'Operating weight',
                  elementId: 'rtu-3',
                  previous: 10800,
                  next: 12900,
                  unit: 'lb',
                  sourceLine: 'branch-mech',
                  sourceBranchName: 'Mechanical RTU',
                },
              ],
              liveBaseline: { 'rtu-3': { weight: 12900 } },
              livePresence: { 'rtu-3': true },
            },
          ],
        },
      ],
    }
    const loadLine = jest.fn(async () => ({
      type: 'coordination_state' as const,
      requestId: 'r-load',
      view: loadedGapView,
      policy: { routine: 'autonomous' as const },
    }))
    const board = makeBoard({
      state: { status: 'ready', view: unloadedGapView, policy: { routine: 'autonomous' } },
      loadLine,
    })
    const { rerender } = render(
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

    fireEvent.click(screen.getByTestId('coordination-tab-changes'))
    fireEvent.click(screen.getByTestId('coordination-dep-mark-reviewed'))
    // Without a preloaded snapshot, BOTH Adopt and Keep are disabled — zero unguarded submission!
    expect(screen.getByTestId('coordination-dep-gap-adopt-branch-mech')).toBeDisabled()
    expect(screen.getByTestId('coordination-dep-gap-keep-branch-mech')).toBeDisabled()
    expect(screen.getByTestId('coordination-dep-gap-load-branch-mech')).toBeEnabled()

    // Clicking "Load live diff" fetches that branch's live snapshot and enables guarded actions.
    fireEvent.click(screen.getByTestId('coordination-dep-gap-load-branch-mech'))
    await waitFor(() => expect(loadLine).toHaveBeenCalledWith('branch-mech'))
    rerender(
      <AgentCoordinationDrawer
        board={makeBoard({ state: { status: 'ready', view: loadedGapView, policy: { routine: 'autonomous' } }, loadLine, recordDependency: board.recordDependency })}
        connected
        canEdit
        currentBranch={BRANCHES[1]!}
        branches={BRANCHES}
        selectedIds={[]}
        onSelectElements={jest.fn()}
        onClose={jest.fn()}
      />,
    )
    expect(screen.getByTestId('coordination-dep-gap-drifts-branch-mech')).toHaveTextContent(/12,900 lb/)
    expect(screen.getByTestId('coordination-dep-gap-adopt-branch-mech')).toBeEnabled()
    expect(screen.getByTestId('coordination-dep-gap-keep-branch-mech')).toBeEnabled()
    expect(screen.queryByTestId('coordination-dep-review-stale')).toBeNull()

    fireEvent.click(screen.getByTestId('coordination-dep-gap-adopt-branch-mech'))
    await waitFor(() => {
      expect(board.recordDependency).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dep-gap-unloaded',
          reviewFromLine: 'branch-mech',
          expectedEventSeq: 20,
          expectedBaseline: { 'rtu-3': { weight: 12900 } },
          expectedPresence: { 'rtu-3': true },
        }),
      )
    })
  })
})
