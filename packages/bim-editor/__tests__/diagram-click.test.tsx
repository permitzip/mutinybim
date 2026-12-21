import { fireEvent, render } from '@testing-library/react'
import { airModel, diagramView, withView } from '../../bim-pack-mechanical/__tests__/m14-air-fixtures'
import { DiagramLayer } from '../src/editor/diagrams/DiagramLayer'

const view = diagramView('air', 'air_schematic', 'Air schematic')
const model = withView(airModel(), view)

function pressDiffuser(travel: number) {
  const onSelect = jest.fn()
  const submit = jest.fn(() => null)
  const { getByTestId } = render(
    <svg viewBox="0 0 400 300">
      <DiagramLayer
        model={model} view={view} selectedIds={[]} canEdit blockedReason=""
        toPaper={(p) => ({ x: p.x + 100, y: 150 - p.y })}
        toDrawing={(p) => ({ x: p.x - 100, y: 150 - p.y })}
        paperOf={() => ({ x: 245, y: 150 })}
        onSelect={onSelect} submit={submit} hint={() => undefined}
      />
    </svg>,
  )
  const node = getByTestId('diagram-node-sd-a')
  const svg = node.closest('svg')!
  Object.defineProperty(svg, 'viewBox', { value: { baseVal: { x: 0, y: 0, width: 400, height: 300 } } })
  jest.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1600, 1200))
  fireEvent.pointerDown(node)
  fireEvent(window, new MouseEvent('pointerup', { clientX: 980, clientY: 600 + 4 * travel }))
  return { onSelect, submit }
}

// SD-1 lies 3.5 mm from the adjacent branch's alignment guide.
it.each([0, 0.75])('selects the diffuser without pinning it after %s mm of pointer travel', (travel) => {
  const { onSelect, submit } = pressDiffuser(travel)
  expect(onSelect).toHaveBeenCalledWith('sd-a')
  expect(submit).not.toHaveBeenCalled()
})

it('snaps an intentional drag to the branch and saves the aligned position once', () => {
  const { onSelect, submit } = pressDiffuser(2)
  expect(onSelect).not.toHaveBeenCalled()
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    type: 'set_view_properties',
    props: { diagram: { kind: 'air_schematic', hints: { pins: { 'sd-a': { dx: 0, dy: -3.5 } } } } },
  }), expect.any(String))
})
