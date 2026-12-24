import '@testing-library/jest-dom'
import { Component, useEffect, type ComponentType, type ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast, Toaster } from 'sonner'
import { clientOnly } from '../src/client-only'
import { setReloadPageHandlerForTest } from '../src/editor/contributions/chunk-error'

class EditorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override render() { return this.state.failed ? 'Editor stopped' : this.props.children }
}

afterEach(() => {
  act(() => { toast.dismiss() })
  setReloadPageHandlerForTest(null)
  jest.restoreAllMocks()
})

it('keeps the editor mounted when a newly opened tool requests a missing deployment chunk', async () => {
  const reload = jest.fn()
  setReloadPageHandlerForTest(reload)
  const warning = jest.spyOn(toast, 'warning').mockReturnValue('warning')
  const Controls = clientOnly(async () => {
    throw new TypeError('Failed to fetch dynamically imported module: https://example.org/dist/chunks/OrientationControls-old.js')
  })
  const view = (open: boolean) => (
    <EditorBoundary>
      <input aria-label="Draft" />
      {open && <Controls />}
    </EditorBoundary>
  )
  const { rerender } = render(view(false))
  const draft = screen.getByRole('textbox')
  fireEvent.change(draft, { target: { value: 'Unsaved note' } })
  rerender(view(true))
  await waitFor(() => expect(warning).toHaveBeenCalledWith(
    expect.stringMatching(/load/i),
    expect.objectContaining({ description: expect.stringMatching(/saved.*reload/i), id: expect.any(String) }),
  ))
  expect(screen.getByRole('textbox')).toBe(draft)
  expect(draft).toHaveValue('Unsaved note')
  expect(reload).not.toHaveBeenCalled()
})

it('still loads tools and passes their props', async () => {
  const Tool = clientOnly(async () => ({ default: ({ label }: { label: string }) => <span>{label}</span> }))
  render(<Tool label="Home view" />)
  expect(await screen.findByText('Home view')).toBeVisible()
})

/** An editor with an unsaved note and on-demand panels beside it, as a host page mounts it. */
function openPanels(...panels: readonly ComponentType[]) {
  render(
    <EditorBoundary>
      <input aria-label="Draft" />
      {panels.map((Panel, i) => <Panel key={i} />)}
      <Toaster />
    </EditorBoundary>,
  )
  const draft = screen.getByRole('textbox')
  fireEvent.change(draft, { target: { value: 'Unsaved note' } })
  return {
    expectDraftKept() {
      expect(screen.getByRole('textbox')).toBe(draft)
      expect(draft).toHaveValue('Unsaved note')
    },
  }
}

describe('a panel whose code did not load for a passing reason', () => {
  beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => {}) })

  it('comes back after Retry, with the unsaved edit beside it untouched', async () => {
    const reload = jest.fn()
    setReloadPageHandlerForTest(reload)
    const load = jest.fn(async () => ({ default: () => <p>Panel ready</p> }))
    load.mockRejectedValueOnce(new Error('Network timeout'))
    const { expectDraftKept } = openPanels(clientOnly(load, { loading: () => <p>Loading panel</p> }))

    const retry = await screen.findByRole('button', { name: 'Retry' })
    expectDraftKept()
    // Nothing is fetched again until the person asks.
    expect(load).toHaveBeenCalledTimes(1)

    fireEvent.click(retry)
    expect(screen.getByText('Loading panel')).toBeVisible()
    expect(await screen.findByText('Panel ready')).toBeVisible()
    expect(load).toHaveBeenCalledTimes(2)
    expectDraftKept()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument())
    expect(reload).not.toHaveBeenCalled()
  })

  it('offers Retry again each time it fails, and never takes the editor down', async () => {
    const load = jest.fn(async (): Promise<ComponentType> => { throw new Error('Network timeout') })
    const { expectDraftKept } = openPanels(clientOnly(load))
    for (const attempts of [1, 2, 3]) {
      const retry = await screen.findByRole('button', { name: 'Retry' })
      expect(load).toHaveBeenCalledTimes(attempts)
      expect(screen.getByText(/saved.*reload/i)).toBeInTheDocument()
      expectDraftKept()
      fireEvent.click(retry)
      // The answered message closes, so the next one found is new.
      await waitFor(() => expect(retry).not.toBeInTheDocument())
    }
  })

  it('shares one Retry between the panels that failed and leaves the others alone', async () => {
    const failOnce = (label: string) => jest.fn(async () => ({ default: () => <p>{label}</p> })).mockRejectedValueOnce(new Error('Network timeout'))
    const rooms = failOnce('Rooms')
    const parts = failOnce('Parts')
    const mounted = jest.fn()
    const levels = jest.fn(async () => ({
      default: function Levels() {
        useEffect(mounted, [])
        return <p>Levels</p>
      },
    }))
    openPanels(clientOnly(rooms), clientOnly(parts), clientOnly(levels))
    expect(await screen.findByText('Levels')).toBeVisible()

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Rooms')).toBeVisible()
    expect(await screen.findByText('Parts')).toBeVisible()
    expect(rooms).toHaveBeenCalledTimes(2)
    expect(parts).toHaveBeenCalledTimes(2)
    expect(levels).toHaveBeenCalledTimes(1)
    expect(mounted).toHaveBeenCalledTimes(1)
  })

  it('never offers Retry for a chunk a deployment removed', async () => {
    const load = jest.fn(async (): Promise<ComponentType> => { throw new TypeError('Failed to fetch dynamically imported module: https://example.org/dist/chunks/Rooms-old.js') })
    const { expectDraftKept } = openPanels(clientOnly(load))
    expect(await screen.findByText('Some editor tools could not load')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
    expectDraftKept()
  })
})

it('leaves an error inside a loaded tool to the normal error boundary', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  const warning = jest.spyOn(toast, 'warning').mockReturnValue('warning')
  const Tool = clientOnly(async () => function Broken(): ReactNode { throw new Error('Invalid tool configuration') })
  render(<EditorBoundary><Tool /></EditorBoundary>)
  expect(await screen.findByText('Editor stopped')).toBeVisible()
  expect(warning).not.toHaveBeenCalled()
})
