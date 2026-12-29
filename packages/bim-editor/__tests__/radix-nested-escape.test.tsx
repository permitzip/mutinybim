/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MountingPlaneDialog } from '../src/editor/MountingPlaneDialog'

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

it('dismisses the level selector before cancelling a mounting plane', async () => {
  const onCancel = jest.fn()
  const onAdd = jest.fn(() => null)
  const before = document.body.style.pointerEvents
  const { unmount } = render(
    <MountingPlaneDialog
      levels={[{ id: 'L1', name: 'First' }, { id: 'L2', name: 'Second' }]}
      initialLevelId="L1"
      rectFor={() => ({ corner1: { x: 0, y: 0 }, corner2: { x: 3000, y: 3000 } })}
      onCancel={onCancel}
      onAdd={onAdd}
    />,
  )
  const trigger = screen.getByRole('combobox')
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const list = await screen.findByRole('listbox')
  fireEvent.keyDown(list, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  expect(onCancel).not.toHaveBeenCalled()
  fireEvent.keyDown(trigger, { key: 'Escape' })
  expect(onCancel).toHaveBeenCalledTimes(1)
  expect(onAdd).not.toHaveBeenCalled()
  unmount()
  await waitFor(() => expect(document.body.style.pointerEvents).toBe(before))
})
