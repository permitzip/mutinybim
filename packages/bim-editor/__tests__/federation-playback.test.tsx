/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react'
import {
  DEFAULT_SETTINGS, asRevision, executeCommand, prepareFederationMilestone, sha256HexOf, withUpgradePolicy,
  type Command, type FederationPlan, type ModelState,
} from '@permitzip/bim-kernel'
import { MutinyThemeProvider, mutinyDarkTheme, mutinyDefaultTheme } from '@permitzip/bim-ui'
import { FederationPlaybackDialog } from '../src/editor/construction/FederationPlaybackDialog'

jest.mock('../src/contracts/bim/part-geometry', () => ({ initPartGeometry: () => Promise.resolve() }))
jest.mock('../src/editor/construction/FederationViewport', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  return { FederationViewport: ({ visible }: { visible: Set<string> }) => createElement('div', { 'data-testid': 'geometry' }, [...visible].join(', ')) }
})

function modelBytes(modelId: string) {
  const model = withUpgradePolicy(() => true, () => {
    let head: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
    const add = (cmd: Command) => {
      const result = executeCommand(head, cmd)
      if (!result.ok) throw new Error(result.error.message)
      head = result.model
    }
    add({ type: 'create_level', levelId: 'ground', name: 'Ground', elevationMm: 0 })
    add({ type: 'create_element', kind: 'wall', elementId: 'wall', levelId: 'ground', size: { thicknessMm: 160, heightMm: 2500 },
      placement: { kind: 'line', start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } } })
    return head
  })
  return { model, bytes: new TextEncoder().encode(JSON.stringify(model)) }
}

function file(name: string, value: Uint8Array | string): File {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value
  return { name, size: bytes.length, text: async () => new TextDecoder().decode(bytes),
    arrayBuffer: async () => bytes.slice().buffer } as File
}

function sample() {
  const a = modelBytes('sample-architecture')
  const b = modelBytes('sample-structure')
  const snapshots = [file('architecture.model.json', a.bytes), file('structure.model.json', b.bytes)]
  const plan: FederationPlan = {
    projectId: 'local-review', frameId: 'sample-grid', milestoneId: 'concept', reviewedOn: '2027-01-18',
    sources: [a, b].map(({ model, bytes }, i) => ({ id: i === 0 ? 'arch' : 'str', modelId: model.modelId, revision: model.revision,
      contentSha256: sha256HexOf(bytes), discipline: i === 0 ? 'Architecture' : 'Structure',
      registration: { coordinateSetupId: 'reviewed-grid', translationMm: [0, i * 4000, 0], rotationDeg: 0 } })),
    members: [
      { id: 'shell', sourceId: 'arch', elementId: 'wall', state: 'linked' },
      { id: 'core', sourceId: 'str', elementId: 'wall', state: 'provisional' },
    ],
    activities: [{ id: 'shell-install', title: 'Shell install', memberIds: ['shell'], start: '2027-01-01', finish: '2027-01-04' }],
    observations: [{ memberId: 'core', date: '2027-01-07', state: 'in-progress', evidenceRef: 'site-note-17' }],
  }
  const first = prepareFederationMilestone({ ...plan, milestoneId: 'rough' })
  const second = prepareFederationMilestone({ ...plan, milestoneId: 'coordinated',
    members: plan.members.map((member) => member.id === 'core' ? { ...member, state: 'reviewed', reviewRef: 'structure-review-3' } : member) }, first)
  return { snapshots, first, second, receipts: [file('a.json', JSON.stringify(first)), file('b.json', JSON.stringify(second))] }
}

function choose(name: string, files: readonly File[]) {
  fireEvent.change(screen.getByLabelText(name), { target: { files } })
}

describe('local coordination playback', () => {
  it.each(['light', 'dark'] as const)('loads exact files, moves in time and keeps milestone history in the shared %s theme', async (scheme) => {
    const f = sample()
    render(<MutinyThemeProvider colorScheme={scheme}><FederationPlaybackDialog onClose={jest.fn()} /></MutinyThemeProvider>)
    const dialog = screen.getByRole('dialog')
    const themeRoot = dialog.closest<HTMLElement>('[data-mutiny-root]')
    expect(themeRoot?.dataset.mutinyScheme).toBe(scheme)
    expect(themeRoot?.style.getPropertyValue('--mutiny-panel')).toBe((scheme === 'light' ? mutinyDefaultTheme : mutinyDarkTheme).colors.panel)
    choose('Milestone receipts', f.receipts)
    await screen.findByText(/Previous receipt .*loaded/)
    choose('Pinned model snapshots', [file('renamed-later.model.json', '{}')])
    expect(await screen.findByRole('alert')).toHaveTextContent(/does not match any loaded milestone/)
    choose('Pinned model snapshots', f.snapshots)
    expect(await screen.findAllByText(/exact bytes loaded/)).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Prepare local view' }))
    expect(await screen.findByText('2 visible meshes on 2027-01-18')).toBeInTheDocument()
    const shell = screen.getByRole('row', { name: /shell.*arch/ })
    expect(within(shell).getByText('Due by date')).toBeInTheDocument()
    expect(within(shell).getByText('No observation')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'observed' } })
    expect(screen.getByTestId('geometry')).toHaveTextContent(/^federation\/core\/0$/)
    fireEvent.change(screen.getByLabelText('As of'), { target: { value: '2027-01-06' } })
    expect(screen.getByText('0 visible meshes on 2027-01-06')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next date' }))
    expect(screen.getByText('1 visible mesh on 2027-01-07')).toBeInTheDocument()
    expect(screen.getByText(/2027-01-07 · site-note-17/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Milestone', { exact: true }), { target: { value: f.first.sha256 } })
    expect(screen.queryByTestId('geometry')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Prepare local view' }))
    expect(await screen.findByText('provisional')).toBeInTheDocument()
    expect(await screen.findByText('1 visible mesh on 2027-01-18')).toBeInTheDocument()
  })
})
