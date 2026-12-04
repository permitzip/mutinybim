import { fireEvent, render, screen } from '@testing-library/react'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { importReportSchema } from '../src/contracts/building-model/ifc-import/contract'
import { ImportReport } from '../src/editor/ifc-import/ProposeChangesDialog'

const summary = { source: { id: 'ifc-ver-1', label: 'Sample building', disciplines: [] }, converted: 1, stayLinked: 2, levelsAdded: [], classes: [], notes: [], summary: 'Converted one wall.' }
const rows = [
  { outcome: 'converted', sourceId: '000000000000000000001A', entity: 'IfcWall', name: 'West wall', elementId: 'imp.v1.000000000000000000001A', classLabel: 'Walls' },
  { outcome: 'linked', sourceId: '000000000000000000001B', entity: 'IfcBeam', name: 'Roof beam', reason: "its section isn't in the library" },
  { outcome: 'unreadable', sourceId: '000000000000000000001C', entity: 'IfcCurtainWall', name: null, reason: 'it has no shape of its own' },
] as const

it.each(['light', 'dark'] as const)('shows accessible, selectable outcomes under the %s theme', (colorScheme) => {
  render(<MutinyThemeProvider colorScheme={colorScheme}>
    <ImportReport report={importReportSchema.parse({ ...summary, objectEvidence: { rows, total: 3 } })} />
  </MutinyThemeProvider>)
  const open = screen.getByRole('button', { name: 'Inspect IFC objects' })
  expect(screen.queryByLabelText('Search by IFC GlobalId')).toBeNull()
  fireEvent.click(open)
  expect(open).toHaveAttribute('aria-expanded', 'true')
  expect(open.closest<HTMLElement>('[data-mutiny-root]')?.dataset.mutinyScheme).toBe(colorScheme)

  const converted = screen.getByRole('button', { name: `${rows[0].sourceId} Converted` })
  fireEvent.click(converted)
  expect(converted).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('Branch element ID')).toBeVisible()
  expect(screen.getByText(rows[0].elementId)).toBeVisible()
  expect(screen.getByText('Walls')).toBeVisible()

  fireEvent.change(screen.getByLabelText('Search by IFC GlobalId'), { target: { value: rows[1].sourceId } })
  expect(screen.queryByText('Branch element ID')).toBeNull()
  expect(converted).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: `${rows[1].sourceId} Still linked` }))
  expect(screen.getByText(rows[1].reason)).toBeVisible()
  expect(screen.queryByText('Branch element ID')).toBeNull()

  fireEvent.change(screen.getByLabelText('Search by IFC GlobalId'), { target: { value: rows[2].sourceId } })
  fireEvent.click(screen.getByRole('button', { name: `${rows[2].sourceId} Unreadable` }))
  expect(screen.getByText(rows[2].reason)).toBeVisible()
  expect(screen.queryByText('Branch element ID')).toBeNull()
  fireEvent.change(screen.getByLabelText('Search by IFC GlobalId'), { target: { value: '' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Outcome' }), { target: { value: 'linked' } })
  expect(screen.getAllByRole('button', { name: /Still linked|Converted|Unreadable/ })).toHaveLength(1)
})

it('pages the bounded receipt, respects case-sensitive GlobalIds, and tells the reader when search is incomplete', () => {
  const sample = Array.from({ length: 10 }, (_, i) => ({ ...rows[2], sourceId: `${rows[2].sourceId.slice(0, -1)}a${i}` }))
  render(<MutinyThemeProvider><ImportReport report={importReportSchema.parse({ ...summary, objectEvidence: { rows: sample, total: 30 } })} /></MutinyThemeProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Inspect IFC objects' }))
  expect(screen.getByText(/Showing 10 of 30 source objects/)).toBeVisible()
  expect(screen.getByText('Page 1 of 2')).toBeVisible()
  expect(screen.getAllByRole('button', { name: /Unreadable/ })).toHaveLength(8)
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getAllByRole('button', { name: /Unreadable/ })).toHaveLength(2)
  fireEvent.change(screen.getByLabelText('Search by IFC GlobalId'), { target: { value: sample[9]!.sourceId.toUpperCase() } })
  expect(screen.getByText('No objects in this report match your filters.')).toBeVisible()
})

it('keeps older completed reports readable without object details', () => {
  render(<ImportReport report={importReportSchema.parse(summary)} />)
  expect(screen.getByText(summary.summary)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Inspect IFC objects' })).toBeNull()
})
