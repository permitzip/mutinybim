import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ModelViewer3D, WalkMapFrame } from '@permitzip/bim-viewer-3d'
import { WalkMap } from '../src/editor/walk/WalkMap'

function stream() {
  let publish = (_frame: WalkMapFrame) => undefined as void
  const viewer = { onWalkMap: (listen: typeof publish) => { publish = listen; return jest.fn() } } as unknown as ModelViewer3D
  return { viewer, listener: () => publish }
}

const at = { x: 0, y: 0, z: 0 }
const frame: WalkMapFrame = {
  at, heading: 0, others: [],
  plan: { name: 'Lobby', elevationMm: 0, bounds: { minX: 0, minY: 0, maxX: 80000, maxY: 60000 }, floors: [], rooms: [], walls: [] },
}

test('returning through a silent viewer waits for a fresh map and ignores the previous subscription', () => {
  const first = stream(), second = stream()
  const { rerender } = render(<WalkMap viewer={first.viewer} />)
  const old = first.listener()
  const previous = { ...frame, others: [{ at, floor: null, connection: 'old', name: 'Lee (guest)', guest: true }] }
  act(() => old(previous))
  expect(screen.getByRole('img')).toHaveAccessibleName(/Lee/)
  rerender(<WalkMap viewer={second.viewer} />)
  rerender(<WalkMap viewer={first.viewer} />)
  expect(screen.queryByRole('img')).toBeNull()
  act(() => first.listener()(frame))
  act(() => old(previous))
  expect(screen.getByRole('img')).toHaveAccessibleName(/Lobby/)
  expect(screen.queryByTestId('walk-map-peer')).toBeNull()
})

test('a fitted map stays fitted across frames but a different viewer starts at the walker', () => {
  const first = stream(), second = stream()
  const { rerender } = render(<WalkMap viewer={first.viewer} />)
  act(() => first.listener()(frame))
  const position = () => screen.getByTestId('walk-map-you').getAttribute('transform')
  const centered = position()
  fireEvent.click(screen.getByRole('button', { name: 'Fit building' }))
  act(() => first.listener()({ ...frame }))
  expect(position()).not.toBe(centered)
  rerender(<WalkMap viewer={second.viewer} />)
  act(() => second.listener()(frame))
  expect(position()).toBe(centered)
})
