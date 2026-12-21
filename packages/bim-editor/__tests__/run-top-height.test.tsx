import { fireEvent, render, screen } from '@testing-library/react'
import { asElementId, type RunSegment } from '@permitzip/bim-kernel'
import { RunTopHeightForm } from '../src/editor/RunMoveForm'

const riser: RunSegment = {
  id: asElementId('riser'), version: 1, authoredRev: {}, kind: 'run_segment',
  systemId: asElementId('supply'), levelId: asElementId('floor'), domain: 'duct',
  size: { shape: 'round', diameter: 150 }, flow: 0, branches: [], links: {},
  start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 0, z: 1800 },
}

test('submitting the rounded display height leaves the exact riser height alone', () => {
  const command = jest.fn(() => null)
  render(<RunTopHeightForm element={riser} canEdit onCommand={command} />)
  expect(screen.getByLabelText('Top height (ft)')).toHaveValue('5.91')
  fireEvent.click(screen.getByText('Set top height'))
  expect(command).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent('already at')
})

test('an edited height moves the upper grip from its exact position, even for a downward run', () => {
  const command = jest.fn(() => null)
  const downward = { ...riser, start: riser.end, end: riser.start }
  render(<RunTopHeightForm element={downward} canEdit onCommand={command} />)
  fireEvent.change(screen.getByLabelText('Top height (ft)'), { target: { value: '6' } })
  fireEvent.click(screen.getByText('Set top height'))
  expect(command).toHaveBeenCalledWith({
    type: 'drag_run', elementId: riser.id, grip: 'start', delta: { x: 0, y: 0, z: 28.8 },
  })
})

test('retyping the displayed height is an intentional edit', () => {
  const command = jest.fn(() => null)
  render(<RunTopHeightForm element={riser} canEdit onCommand={command} />)
  const input = screen.getByLabelText('Top height (ft)')
  fireEvent.change(input, { target: { value: '6' } })
  fireEvent.change(input, { target: { value: '5.91' } })
  fireEvent.click(screen.getByText('Set top height'))
  expect(command).toHaveBeenCalledWith({
    type: 'drag_run', elementId: riser.id, grip: 'end', delta: { x: 0, y: 0, z: 1.368 },
  })
})
