import { fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { matchesGuide } from '../src/editor/proposals/review-guide-context'
import { ReviewGuideTab, type ReviewGuide } from '../src/editor/proposals/ReviewGuide'

const guide: ReviewGuide = {
  id: 'review', modelId: 'model', branchId: 'east', revision: 7, userId: 'reviewer',
  name: 'Site', base: 'Previous', proposed: 'Current', badge: 'Scope', summaryLabel: 'View scope', summary: () => null,
  stops: [{ name: 'Entry', title: 'Ramp', description: 'New landing', consequence: 'More room to turn',
    question: 'Check the grade', drawings: [{ name: 'Site plan', alt: 'Entry', image: '', paper: { x: 100, y: 100 } }] }],
}
const current = { modelId: 'model~east', revision: 7 }

test('a guide requires the matching live person, copy and revision', () => {
  const match = (user: string | undefined, copy: string | null, snapshot: typeof current | null, live = true) =>
    matchesGuide(guide, user, copy, snapshot, live)
  expect(match('reviewer', 'east', current)).toBe(true)
  expect(match('reviewer', 'east', current, false)).toBe(false)
  expect(match(undefined, 'east', current)).toBe(false)
  expect(match('other', 'east', current)).toBe(false)
  expect(match('reviewer', null, current)).toBe(false)
  expect(match('reviewer', 'east', null)).toBe(false)
  expect(match('reviewer', 'east', { ...current, revision: 8 })).toBe(false)
  for (const modelId of ['model', 'other~east', 'model~west']) {
    expect(match('reviewer', 'east', { ...current, modelId })).toBe(false)
  }
})

test('Main and branch guides do not substitute for each other or an empty review', () => {
  const main = { ...guide, branchId: null }
  expect(matchesGuide(main, 'reviewer', null, { ...current, modelId: 'model' }, true)).toBe(true)
  expect(matchesGuide(main, 'reviewer', null, current, true)).toBe(false)
  expect(matchesGuide({ ...guide, stops: [] }, 'reviewer', 'east', current, true)).toBe(false)
  expect(matchesGuide({ ...guide, stops: [{ ...guide.stops[0]!, drawings: [] }] }, 'reviewer', 'east', current, true)).toBe(false)
})

test('the guide summary can open a specific drawing and resumes at the selected change', () => {
  HTMLElement.prototype.scrollTo ??= jest.fn()
  HTMLElement.prototype.scrollIntoView ??= jest.fn()
  const entry = guide.stops[0]!
  const drawing = (name: string) => ({
    ...entry.drawings[0]!, name, alt: name, image: name + '.svg', target: { kind: 'sheet' as const, id: name },
  })
  const review: ReviewGuide = {
    ...guide,
    stops: [{ ...entry, drawings: [drawing('A-100')] },
      { ...entry, name: 'Landing', drawings: [drawing('A-101'), drawing('A-301'), drawing('A-501')] }],
    summary: (goTo, active) => createElement('div', null,
      createElement('p', null, 'Selected: ' + active),
      createElement('button', { onClick: () => goTo(1, 1) }, 'See section'),
      createElement('button', { onClick: () => goTo(1) }, 'See plan'),
      createElement('button', { onClick: () => goTo(1, 5) }, 'Past last drawing')),
  }
  const onLocate = jest.fn()
  render(createElement(ReviewGuideTab, { guide: review, initiallyOpen: true, onLocate }))
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  click('Scope')
  expect(screen.getByText('Selected: 0')).toBeTruthy()
  click('See section')
  expect(screen.getByRole('img').getAttribute('alt')).toBe('A-301')
  click('Scope')
  expect(screen.getByText('Selected: 1')).toBeTruthy()
  // A user can scroll the strip away, then reopen the same drawing.
  const section = screen.getByRole('button', { name: 'A-301' })
  section.scrollIntoView = jest.fn()
  click('See section')
  expect(section.scrollIntoView).toHaveBeenCalled()
  click('Scope')
  click('See plan')
  expect(screen.getByRole('img').getAttribute('alt')).toBe('A-101')
  click('Scope')
  click('Past last drawing')
  expect(screen.getByRole('button', { name: 'A-501' }).getAttribute('aria-pressed')).toBe('true')
  click('Scope')
  click('See section')
  click('Open in model')
  expect(onLocate).toHaveBeenCalledWith({ kind: 'sheet', id: 'A-301' })
})

test('a long set opens one sheet at a time and only offers live model targets', () => {
  HTMLElement.prototype.scrollTo ??= jest.fn()
  HTMLElement.prototype.scrollIntoView ??= jest.fn()
  const entry = guide.stops[0]!
  const drawings = Array.from({ length: 43 }, (_, i) => {
    const name = 'Sheet ' + (i + 1)
    return { ...entry.drawings[0]!, name, alt: name, image: name + '.svg', target: { kind: 'sheet' as const, id: name } }
  })
  const onLocate = jest.fn()
  render(createElement(ReviewGuideTab, {
    guide: { ...guide, stops: [{ ...entry, drawings }] }, initiallyOpen: true, onLocate,
    canLocate: target => target.id !== 'Sheet 43',
  }))
  const picker = screen.getByRole('combobox', { name: 'Drawing' })
  const button = (name: string) => screen.getByRole('button', { name })
  fireEvent.change(picker, { target: { value: '1' } })
  fireEvent.click(button('Previous drawing'))
  expect(document.activeElement).toBe(picker)
  fireEvent.change(picker, { target: { value: '41' } })
  button('Next drawing').focus()
  fireEvent.click(button('Next drawing'))
  expect(document.activeElement).toBe(picker)
  expect(screen.getByRole('img').getAttribute('alt')).toBe('Sheet 43')
  expect(screen.queryByRole('button', { name: 'Open in model' })).toBeNull()
  expect(button('Next drawing').hasAttribute('disabled')).toBe(true)
  fireEvent.click(button('Previous drawing'))
  expect(screen.getByRole('img').getAttribute('alt')).toBe('Sheet 42')
  fireEvent.click(button('Close review'))
  const reopen = button('Site · Scope')
  expect(document.activeElement).toBe(reopen)
  fireEvent.click(reopen)
  fireEvent.click(button('Open in model'))
  expect(onLocate).toHaveBeenCalledWith({ kind: 'sheet', id: 'Sheet 42' })
})
