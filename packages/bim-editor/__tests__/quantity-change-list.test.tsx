/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { QuantityDeltaList } from '../src/editor/change-orders/QuantityDeltaList'

it.each(['light', 'dark'] as const)('shows exact before/after evidence and selects only surviving contributors in %s', async (colorScheme) => {
  const onSelect = jest.fn(() => true)
  render(<MutinyThemeProvider colorScheme={colorScheme} data-testid="quantity-theme">
    <QuantityDeltaList state={{ status: 'ready', read: {
      changedIds: ['wall-1', 'door-1'], deltas: [], changedRecords: [], digest: 'unchanged',
      evidence: { from: 4, to: 7 },
      reviewDeltas: [{
        measure: 'qto.area_net', group: 'wall', delta: 2, unit: 'm2', label: '+2 m² of walls',
        contributors: [
          { elementId: 'wall-1', before: 12, after: 14, existsBefore: true, existsAfter: true, changedHostedIds: ['door-1'] },
          { elementId: 'wall-deleted', before: 0.1, after: 0, existsBefore: true, existsAfter: false, changedHostedIds: [] },
        ],
      }],
    } }} onRetry={jest.fn()} onSelect={onSelect} />
  </MutinyThemeProvider>)
  expect(screen.getByTestId('quantity-theme').getAttribute('data-mutiny-scheme')).toBe(colorScheme)
  expect(screen.getByText(/Model revision 4 → 7/)).toBeTruthy()
  fireEvent.click(screen.getByText('+2 m² of walls'))
  expect(await screen.findByText('12 → 14 m2')).toBeTruthy()
  expect(screen.getByText(/Changed hosted elements · door-1/)).toBeTruthy()
  expect(screen.getByText('Removed')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Select in current model' }))
  expect(onSelect).toHaveBeenCalledWith('wall-1')
})
