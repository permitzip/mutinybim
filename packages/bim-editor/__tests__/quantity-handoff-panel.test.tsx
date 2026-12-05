/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MutinyThemeProvider, useMutinyPortalContainer } from '@permitzip/bim-ui'
import { DEFAULT_SETTINGS, asRevision } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { PortalContainerProvider } from '../src/ui/overlay-boundary'
import { QuantityHandoffButton } from '../src/editor/schedules/QuantityHandoff'

const host = createLocalEditorHost({ authorityUrl: 'ws://localhost:3095/sync' })

function Subject() {
  const container = useMutinyPortalContainer()
  return <PortalContainerProvider container={container}><EditorHostProvider host={host}>
    <QuantityHandoffButton projectId="demo" model={{ modelId: 'demo', revision: asRevision(8), elements: {}, connections: [], settings: DEFAULT_SETTINGS }}
      submit={jest.fn()} editBlocked={null} />
  </EditorHostProvider></PortalContainerProvider>
}

it.each(['light', 'dark'] as const)('preflights declared scope and reports an unavailable PDF source in %s', async (colorScheme) => {
  render(<MutinyThemeProvider colorScheme={colorScheme} data-testid="handoff-theme"><Subject /></MutinyThemeProvider>)
  expect(screen.getByTestId('handoff-theme').getAttribute('data-mutiny-scheme')).toBe(colorScheme)
  fireEvent.click(screen.getByRole('button', { name: 'Quantity handoff' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Download quantity snapshot (JSON)' })).toBeTruthy())
  expect(screen.getByText(/No scope declared/)).toBeTruthy()
  fireEvent.change(screen.getByRole('textbox', { name: 'Expected quantity' }), { target: { value: 'Perimeter insulation' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add scope item' }))
  expect(screen.getByText('Perimeter insulation')).toBeTruthy()
  expect(screen.getByText('uncovered')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'PDF measurements' }))
  expect(screen.getByText(/No PDF underlays/)).toBeTruthy()
})
