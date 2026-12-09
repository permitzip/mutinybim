/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { asElementId, asRevision, DEFAULT_SETTINGS, type DeterminationElement, type DocumentEvidenceAnchor } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { ProvenanceStorybook } from '../src/editor/checklist/ProvenanceStorybook'

const pdf: DocumentEvidenceAnchor = { assetRef: 'synthetic-plan.pdf', digest: `sha256:${'a'.repeat(64)}`, reading: 'direct', locator: { kind: 'pdf_page', page: 2 } }
const cell: DocumentEvidenceAnchor = { assetRef: 'synthetic-book', digest: `sha256:${'b'.repeat(64)}`, reading: 'direct', locator: { kind: 'worksheet_cells', sheet: 'Clearances', range: 'B2' } }
function specimen(key: string, value: number, inputs: DeterminationElement['determination']['inputs'], status: string): DeterminationElement {
  return { id: asElementId(key), kind: 'determination', authoredRev: {}, version: 1, determination: {
    subject: { kind: 'model' }, key: 'demo.clearance', title: key, value, unit: 'mm', inputs, reasoning: 'Synthetic evidence',
    decidedBy: 'Synthetic reviewer', status, confidence: 'medium',
  } }
}

it.each(['light', 'dark'] as const)('shows exact competing sources and separates the unchecked OCR draft in %s', (scheme) => {
  const decided = specimen('Decided clearance', 950, [{ key: 'drawing', value: 950, unit: 'mm', evidence: pdf }, { key: 'schedule', value: 900, unit: 'mm', evidence: cell }], 'recorded')
  const draft = specimen('OCR draft', 905, [{ key: 'scan', value: 905, unit: 'mm', evidence: { ...pdf, reading: 'ocr_pending' } }], 'draft')
  render(<MutinyThemeProvider colorScheme={scheme}><ProvenanceStorybook model={{ modelId: 'evidence', revision: asRevision(2), elements: { [decided.id]: decided, [draft.id]: draft }, connections: [], settings: DEFAULT_SETTINGS }} /></MutinyThemeProvider>)
  expect(screen.getByTestId('provenance-storybook').closest<HTMLElement>('[data-mutiny-root]')?.dataset.mutinyScheme).toBe(scheme)
  const item = within(screen.getByTestId('storybook-entry-Decided clearance'))
  expect(item.getByText('drawing · 950 mm')).toBeVisible()
  expect(item.getByText('schedule · 900 mm')).toBeVisible()
  expect(item.getByText('synthetic-plan.pdf · Page 2')).toBeVisible()
  expect(item.getByText('synthetic-book · Clearances!B2')).toBeVisible()
  expect(item.getByText(cell.digest)).toBeVisible()
  fireEvent.click(screen.getByTestId('storybook-filter-pending-evidence'))
  expect(screen.queryByTestId('storybook-entry-Decided clearance')).toBeNull()
  expect(screen.getByTestId('storybook-status-OCR draft')).toHaveTextContent('Draft')
  expect(screen.getByText('scan · 905 mm')).toBeVisible()
})
