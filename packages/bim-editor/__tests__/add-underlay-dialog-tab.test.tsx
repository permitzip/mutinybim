/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { ACadVersion, BlockRecord, CadDocument, DxfWriter, Insert } from '@node-projects/acad-ts'
import { DEFAULT_SETTINGS, asRevision, executeCommand, type ModelState } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { jsonAnswer } from '../src/host/local-data'
import { TooltipProvider } from '../src/ui/tooltip'
import { AddUnderlayDialog } from '../src/editor/spaces/AddUnderlayDialog'

const underlays = {
  candidates: jest.fn(async () => jsonAnswer({ files: [] })),
  pageInfo: jest.fn(async () => jsonAnswer({})),
  linework: jest.fn(async () => jsonAnswer({ segments: [] })),
}

function modelWith(name: string): ModelState {
  return { modelId: 'underlay-tab-test', revision: asRevision(0), elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem: name === 'a' ? 'imperial' : 'metric' } }
}

function modelWithLevels(levelIds: string[]): ModelState {
  let model: ModelState = {
    modelId: 'underlay-tab-test',
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
  levelIds.forEach((id, i) => {
    const res = executeCommand(model, {
      type: 'create_level',
      levelId: id,
      name: `Level ${id}`,
      elevationMm: i * 3000,
    })
    if (!res.ok) throw new Error(res.error.message)
    model = { ...res.model, revision: asRevision(model.revision + 1) }
  })
  return model
}

function ui(model: ModelState) {
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync', underlays })
  return (
    <EditorHostProvider host={host}>
      <TooltipProvider>
        <AddUnderlayDialog open onOpenChange={() => {}} projectId="sample-warehouse" model={model} levelId={null} levelName={null} submit={() => null} onPlaced={() => {}} />
      </TooltipProvider>
    </EditorHostProvider>
  )
}

describe('Add underlay picker tab', () => {
  it('keeps the tab the person chose when the model saves while the picker is open', () => {
    const { rerender } = render(ui(modelWith('a')))
    expect(screen.getByTestId('underlay-tab-workspace').getAttribute('aria-selected')).toBe('true')
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    expect(screen.getByTestId('underlay-tab-local').getAttribute('aria-selected')).toBe('true')
    // An unrelated save hands the dialog a new model object with the same hosts.
    rerender(ui(modelWith('b')))
    expect(screen.getByTestId('underlay-tab-local').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('underlay-tab-workspace').getAttribute('aria-selected')).toBe('false')
  })

  it('moves the host choice off a level deleted while the picker is open', () => {
    const { rerender } = render(ui(modelWithLevels(['L1', 'L2'])))
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    expect(screen.getByTestId('cad-host-plane').textContent).toContain('Level L1')
    rerender(ui(modelWithLevels(['L2'])))
    expect(screen.getByTestId('cad-host-plane').textContent).toContain('Level L2')
  })

  it.each(['light', 'dark'] as const)('shows the native reader’s external drawing warning in %s mode', async (colorScheme) => {
    const doc = new CadDocument(ACadVersion.AC1018)
    const external = new BlockRecord('ExternalStructure', 'external/structure.dwg')
    doc.blockRecords?.add(external)
    doc.entities?.add(new Insert(external))
    const chunks: string[] = []
    DxfWriter.writeToStream({ write: (chunk: string) => { chunks.push(chunk) } }, doc, false)
    const bytes = new TextEncoder().encode(chunks.join(''))
    render(
      <MutinyThemeProvider colorScheme={colorScheme}>
        {ui(modelWithLevels(['L1']))}
      </MutinyThemeProvider>,
    )
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    fireEvent.change(screen.getByTestId('cad-file-input'), {
      target: { files: [{ name: 'A-101.dxf', arrayBuffer: async () => bytes.buffer }] },
    })
    const warning = await screen.findByTestId('cad-intake-warnings')
    expect(warning.textContent).toContain('External drawing declarations: 1. Referenced files were not opened.')
    expect(warning.textContent).not.toContain('external/structure.dwg')
  })
})
