import { fireEvent, render, screen } from '@testing-library/react'
import { walkKeySource } from '@permitzip/bim-viewer-3d/walk-keys'
import type { WalkDriving } from '@permitzip/bim-viewer-3d'
import { TouchWalkKeys } from '../src/editor/walk/TouchWalkKeys'

const crane: WalkDriving = { partId: 'crane-id', name: 'Crane', travels: false, controls: [{ name: 'Hook', keys: ['R', 'F'] }, { name: 'Slew', keys: ['T', 'G'] }], stopped: null }
const truck: WalkDriving = { ...crane, partId: 'truck', name: 'Forklift', travels: true, controls: [{ name: 'Forks', keys: ['R', 'F'] }] }
const names = (id: string) => Array.from(screen.getByTestId(id).querySelectorAll('button'), (b) => b.getAttribute('aria-label'))

test('uses actual control pairs, and only shows steering on a mobile machine', () => {
  const { rerender } = render(<TouchWalkKeys light={false} />)
  expect(names('walk-touch-keys')).toEqual(['Use', 'Forward', 'Jump', 'Left', 'Back', 'Right', 'View', 'Inside'])
  expect(screen.queryByTestId('walk-touch-drive')).toBeNull()
  const foot = screen.getByTestId('walk-touch-keys')
  // `WalkShell` gives them a place under the panels, so they never lie over the meeting.
  expect(foot).toHaveClass('grid-cols-5', 'gap-1.5', 'pointer-events-auto')
  expect(foot.className).not.toMatch(/\b(absolute|fixed)\b/)
  rerender(<TouchWalkKeys light={true} />)
  expect(screen.getByRole('button', { name: 'Light' })).toHaveClass('col-start-4', 'row-start-2')
  rerender(<TouchWalkKeys light={true} driving={crane} />)
  expect(screen.getByTestId('walk-touch-keys')).toHaveClass('grid-cols-3')
  expect(screen.getByRole('button', { name: 'Light' })).toHaveClass('col-start-1', 'row-start-3')
  expect(names('walk-touch-keys')).toEqual(['Get off', 'View', 'Inside', 'Light'])
  expect(screen.getByRole('button', { name: 'Hook increase (R)' })).toHaveClass('border-(--mutiny-control-border)', 'size-11')
  expect(screen.getByTestId('walk-touch-drive')).toHaveClass('bg-(--mutiny-panel)/90', 'text-(--mutiny-text)')
  expect(names('walk-touch-drive')).toEqual(['Hook decrease (F)', 'Hook increase (R)', 'Slew decrease (G)', 'Slew increase (T)'])
  rerender(<TouchWalkKeys light={false} driving={{ ...truck, stopped: 'Stopped at a wall' }} />)
  expect(names('walk-touch-keys')).toEqual(['Get off', 'Forward', 'Brake', 'Left', 'Back', 'Right', 'View', 'Inside'])
  expect(screen.getByRole('status')).toHaveTextContent('Stopped at a wall')
  rerender(<TouchWalkKeys light={false} />)
  expect(screen.queryByTestId('walk-touch-drive')).toBeNull()
})

test('held controls release on pointer endings, blur, machine switch and unmount, exactly once', () => {
  const { rerender, unmount } = render(<TouchWalkKeys light={false} driving={crane} />)
  const keys: string[] = []
  const capture = (e: KeyboardEvent) => keys.push(`${e.type} ${e.code}`)
  window.addEventListener('keydown', capture)
  window.addEventListener('keyup', capture)
  try {
    const hook = screen.getByRole('button', { name: 'Hook increase (R)' })
    fireEvent.pointerDown(hook)
    fireEvent.pointerUp(hook)
    fireEvent.lostPointerCapture(hook)
    fireEvent.pointerDown(hook)
    fireEvent.pointerCancel(hook)
    fireEvent.pointerDown(hook)
    fireEvent(window, new Event('blur'))
    fireEvent.pointerDown(hook)
    // A status-only update must not release a working control.
    rerender(<TouchWalkKeys light={false} driving={{ ...crane, stopped: 'Limit' }} />)
    expect(keys.at(-1)).toBe('keydown KeyR')
    rerender(<TouchWalkKeys light={false} driving={{ ...crane, partId: 'another-crane' }} />)
    expect(keys.at(-1)).toBe('keyup KeyR')
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Slew decrease (G)' }))
    unmount()
    expect(keys).toEqual(['keydown KeyR','keyup KeyR','keydown KeyR','keyup KeyR','keydown KeyR','keyup KeyR','keydown KeyR','keyup KeyR','keydown KeyG','keyup KeyG'])
  } finally {
    window.removeEventListener('keydown', capture)
    window.removeEventListener('keyup', capture)
  }
})

test('touch controls stay out of typing and release when chat takes focus', () => {
  render(<><input aria-label="Chat" /><TouchWalkKeys light={false} driving={truck} /></>)
  const chat = screen.getByRole('textbox')
  const forward = screen.getByRole('button', { name: 'Forward' })
  const keys: string[] = []
  const capture = (e: KeyboardEvent) => keys.push(`${e.type} ${e.code}`)
  window.addEventListener('keydown', capture)
  window.addEventListener('keyup', capture)
  try {
    chat.focus()
    fireEvent.pointerDown(forward)
    expect(keys).toEqual([])
    chat.blur()
    fireEvent.pointerDown(forward)
    chat.focus()
    expect(keys).toEqual(['keydown KeyW', 'keyup KeyW'])
    fireEvent.pointerUp(forward)
    expect(keys).toHaveLength(2)
  } finally {
    window.removeEventListener('keydown', capture)
    window.removeEventListener('keyup', capture)
  }
})

test('the last finger releases the original touch source without releasing the keyboard', () => {
  const { unmount } = render(<TouchWalkKeys light={false} driving={crane} />)
  const hook = screen.getByRole('button', { name: 'Hook increase (R)' })
  const keys: string[] = []
  const capture = (e: KeyboardEvent) => keys.push(`${e.type} ${walkKeySource(e)}`)
  const fire = (type: string, pointerId: number) => fireEvent(hook,
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId, button: 0 }))
  window.addEventListener('keydown', capture)
  window.addEventListener('keyup', capture)
  try {
    fire('pointerdown', 5)
    fire('pointerdown', 9)
    fire('pointerup', 5)
    expect(keys).toEqual(['keydown touch:5:KeyR'])
    fire('pointercancel', 9)
    fire('pointerdown', 11)
    unmount()
    expect(keys).toEqual(['keydown touch:5:KeyR', 'keyup touch:5:KeyR', 'keydown touch:11:KeyR', 'keyup touch:11:KeyR'])
  } finally {
    window.removeEventListener('keydown', capture)
    window.removeEventListener('keyup', capture)
  }
})
