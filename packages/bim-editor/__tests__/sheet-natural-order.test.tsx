import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { DEFAULT_SETTINGS, documentIndex, executeCommand, setOrder, withUpgradePolicy, type Command, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { TooltipProvider } from '../src/ui/tooltip'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function modelWithLevel(): ModelState {
  const empty: ModelState = { modelId: 'sheet-natural-order', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  return run(empty, { type: 'create_level', levelId: 'lvl-1', name: 'L1', elevationMm: 0 })
}


function panel(model: ModelState) {
  return (
    <TooltipProvider>
      <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={jest.fn()} onRequest={jest.fn()} onRenameView={jest.fn()} />
    </TooltipProvider>
  )
}

function rowNumbers(): string[] {
  return Array.from(document.querySelectorAll('[data-testid^="sheet-row-"]')).map((row) => (row.getAttribute('data-testid') ?? '').replace('sheet-row-', ''))
}

function withSheets(model: ModelState, sheets: readonly (readonly [string, string, number?])[]): ModelState {
  return sheets.reduce((m, [sheetId, number, sortOrder]) => run(m, { type: 'create_sheet', sheetId, number, name: `Sheet ${number}`, ...(sortOrder === undefined ? {} : { sortOrder }) }), model)
}

describe('Sheet browser order', () => {
  beforeAll(() => {
    HTMLElement.prototype.hasPointerCapture = () => false
    HTMLElement.prototype.setPointerCapture = () => undefined
    HTMLElement.prototype.releasePointerCapture = () => undefined
    HTMLElement.prototype.scrollIntoView = () => undefined
  })

  test('sheets created out of order list in number order, even when only some carry a sortOrder', () => {
    const m = withSheets(modelWithLevel(), [['a', 'S-107', 10], ['b', 'S-201', 20], ['c', 'S-001'], ['d', 'S-100'], ['e', 'S-101'], ['f', 'S-102'], ['g', 'S-106']])
    render(panel(m))
    expect(rowNumbers()).toEqual(['S-001', 'S-100', 'S-101', 'S-102', 'S-106', 'S-107', 'S-201'])
  })

  test('adding S-001 after S-201 puts it first, and renaming re-sorts without touching other numbers', () => {
    let m = withSheets(modelWithLevel(), [['a', 'S-100'], ['b', 'S-201']])
    const view = render(panel(m))
    expect(rowNumbers()).toEqual(['S-100', 'S-201'])
    m = withSheets(m, [['c', 'S-001']])
    view.rerender(panel(m))
    expect(rowNumbers()).toEqual(['S-001', 'S-100', 'S-201'])
    m = run(m, { type: 'set_sheet_properties', sheetId: 'a', number: 'S-300' })
    view.rerender(panel(m))
    expect(rowNumbers()).toEqual(['S-001', 'S-201', 'S-300'])
  })

  test('S-9 before S-10, suffixes after their base, leading zeros kept', () => {
    const m = withSheets(modelWithLevel(), [['a', 'S-10'], ['b', 'S-9'], ['c', 'S-101A'], ['d', 'S-101'], ['e', 'S-002']])
    render(panel(m))
    expect(rowNumbers()).toEqual(['S-002', 'S-9', 'S-10', 'S-101', 'S-101A'])
  })

  test('groups follow drawing-set order and the browser matches the print order', () => {
    const m = withSheets(modelWithLevel(), [['a', 'M-101'], ['b', 'A-001'], ['c', 'S-201'], ['d', 'S-001']])
    render(panel(m))
    const shown = rowNumbers()
    expect(shown).toEqual(['S-001', 'S-201', 'A-001', 'M-101'])
    expect(setOrder(documentIndex(m).sheets).map((s) => s.number)).toEqual(shown)
  })
})
