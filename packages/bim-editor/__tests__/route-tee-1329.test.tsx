import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { catalogElementId, type BimElement } from '@permitzip/bim-kernel'
import '@permitzip/bim-pack-plumbing'
import { DEFAULT_ROUTE, RoutePanel, routeFittings, type RouteChoices } from '../src/editor/RoutePanel'

const water: RouteChoices = { ...DEFAULT_ROUTE, kind: 'pipe', system: 'new:domestic_cold_water', takeoffFamily: 'pipe.water.tee' }
const systems = [{ id: 'drain', kind: 'sanitary', domain: 'pipe', name: 'Waste' }] as const

function panel(choices: RouteChoices) {
  return <RoutePanel choices={choices} onChange={jest.fn()} systems={systems} levels={[]} levelId={null}
    onLevel={jest.fn()} pointCount={0} finishBlocked="Click start" onFinish={jest.fn()} onStop={jest.fn()} />
}

it('uses the system slot list for the branch picker and armed route when switching from water to drains', () => {
  const { rerender } = render(panel(water))
  expect(screen.getByTestId('route-takeoff')).toBeInTheDocument()
  expect(routeFittings(water).pipe_tee).toEqual({ family: 'pipe.water.tee' })
  const drain = { ...water, system: 'drain' }
  rerender(panel(drain))
  expect(screen.queryByTestId('route-takeoff')).toBeNull()
  expect(screen.getByText(/Drain branches use the fitting/)).toBeInTheDocument()
  expect(routeFittings(drain, null, 'sanitary')).not.toHaveProperty('pipe_tee')
  expect(routeFittings({ ...water, system: 'new:storm' })).not.toHaveProperty('pipe_tee')
  expect(screen.getByTestId('route-elbow')).toBeInTheDocument()
})

it('keeps the tee on a vent even with a slope', () => {
  const vent = { ...water, system: 'new:vent', slopeInPerFt: '0.125', takeoffFamily: 'dwv.vent_tee' }
  render(panel(vent))
  expect(screen.getByTestId('route-takeoff')).toBeInTheDocument()
  expect(routeFittings(vent).pipe_tee).toEqual({ family: 'dwv.vent_tee' })
})

it('shows the slope the route will be drawn at, by the project\'s own rule (#279)', () => {
  const id = catalogElementId('plumbing_settings', 'Project')
  const project = { id, kind: 'service_catalog', trade: 'plumbing', entry: { type: 'plumbing_settings', name: 'Project', sizingMode: 'check', codeRules: { drainage: { minSlopes: [{ maxNominalIn: 1000, inPerFt: 0.5 }] } } } }
  const sizes = { ...water, system: 'drain', nominalIn: '3' }
  const { rerender } = render(panel(sizes))
  expect(screen.getByTestId('route-slope')).toHaveTextContent(/System rule \(1\/4" per ft\)/)
  rerender(<RoutePanel {...panel(sizes).props} catalog={{ [id]: project as unknown as BimElement }} />)
  expect(screen.getByTestId('route-slope')).toHaveTextContent(/System rule \(1\/2" per ft\)/)
})
