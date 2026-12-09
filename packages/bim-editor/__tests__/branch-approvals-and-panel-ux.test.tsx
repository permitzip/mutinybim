/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  type ElementId,
  type ModelState,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { SheetCodeChangeBanner } from '../src/editor/code-change/SheetCodeChangeBanner'
import { ScheduleErrorBoundary } from '../src/editor/schedules/ModelSchedulePane'
import { LayoutPrefsProviderFrom } from '../src/editor/layout/LayoutPrefsProvider'
import { ViewPropertiesPanel } from '../src/editor/views-sheets/ViewPropertiesPanel'
import { proposalView } from '../src/contracts/bim/merge/model'
import { MergesWaiting } from '../src/editor/checklist/MergesWaiting'

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = jest.fn()
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = jest.fn()
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
})

const BASE_MODEL: ModelState = {
  modelId: 'site-1~branch123',
  revision: asRevision(1),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
}

const SHEET = { id: 'sheet-1' as ElementId, number: 'P-101' }

function makePlanView(): ViewElement {
  return {
    id: asElementId('v-plan-1'),
    kind: 'view',
    name: 'Level 1 - Plumbing',
    viewType: 'floor_plan',
    version: 1,
    authoredRev: {},
    cropMin: { x: 0, y: 0 },
    cropMax: { x: 10000, y: 10000 },
    props: {
      level: 'Level 1',
      scale: 48,
      discipline: 'plumbing',
    },
  }
}

describe('branch approvals normalization, schedule pane resilience, and properties panel UX', () => {
  it('SheetCodeChangeBanner normalizes branch modelId site-1~branch123 to base modelId site-1', async () => {
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const signoffs = jest.fn(
      async () =>
        new Response(JSON.stringify({ modelId: 'site-1', records: [], dispositions: [], departed: [] }), {
          status: 200,
        }),
    )
    const host = {
      ...local,
      data: {
        ...local.data,
        codeChange: {
          notices: jest.fn(),
          markRead: jest.fn(),
          signoffs,
          record: jest.fn(),
          override: jest.fn(),
        },
      },
    } as unknown as ReturnType<typeof createLocalEditorHost>

    render(
      <EditorHostProvider host={host}>
        <SheetCodeChangeBanner
          projectId="proj-1"
          modelId="site-1~branch123"
          model={BASE_MODEL}
          sheet={SHEET}
          viewerId="user-1"
          onRecheck={() => {}}
        />
      </EditorHostProvider>,
    )

    await waitFor(() =>
      expect(signoffs).toHaveBeenCalledWith({ projectId: 'proj-1', modelId: 'site-1' }, expect.anything()),
    )
    expect(screen.queryByTestId('code-change-banner-error')).toBeNull()
  })

  it('ScheduleErrorBoundary catches render errors in ModelSchedulePane instead of leaving a blank pane', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    let shouldThrow = true
    const onRetry = jest.fn(() => {
      shouldThrow = false
    })

    function FlakyScheduleGrid() {
      if (shouldThrow) throw new Error('Bad unit on custom typeParam column')
      return <div data-testid="recovered-grid">Schedule loaded</div>
    }

    try {
      render(
        <ScheduleErrorBoundary resetKey="sched-1" onRetry={onRetry}>
          <FlakyScheduleGrid />
        </ScheduleErrorBoundary>,
      )

      const alert = screen.getByTestId('model-schedule-error')
      expect(alert).toBeInTheDocument()
      expect(alert).toHaveTextContent("This schedule couldn't be drawn")
      expect(alert).toHaveTextContent('Bad unit on custom typeParam column')

      fireEvent.click(screen.getByRole('button', { name: /retry/i }))
      expect(onRetry).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('recovered-grid')).toHaveTextContent('Schedule loaded')
    } finally {
      spy.mockRestore()
    }
  })

  it('ViewPropertiesPanel Collapse all / Expand all updates sections even after toggling an individual section, and clarifies Batt insulation', () => {
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const view = makePlanView()

    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <LayoutPrefsProviderFrom port={undefined}>
            <ViewPropertiesPanel
              view={view}
              canEdit
              blockedReason=""
              submit={() => null}
              references={[]}
              display="drawing"
              onDisplay={() => {}}
              onRename={() => {}}
              elements={{ [view.id]: view }}
            />
          </LayoutPrefsProviderFrom>
        </TooltipProvider>
      </EditorHostProvider>,
    )

    // Drafting insulation label is clarified as drafted batt insulation only.
    expect(screen.getByLabelText('Batt insulation (drafted)')).toBeInTheDocument()
    expect(screen.getByText(/Graphic pipe and duct insulation is under Visibility \/ Graphics/i)).toBeInTheDocument()

    // Manually collapse vp-crop and expand vp-visibility-graphics first.
    const cropSection = screen.getByTestId('panel-section-vp-crop')
    const vgSection = screen.getByTestId('panel-section-vp-visibility-graphics')
    const generalSection = screen.getByTestId('panel-section-vp-general')

    expect(cropSection).toHaveAttribute('data-collapsed', 'false')
    expect(vgSection).toHaveAttribute('data-collapsed', 'true')

    fireEvent.click(screen.getByTestId('panel-section-toggle-vp-crop'))
    fireEvent.click(screen.getByTestId('panel-section-toggle-vp-visibility-graphics'))

    expect(cropSection).toHaveAttribute('data-collapsed', 'true')
    expect(vgSection).toHaveAttribute('data-collapsed', 'false')

    // Collapse all must collapse every visible section, including vgSection that was just toggled open.
    const toggleAll = screen.getByTestId('vp-toggle-all-sections')
    expect(toggleAll).toHaveTextContent('Collapse all')
    fireEvent.click(toggleAll)

    expect(generalSection).toHaveAttribute('data-collapsed', 'true')
    expect(cropSection).toHaveAttribute('data-collapsed', 'true')
    expect(vgSection).toHaveAttribute('data-collapsed', 'true')
    expect(toggleAll).toHaveTextContent('Expand all')

    // Expand all must reopen every visible section, including cropSection that was previously toggled closed.
    fireEvent.click(toggleAll)

    expect(generalSection).toHaveAttribute('data-collapsed', 'false')
    expect(cropSection).toHaveAttribute('data-collapsed', 'false')
    expect(vgSection).toHaveAttribute('data-collapsed', 'false')
    expect(toggleAll).toHaveTextContent('Collapse all')
  })

  it('hides duplicate Approve button in MergesWaiting once the viewer has already approved their lead slot', async () => {
    const digest = 'a'.repeat(64)
    const pv = proposalView({
      proposal: {
        id: 'prop-1',
        branch_id: 'br-1',
        branch_name: 'HVAC routing',
        base_revision: 10,
        branch_head: 12,
        main_head: 10,
        parts: [{ discipline: 'mechanical', responsibilityIds: [], elementIds: ['el-1'], deltaDigest: digest }],
        conflicts: [],
        status: 'open',
        proposed_by: 'user-proposer',
        created_at: '2026-12-09T16:00:00Z',
      },
      approvals: [
        {
          proposal_id: 'prop-1',
          responsibility_id: null,
          approver_id: 'user-ayush',
          decision: 'approved',
          note: null,
          branch_head: 12,
          delta_digest: digest,
          signoff_seq: 30,
          decided_at: '2026-12-09T16:10:00Z',
        },
      ],
      responsibilities: [],
      leads: [
        { ref: 'user-ayush', label: 'Ayush' },
        { ref: 'user-herin', label: 'Herin' },
      ],
      viewerId: 'user-ayush',
      labelOf: (id) => (id === 'user-ayush' ? 'Ayush' : id === 'user-herin' ? 'Herin' : 'Proposer'),
    })
    expect(pv.parts[0]?.mine?.state).toBe('approved')

    const jsonRes = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const host = {
      ...local,
      data: {
        ...local.data,
        responsibilities: {
          list: jest.fn(async () => jsonRes({ modelId: 'site-1', viewerId: 'user-ayush', powers: { canName: true, canApprove: true, canPropose: true }, leads: [], deciders: [], canDecideRequests: false, candidates: [], firms: [], responsibilities: [] })),
          merges: jest.fn(async () => jsonRes({ modelId: 'site-1', viewerId: 'user-ayush', powers: { canName: true, canApprove: true, canPropose: true }, proposals: [pv] })),
          accept: jest.fn(),
          take: jest.fn(),
          decideRequest: jest.fn(),
          decideMergePart: jest.fn(),
        },
      },
    } as unknown as ReturnType<typeof createLocalEditorHost>

    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <MergesWaiting projectId="proj-1" />
        </TooltipProvider>
      </EditorHostProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('merge-approved-by-you')).toHaveTextContent('Approved by you')
    })
    expect(screen.queryByTestId('merge-approve')).toBeNull()
    expect(screen.getByTestId('merge-decline')).toBeInTheDocument()
  })
})
