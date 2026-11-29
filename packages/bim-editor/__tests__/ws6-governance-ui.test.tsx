// @mutinybim-bare-kernel
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  asElementId,
  type BimElement,
  type Command,
  type ModelState,
  type Revision,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { DEFAULT_LINT_CONFIG } from '@permitzip/bim-lint'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { GovernanceImpactBanner } from '../src/editor/checklist/GovernanceImpactBanner'
import { MergesWaiting } from '../src/editor/checklist/MergesWaiting'
import { LintRulesPanel } from '../src/editor/coordination/LintRulesPanel'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'

const eid = (s: string) => asElementId(s)

function modelWithDetails(): ModelState {
  const docPartition = { level: 'project', zone: 'documents', discipline: 'general' as const }
  const level: BimElement = {
    id: eid('lvl-1'),
    kind: 'level',
    version: 1,
    authoredRev: { elevationMm: 1 },
    name: 'Level 1',
    elevationMm: 0,
  }
  const staleDetail: ViewElement = {
    id: eid('det-stale'),
    kind: 'view',
    version: 1,
    authoredRev: {},
    partition: docPartition,
    name: 'Mounting Detail (Stale)',
    viewType: 'detail',
    cropMin: { x: 0, y: 0 },
    cropMax: { x: 3000, y: 3000 },
    props: { linkedElementIds: [eid('missing-eq')] },
  }
  const freshDetail: ViewElement = {
    id: eid('det-fresh'),
    kind: 'view',
    version: 1,
    authoredRev: {},
    partition: docPartition,
    name: 'Mounting Detail (Current)',
    viewType: 'detail',
    cropMin: { x: 0, y: 0 },
    cropMax: { x: 3000, y: 3000 },
    props: { linkedElementIds: [eid('lvl-1')], lastReviewedRevision: 2 },
  }
  return {
    modelId: 'ws6-ui-test',
    revision: 2 as Revision,
    elements: {
      'lvl-1': level,
      'det-stale': staleDetail,
      'det-fresh': freshDetail,
    },
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
}

describe('WS-6 Governance UI', () => {
  it('GovernanceImpactBanner renders self_clashes, decision_impacts with 1-click supersede, and detail_impacts', async () => {
    const onSupersede = jest.fn()
    const onOpenView = jest.fn()
    const onSelect = jest.fn()

    render(
      <GovernanceImpactBanner
        impacts={{
          self_clashes: [{ id: 'sc-1', message: 'Run A crosses Run B by 2 in.', elementIds: ['seg-a', 'seg-b'] }],
          decision_impacts: [
            {
              id: 'det-basis-1',
              kind: 'determination',
              subjectId: 'eq-1',
              key: 'sizing_basis',
              title: 'Approved equipment sizing basis',
              publicNote: 'Signed off at DD milestone',
              superseded: false,
            },
          ],
          detail_impacts: [
            {
              viewId: 'det-stale',
              viewName: 'Mounting Detail (Stale)',
              notice: 'Detail "Mounting Detail (Stale)" may be stale: linked element eq-1 changed.',
            },
          ],
        }}
        onSupersedeDecision={onSupersede}
        onOpenView={onOpenView}
        onSelectElements={onSelect}
      />,
    )

    expect(screen.getByTestId('governance-self-clashes')).toBeInTheDocument()
    expect(screen.getByTestId('governance-self-clashes-count')).toHaveTextContent('1 self-clash')
    expect(screen.getByText(/Run A crosses Run B/)).toBeInTheDocument()

    expect(screen.getByTestId('governance-decision-impacts')).toBeInTheDocument()
    expect(screen.getByText('Approved equipment sizing basis')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('governance-supersede-decision'))
    await waitFor(() => {
      expect(onSupersede).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('governance-decision-superseded-det-basis-1')).toHaveTextContent('Superseded')
    })

    expect(screen.getByTestId('governance-detail-impacts')).toBeInTheDocument()
    expect(screen.getByText('Linked detail may be stale')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('governance-open-detail-det-stale'))
    expect(onOpenView).toHaveBeenCalledWith('det-stale')
  })

  it('MergesWaiting renders GovernanceImpactBanner for standalone/BYO-AI pending governance impacts', async () => {
    const host = createLocalEditorHost({ authorityUrl: 'http://localhost:3100', token: 'test-token' })
    const okJson = (data: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => data })
    const customHost = {
      ...host,
      data: {
        ...host.data,
        responsibilities: {
          list: () => okJson({ responsibilities: [], deciders: [], leads: [], canDecideRequests: false }),
          merges: () => okJson({ proposals: [] }),
          name: () => okJson({}),
          remove: () => okJson({}),
          accept: () => okJson({}),
          take: () => okJson({}),
          decideRequest: () => okJson({}),
          decideMergePart: () => okJson({}),
        },
      },
    }

    render(
      <EditorHostProvider host={customHost as never}>
        <MergesWaiting
          projectId="proj-1"
          model={modelWithDetails()}
          pendingGovernanceImpacts={{
            self_clashes: [{ message: 'Branch run crosses main run.' }],
            decision_impacts: [
              { id: 'det-1', subjectId: 'eq-1', key: 'basis', title: 'Prior basis decision', superseded: false },
            ],
            detail_impacts: [
              { viewId: 'det-stale', viewName: 'Mounting Detail', notice: 'Linked element changed.' },
            ],
          }}
        />
      </EditorHostProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('governance-impact-banner')).toBeInTheDocument()
    })
    expect(screen.getByTestId('governance-self-clashes')).toBeInTheDocument()
    expect(screen.getByTestId('governance-decision-impacts')).toBeInTheDocument()
    expect(screen.getByTestId('governance-detail-impacts')).toBeInTheDocument()
  })

  it('ViewsSheetsPanel displays a Stale badge only on detail views flagged by linked-detail-stale', () => {
    render(
      <TooltipProvider>
        <ViewsSheetsPanel
          model={modelWithDetails()}
          canEdit={true}
          blockedReason=""
          open={{ kind: 'model', mode: '3d' }}
          onOpen={() => {}}
          onRequest={() => {}}
        />
      </TooltipProvider>,
    )

    expect(screen.getByTestId('view-stale-badge-det-stale')).toHaveTextContent('Stale')
    expect(screen.queryByTestId('view-stale-badge-det-fresh')).not.toBeInTheDocument()
  })

  it('LintRulesPanel lists active rules with Kernel/Add-on source, severity, overrides, and Strict Provenance toggle', () => {
    const onConfigChange = jest.fn()
    const submitted: Command[] = []
    const submit = (cmd: Command) => {
      submitted.push(cmd)
      return null
    }

    render(
      <LintRulesPanel
        config={{
          ...DEFAULT_LINT_CONFIG,
          disabled_rules: ['view-shows-nothing'],
          rule_overrides: {
            'equipment-requirements-drift': { params: { numericRelativeTolerance: 0.05 } },
          },
        }}
        onConfigChange={onConfigChange}
        model={modelWithDetails()}
        submit={submit}
      />,
    )

    expect(screen.getByTestId('lint-rules-panel')).toBeInTheDocument()
    expect(screen.getByTestId('lint-rule-row-linked-detail-stale')).toHaveAttribute('data-source', 'kernel')
    expect(screen.getByTestId('lint-rule-row-equipment-requirements-drift')).toHaveAttribute('data-source', 'kernel')
    expect(screen.getByTestId('lint-rule-params-equipment-requirements-drift')).toHaveTextContent('numericRelativeTolerance=0.05')
    expect(screen.getByTestId('lint-rule-override-view-shows-nothing')).toHaveTextContent('Disabled')

    // Toggle strict provenance enforcement -> submits set_strict_provenance command
    expect(screen.getByTestId('strict-provenance-status')).toHaveTextContent('Off')
    fireEvent.click(screen.getByTestId('strict-provenance-toggle'))
    expect(screen.getByTestId('strict-provenance-status')).toHaveTextContent('On')
    expect(submitted).toEqual([{ type: 'set_strict_provenance', enabled: true }])

    // Toggle a rule off -> updates disabled_rules via onConfigChange
    fireEvent.click(screen.getByTestId('lint-rule-switch-linked-detail-stale'))
    expect(onConfigChange).toHaveBeenCalledWith(
      expect.objectContaining({
        disabled_rules: expect.arrayContaining(['view-shows-nothing', 'linked-detail-stale']),
      }),
    )
  })
})
