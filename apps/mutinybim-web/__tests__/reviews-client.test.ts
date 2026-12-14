import { createElement } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { historyRouter } from '@permitzip/bim-editor/host/local'
import { Reviews } from '../client/Reviews'

const main = '/m/sample'
const review = { title: 'Lobby lighting', firm: 'Example Studio', summary: 'Verify <strong>clearance</strong> at the desk.', revision: 8 }
const originalFetch = globalThis.fetch
function reviews() {
  return createElement(Reviews, { router: historyRouter, modelId: 'sample', modelName: 'Community Hall', userId: 'reader', onOpen: () => {} })
}
function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Reviews' }))
}
function reply(rows: unknown[], status = 200) {
  return { ok: status === 200, status, json: async () => ({ reviews: rows }) } as Response
}

afterEach(() => {
  globalThis.fetch = originalFetch
  historyRouter.replace('/')
})

test('only the open dialog reads reviews, scoped to the person and current copy, and a denied refresh clears them', async () => {
  historyRouter.replace(main + '?branch=option-2')
  const request = jest.fn().mockResolvedValueOnce(reply([review])).mockResolvedValueOnce(reply([review], 404))
  globalThis.fetch = request
  render(reviews())
  expect(request).not.toHaveBeenCalled()
  open()
  expect(await screen.findByText(review.summary)).toBeVisible()
  expect(screen.getByText('Revision 8')).toBeVisible()
  expect(screen.getByText(review.firm)).toBeVisible()
  expect(request).toHaveBeenCalledWith('/api/hosted/models/sample/reviews?branch=option-2', expect.objectContaining({
    credentials: 'same-origin', cache: 'no-store', headers: expect.objectContaining({ 'X-Review-User': 'reader' }),
  }))
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(screen.queryByText(review.title)).toBeNull()
  expect(await screen.findByRole('alert')).toHaveTextContent('Check your access')
  expect(request).toHaveBeenCalledTimes(2)
})

test('switching copies aborts the prior read and a late reply cannot appear on Main', async () => {
  historyRouter.replace(main + '?branch=west')
  let finish!: (response: Response) => void
  const request = jest.fn().mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve })).mockResolvedValueOnce(reply([]))
  globalThis.fetch = request
  render(reviews())
  open()
  act(() => historyRouter.replace(main + '?view=plan'))
  expect(request.mock.calls[0][1].signal.aborted).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  open()
  expect(await screen.findByText('No reviews have been shared here.')).toBeVisible()
  expect(request.mock.calls[1][0]).toBe('/api/hosted/models/sample/reviews')
  await act(async () => { finish(reply([review])) })
  expect(screen.queryByText(review.title)).toBeNull()
})

test('a malformed copy, ambiguous copy or different model never silently reads Main', () => {
  const request = jest.fn()
  globalThis.fetch = request
  historyRouter.replace(main + '?branch=west%2Feast')
  render(reviews())
  for (const target of [main + '?branch=', main + '?branch=west&branch=east', '/m/other']) {
    expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull()
    act(() => historyRouter.replace(target))
  }
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull()
  expect(request).not.toHaveBeenCalled()
})

test('malformed rows and raw identifiers are never displayed', async () => {
  historyRouter.replace(main)
  const id = '12345678-1234-1234-1234-123456789012'
  globalThis.fetch = jest.fn().mockResolvedValue(reply([review, { ...review, firm: id }]))
  render(reviews())
  open()
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded')
  expect(screen.queryByText(id)).toBeNull()
  expect(screen.queryByText(review.title)).toBeNull()
})

test('leaving the page discards displayed reviews before a restored page can be reused', async () => {
  historyRouter.replace(main)
  globalThis.fetch = jest.fn().mockResolvedValueOnce(reply([review])).mockResolvedValueOnce(reply([], 401))
  render(reviews())
  open()
  expect(await screen.findByText(review.title)).toBeVisible()
  fireEvent(window, new Event('pagehide'))
  expect(screen.queryByRole('dialog')).toBeNull()
  open()
  expect(await screen.findByRole('alert')).toHaveTextContent('Sign in again')
  expect(screen.queryByText(review.title)).toBeNull()
})
