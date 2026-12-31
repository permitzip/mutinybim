import { render, screen } from '@testing-library/react'
import type { ModelViewer3D, WalkMapFrame } from '@permitzip/bim-viewer-3d'
import { WalkMap } from '../src/editor/walk/WalkMap'

test('a landing without a drawing still identifies people above, below and on the same level', () => {
  const at = { x: 0, y: 0, z: 0 }
  const level = { name: 'Lobby', elevationMm: 0 }
  const person = (name: string, floor: typeof level) => ({
    at: { ...at, z: floor.elevationMm }, floor: null, level: floor, name, connection: name,
  })
  const others = [
    person('Avery', { name: 'Gallery', elevationMm: 4000 }),
    person('Bo', { name: 'Basement', elevationMm: -3000 }),
    person('Cleo', level),
  ]
  const frame = { at, plan: null, heading: 0, level, others }
  const viewer = { onWalkMap: (send: (value: WalkMapFrame) => void) => { send(frame) } } as unknown as ModelViewer3D
  render(<WalkMap viewer={viewer} />)
  expect(screen.queryByTestId('walk-map-plan')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Fit building' })).toBeNull()
  expect(screen.getByRole('img')).toHaveAccessibleName(/Lobby.*Avery on Gallery, Bo on Basement, Cleo on Lobby/)
  expect(screen.getByText('Lobby')).toBeVisible()
  const pins = screen.getAllByTestId('walk-map-peer')
  expect(pins.map(pin => pin.querySelector('text')?.textContent)).toEqual(['A↑', 'B↓', 'C'])
  expect(pins[0]?.querySelector('title')).toHaveTextContent('Avery · Gallery')
})
