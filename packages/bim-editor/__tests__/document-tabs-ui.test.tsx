import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { TooltipProvider } from '../src/ui/tooltip'
import { DocumentTabBar } from '../src/editor/views-sheets/DocumentTabBar'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
  if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function modelWithViewAndSheet(): ModelState {
  let model: ModelState = { modelId: 'tabs', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  model = run(model, { type: 'create_level', levelId: 'lvl-1', name: 'Level 1', elevationMm: 0 })
  model = run(model, { type: 'create_view', viewId: 'v-l1', name: 'Level 1', viewType: 'floor_plan', props: { level: 'Level 1', scale: 96 } })
  model = run(model, { type: 'create_sheet', sheetId: 's-m101', number: 'M1.01', name: 'First floor HVAC' })
  return model
}

describe('document tab bar', () => {
  test('clicking a tab shows it, and closing it shows the one beside it', () => {
    const onActivate = jest.fn()
    const onClose = jest.fn()
    const tabs = [
      { item: { kind: 'sheet' as const, id: 's-m101' }, kindLabel: 'Sheet', label: 'M1.01', title: 'M1.01 First floor HVAC' },
      { item: { kind: 'view' as const, id: 'v-l1' }, kindLabel: 'View', label: 'Level 1', title: 'Level 1' },
    ]
    const { rerender } = render(<DocumentTabBar tabs={tabs} active={tabs[0]!.item} onActivate={onActivate} onClose={onClose} />)
    fireEvent.click(screen.getByRole('tab', { name: /Level 1/ }))
    expect(onActivate).toHaveBeenCalledWith(tabs[1]!.item)
    expect(screen.queryByRole('button', { name: 'Close 3D model' })).not.toBeInTheDocument()

    rerender(<DocumentTabBar tabs={[tabs[0]!]} active={tabs[0]!.item} onActivate={onActivate} onClose={onClose} />)
    expect(screen.queryByRole('button', { name: /Close/ })).not.toBeInTheDocument()

    rerender(<DocumentTabBar tabs={tabs} active={tabs[0]!.item} onActivate={onActivate} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close M1.01 First floor HVAC' }))
    expect(onClose).toHaveBeenCalledWith(tabs[0]!.item)
  })
})

describe('views and sheets browser', () => {
  test('a single click does not open, and a double-click opens a sheet or the 3D model', () => {
    const onOpen = jest.fn()
    render(
      <TooltipProvider>
        <ViewsSheetsPanel model={modelWithViewAndSheet()} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={onOpen} onRequest={jest.fn()} onRenameView={jest.fn(() => null)} />
      </TooltipProvider>,
    )

    const sheet = screen.getByTestId('sheet-row-M1.01')
    fireEvent.click(within(sheet).getByText('M1.01'))
    expect(onOpen).not.toHaveBeenCalled()
    expect(sheet).toHaveAttribute('data-picked', 'true')
    fireEvent.doubleClick(within(sheet).getByText('M1.01'))
    expect(onOpen).toHaveBeenCalledWith({ kind: 'sheet', id: 's-m101' })

    fireEvent.doubleClick(screen.getByTestId('open-row-plan'))
    expect(onOpen).toHaveBeenCalledWith({ kind: 'model', mode: 'plan' })
  })
})
