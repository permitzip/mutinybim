/** @jest-environment jsdom */
// SPDX-License-Identifier: Apache-2.0
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { commit, threeOffices } from '../../bim-kernel/__tests__/q7-fixtures'
import { LinkedEstimateProvider } from '../src/editor/cost/LinkedEstimate'
import { ConstructionCost } from '../src/editor/cost/ConstructionCost'
import { PriceWith } from '../src/editor/schedules/PriceWith'
import { ModelStore } from '../src/editor/model-store'

type Request = Parameters<NonNullable<EditorDataHost['privateEstimate']>['read']>[0]
const answer = (data: unknown, status = 200) => ({ status, json: async () => data })
const mockRead = jest.fn<Promise<ReturnType<typeof answer>>, [Request]>()
const mockPort = { read: mockRead }
const mockCompany = {
  list: jest.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ companies: [], books: [], canWrite: false }) })),
  read: jest.fn(),
}
jest.mock('@permitzip/bim-editor/host', () => ({ HostLink: 'a', useEditorHost: () => ({ data: { privateEstimate: mockPort, costSource: mockCompany } }) }))

function sample(minor: number) {
  return {
    name: 'Wall estimate', currency: 'USD', effectiveDate: '2026-01-01',
    rates: [{
      typeId: 't-1hr', measure: 'qto.length', per: 'ft', unitRate: { minor, currency: 'USD' },
      breakdown: {
        material: { minor: minor - 100, currency: 'USD' },
        labor: { hoursPerUnit: 0.1, ratePerHour: { minor: 1000, currency: 'USD' } },
      },
      provenance: { ownedBy: { party: 'local' }, source: 'private-source', date: '2026-01-01' },
    }],
  }
}
const button = () => screen.getByRole('button', { name: /Construction cost/ })
const refresh = () => act(async () => { fireEvent.focus(window) })

beforeEach(() => {
  mockRead.mockReset()
  mockCompany.read.mockReset()
  jest.useFakeTimers()
})
afterEach(() => { jest.useRealTimers() })

it('uses one private read for the live ribbon and 5D without any company books', async () => {
  const store = new ModelStore()
  const staged = commit(threeOffices(), { type: 'add_construction_stage', stageId: 'stage', name: 'Fit out' })
  const model = commit(staged, { type: 'set_construction_stage', stageId: 'stage', elementIds: ['W-11'] })
  store.publish(model, null)
  const pending = Promise.withResolvers<ReturnType<typeof answer>>()
  mockRead.mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(answer({ revision: 'two', book: sample(400) }))
    .mockResolvedValueOnce(answer({}, 403))
  const view = (m: typeof model, branch: string | null = 'copy') => (
    <LinkedEstimateProvider store={store} scope="sample" branch={branch} opening={false}>
      <ConstructionCost projectId="test" store={store} room={null} />
      <PriceWith projectId="test" model={m} />
    </LinkedEstimateProvider>
  )
  const ui = render(view(model))
  await act(async () => {})
  expect(screen.queryByTestId('price-with-empty')).toBeNull()
  await act(async () => { pending.resolve(answer({ revision: 'one', book: sample(300) })) })
  expect(button()).toHaveTextContent('$225')
  expect(screen.getByTestId('price-with-total')).toHaveTextContent('$225.00')
  expect(screen.getByTestId('price-with-breakdown-summary')).toHaveTextContent('$150.00')
  expect(screen.getByTestId('price-with-breakdown-summary')).toHaveTextContent('$75.00')
  expect(screen.getByTestId('price-with-breakdown-summary')).toHaveTextContent('7.5 hrs')
  expect(screen.getByTestId('price-with-table')).toHaveTextContent('Fit out')
  expect(screen.getByTestId('price-with-table')).not.toHaveTextContent('private-source')
  expect(mockRead).toHaveBeenCalledTimes(1)
  expect(mockRead.mock.calls[0]?.[0].branch).toBe('copy')
  await refresh()
  expect(button()).toHaveTextContent('$300')
  expect(screen.getByTestId('price-with-total')).toHaveTextContent('$300.00')
  const edited = commit(model, { type: 'delete_elements', ids: ['W-11'], policy: 'disconnect' })
  act(() => store.publish(edited, ['W-11']))
  ui.rerender(view(edited))
  expect(button()).toHaveTextContent('$240')
  expect(screen.getByTestId('price-with-total')).toHaveTextContent('$240.00')
  expect(screen.getByTestId('price-with-breakdown-summary')).toHaveTextContent('6 hrs')
  expect(mockRead).toHaveBeenCalledTimes(2)
  await refresh()
  expect(screen.queryByTestId('price-with-table')).toBeNull()
  expect(screen.queryByText(/Wall estimate/)).toBeNull()
  expect(mockCompany.read).not.toHaveBeenCalled()
})

it.each(['pending', 'ready'])('can leave and reselect a private book with the company list %s, then hides it on account change', async (company) => {
  if (company === 'pending') mockCompany.list.mockReturnValueOnce(new Promise(() => {}))
  HTMLElement.prototype.scrollIntoView ??= () => undefined
  HTMLElement.prototype.hasPointerCapture ??= () => false
  mockRead.mockResolvedValueOnce(answer({ revision: 'one', book: sample(300) }))
    .mockReturnValueOnce(new Promise(() => {}))
  const store = new ModelStore()
  const model = threeOffices()
  store.publish(model, null)
  const view = (scope: string) => (
    <LinkedEstimateProvider store={store} scope={scope} branch="copy" opening={false}>
      <PriceWith projectId="test" model={model} />
    </LinkedEstimateProvider>
  )
  const ui = render(view('first'))
  const pick = async (name: string) => {
    fireEvent.keyDown(await screen.findByTestId('price-with-select'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name }))
  }
  await pick('Not priced (quantities only)')
  expect(screen.queryByTestId('price-with-table')).toBeNull()
  await pick('Private · Wall estimate')
  expect(screen.getByTestId('price-with-total')).toHaveTextContent('$225.00')
  expect(mockRead).toHaveBeenCalledTimes(1)
  await act(async () => { ui.rerender(view('second')) })
  expect(screen.getByText('Loading estimate…')).toHaveAttribute('role', 'status')
  expect(screen.queryByTestId('price-with-table')).toBeNull()
  expect(screen.queryByText(/Wall estimate/)).toBeNull()
  expect(mockRead).toHaveBeenCalledTimes(2)
})

const companyAnswer = (data: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) })

function companyBook(id: string) {
  return {
    id, name: 'Company rates', basis: 'estimate', currency: 'USD', effectiveDate: '2026-12-01', notes: null,
    owner: { organizationId: 'org', name: 'Test Co' }, mine: true, sharedOnProjects: [], updatedAt: '2026-12-01T00:00:00Z',
  }
}

function pricingView() {
  HTMLElement.prototype.scrollIntoView ??= () => undefined
  HTMLElement.prototype.hasPointerCapture ??= () => false
  const store = new ModelStore()
  const model = threeOffices()
  store.publish(model, null)
  return (scope: string) => (
    <LinkedEstimateProvider store={store} scope={scope} branch="copy" opening={false}>
      <PriceWith projectId="test" model={model} />
    </LinkedEstimateProvider>
  )
}

it.each(['__linked__', '__not_priced__', 'book:company'])('keeps company book %s distinct from the private and quantities choices', async (id) => {
  const book = companyBook(id)
  mockCompany.list.mockResolvedValueOnce(companyAnswer({ companies: [], books: [book], canWrite: false }))
  const retry = id === 'book:company'
  if (retry) mockCompany.read.mockRejectedValueOnce(new Error('Retry this company'))
  mockCompany.read.mockResolvedValueOnce(companyAnswer({ book, rates: [], readerCompany: book.owner }))
  mockRead.mockResolvedValueOnce(answer({ revision: 'one', book: sample(300) }))
  const view = pricingView()
  const ui = render(view('sample'))
  expect(await screen.findByTestId('price-with-total')).toHaveTextContent('$225.00')
  fireEvent.keyDown(screen.getByTestId('price-with-select'), { key: 'ArrowDown' })
  const errors = retry ? jest.spyOn(console, 'error').mockImplementation(() => {}) : null
  try {
    fireEvent.click(await screen.findByRole('option', { name: 'Company rates (your company)' }))
    if (retry) {
      expect(await screen.findByText('Retry this company')).toBeVisible()
      expect(errors).toHaveBeenCalledWith('[PriceWith] loading the price book failed', expect.any(Error))
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    }
  } finally {
    errors?.mockRestore()
  }
  expect(await screen.findByTestId('price-with-pin-baseline')).toBeVisible()
  expect(screen.queryByText(/Private linked estimate/)).toBeNull()
  expect(mockCompany.read).toHaveBeenCalledTimes(retry ? 2 : 1)
  expect(mockCompany.read).toHaveBeenCalledWith({ id, projectId: 'test' })
  if (retry) expect(mockCompany.read).toHaveBeenNthCalledWith(2, { id, projectId: 'test' })

  // A second account has no rights to this book. Do not price its quantities with the first account's rates.
  mockRead.mockResolvedValueOnce(answer({}, 403))
  await act(async () => { ui.rerender(view('other-account')) })
  expect(screen.queryByTestId('price-with-table')).toBeNull()
  expect(document.body.textContent).not.toContain('Company rates')
  expect(screen.getByRole('alert')).toHaveTextContent('Linked estimate unavailable')
})

it('allows private pricing after a list failure and discards a late company read when accounts change', async () => {
  const book = companyBook('company')
  const pending = Promise.withResolvers<ReturnType<typeof companyAnswer>>()
  mockCompany.list.mockRejectedValueOnce(new Error('Company list unavailable'))
    .mockResolvedValueOnce(companyAnswer({ companies: [], books: [book], canWrite: false }))
  mockCompany.read.mockReturnValueOnce(pending.promise)
  mockRead.mockResolvedValueOnce(answer({ revision: 'one', book: sample(300) })).mockResolvedValueOnce(answer({}, 403))
  const view = pricingView()
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
  const ui = render(view('first'))
  const pick = async (name: string) => {
    fireEvent.keyDown(screen.getByTestId('price-with-select'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name }))
  }
  try {
    expect(await screen.findByTestId('price-with-total')).toHaveTextContent('$225.00')
    expect(screen.getByText(/Company list unavailable/)).toBeVisible()
    expect(errors).toHaveBeenCalledWith('[PriceWith] loading price books failed', expect.any(Error))
  } finally {
    errors.mockRestore()
  }
  await pick('Not priced (quantities only)')
  expect(screen.queryByTestId('price-with-table')).toBeNull()
  await pick('Private · Wall estimate')
  expect(screen.getByTestId('price-with-total')).toHaveTextContent('$225.00')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })) })
  await pick('Company rates (your company)')
  expect(mockCompany.read).toHaveBeenCalledWith({ id: book.id, projectId: 'test' })
  await act(async () => { ui.rerender(view('second')) })
  await act(async () => { pending.resolve(companyAnswer({ book, rates: [], readerCompany: book.owner })) })
  expect(screen.queryByTestId('price-with-pin-baseline')).toBeNull()
  expect(screen.queryByTestId('price-with-table')).toBeNull()
  expect(document.body.textContent).not.toContain('Company rates')
  expect(screen.getByRole('alert')).toHaveTextContent('Linked estimate unavailable')
  expect(mockRead).toHaveBeenCalledTimes(2)
})

it('hides even the private name until a schedule shows the current model snapshot', async () => {
  const store = new ModelStore()
  const model = threeOffices()
  store.publish(model, null)
  mockRead.mockResolvedValueOnce(answer({ revision: 'one', book: sample(300) }))
  const view = (shown: typeof model) => (
    <LinkedEstimateProvider store={store} scope="sample" branch="copy" opening={false}>
      <PriceWith projectId="test" model={shown} />
    </LinkedEstimateProvider>
  )
  const ui = render(view(model))
  expect(await screen.findByTestId('price-with-total')).toHaveTextContent('$225.00')
  ui.rerender(view(threeOffices()))
  expect(screen.getByText('Loading estimate…')).toHaveAttribute('role', 'status')
  expect(screen.queryByTestId('price-with-select')).toBeNull()
  expect(screen.queryByTestId('price-with-table')).toBeNull()
  expect(document.body.textContent).not.toContain('Wall estimate')
  ui.rerender(view(model))
  expect(screen.getByTestId('price-with-total')).toHaveTextContent('$225.00')
  expect(mockRead).toHaveBeenCalledTimes(1)
})
