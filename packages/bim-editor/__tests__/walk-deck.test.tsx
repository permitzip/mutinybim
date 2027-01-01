import { fireEvent, render, screen } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, type ModelState } from '@permitzip/bim-kernel'
import { WalkDeckButton } from '../src/editor/walk/WalkDeck'

test('Walk pauses for slides, keeps the same scope after exploring, and releases navigation on Escape', () => {
  const model: ModelState = { modelId: 'deck', revision: asRevision(7), elements: {}, settings: DEFAULT_SETTINGS, connections: [] }
  const source = { model: () => model, selection: [], subscribe: () => () => {} }
  const viewer = {
    walkCanvasElement: () => null, pickNativeInWalk: () => null, walkNavigationPaused: () => false,
    setWalkNavigationPaused: jest.fn(), setWalkSelectedElement: jest.fn(),
  }
  render(<WalkDeckButton viewer={viewer} source={source} room={null} />)
  fireEvent.click(screen.getByText('Deck'))
  expect(viewer.setWalkNavigationPaused).toHaveBeenLastCalledWith(true)
  fireEvent.click(screen.getByText('Show project deck'))
  expect(screen.getByText('No matching slides')).toBeTruthy()
  fireEvent.click(screen.getByText('Explore 3D'))
  expect(viewer.setWalkNavigationPaused).toHaveBeenLastCalledWith(false)
  fireEvent.click(screen.getByText('Return to Deck'))
  expect(screen.getByLabelText('Deck scope')).toHaveProperty('value', 'project')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByLabelText('Walk deck')).toBeNull()
  expect(viewer.setWalkNavigationPaused).toHaveBeenLastCalledWith(false)
})
