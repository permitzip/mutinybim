/** @jest-environment jsdom */
import type { EditorChangeOrdersPort, EditorDataAnswer } from '@permitzip/bim-editor-host'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ChangeOrdersHubSection, type HubChangeOrderRow } from '../src/editor/hub/ChangeOrdersHubSection'
import { createLocalDataHost } from '../src/host/local-data'

/**
 * A change-order button that fails must say so. Hosts fail in two ways: no answer at all (the port
 * rejects) and a refusal (`ok: false` with the reason). Neither may look like success.
 */

const OFFLINE = /Couldn't reach the app to (open|update) the change order\. Check your connection and try again\./
const REFUSAL = 'This change order is already answered.'

const offline = () => Promise.reject(new TypeError('Failed to fetch'))
const refused = async (): Promise<EditorDataAnswer> => ({
  ok: false,
  status: 409,
  json: async () => ({ error: REFUSAL }),
  text: async () => JSON.stringify({ error: REFUSAL }),
})

const row = (id: string, status: string): HubChangeOrderRow => ({ id, title: `Order ${id}`, status, statusWords: status, targetWords: 'Bulletin 1' })

function localPort(overrides: Partial<EditorChangeOrdersPort> = {}): EditorChangeOrdersPort {
  const port = createLocalDataHost(undefined, undefined, { showcaseSeed: true }).changeOrders
  if (!port) throw new Error('The local host has change orders')
  return { ...port, ...overrides }
}

function renderHub(port: EditorChangeOrdersPort | undefined, orders: readonly HubChangeOrderRow[] = [row('a', 'sent'), row('b', 'sent')]) {
  const onOrdersChanged = jest.fn()
  render(<ChangeOrdersHubSection projectId="demo" model={null} port={port} orders={orders} onOrdersChanged={onOrdersChanged} onShowInModel={() => {}} onFocusRecord={() => {}} />)
  return onOrdersChanged
}

const click = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}
const note = () => screen.getByPlaceholderText<HTMLInputElement>(/Optional review note/)

async function fillNewOrder() {
  await click(/New PCO \/ ASR/)
  fireEvent.change(screen.getByPlaceholderText(/^Title/), { target: { value: 'PCO-002 Reroute' } })
  fireEvent.change(screen.getByPlaceholderText(/Describe technical scope change/), { target: { value: 'Two more fittings' } })
}

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('Project Hub change orders say when an action fails', () => {
  it.each([
    ['offline', offline, OFFLINE],
    ['refused', refused, REFUSAL],
  ])('keeps what was typed and shows why when opening one is %s', async (_how, open, words) => {
    const onOrdersChanged = renderHub(localPort({ open }))
    await fillNewOrder()
    await click('Create Construction PCO Draft')

    expect(screen.getByRole('alert').textContent).toMatch(words)
    expect(screen.getByPlaceholderText<HTMLInputElement>(/^Title/).value).toBe('PCO-002 Reroute')
    expect(screen.getByPlaceholderText<HTMLTextAreaElement>(/Describe technical scope change/).value).toBe('Two more fittings')
    expect(onOrdersChanged).not.toHaveBeenCalled()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create Construction PCO Draft' }).disabled).toBe(false)
  })

  it.each(['Approve & Execute CO', 'Mark No Cost', 'Refuse'].flatMap((button) => [
    [button, 'offline', offline, OFFLINE] as const,
    [button, 'refused', refused, REFUSAL] as const,
  ]))('%s keeps the note and shows why when it is %s', async (button, _how, setStatus, words) => {
    const onOrdersChanged = renderHub(localPort({ setStatus }))
    fireEvent.change(note(), { target: { value: 'Within budget' } })
    await click(button)

    expect(screen.getByRole('alert').textContent).toMatch(words)
    expect(note().value).toBe('Within budget')
    expect(onOrdersChanged).not.toHaveBeenCalled()
  })

  it('does not show one record’s failure beside another, and clears it when a retry works', async () => {
    let fail = true
    const port = localPort({ setStatus: () => (fail ? offline() : Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'a', status: 'accepted' }), text: async () => '' })) })
    const onOrdersChanged = renderHub(port)
    await click('Refuse')
    expect(screen.getByRole('alert')).toBeTruthy()

    await click(/Order b/)
    expect(screen.queryByRole('alert')).toBeNull()

    await click(/Order a/)
    expect(screen.getByRole('alert')).toBeTruthy()
    fail = false
    await click('Refuse')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(onOrdersChanged).toHaveBeenCalledTimes(1)
  })

  it('says change orders are unavailable instead of ignoring Create when the host has none', async () => {
    renderHub(undefined, [])
    await fillNewOrder()
    await click('Create Construction PCO Draft')
    expect(screen.getByRole('alert').textContent).toMatch(/^Change orders: not available here/)
  })

  it('opens one, closes the form and shows no error when the host accepts it', async () => {
    const onOrdersChanged = renderHub(localPort())
    await fillNewOrder()
    await click('Create Construction PCO Draft')
    expect(screen.queryByTestId('co-inline-composer')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(onOrdersChanged).toHaveBeenCalledTimes(1)
  })
})
