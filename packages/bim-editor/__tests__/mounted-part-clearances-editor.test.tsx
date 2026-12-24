import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { partClearances, partDefinition, withUpgradePolicy, type ClearanceZone, type PartInstance, type PartMount } from '@permitzip/bim-kernel'
import { Model } from '../../bim-lint/__tests__/fixtures'
import { DedicatedSpaceForm } from '../src/editor/electrical/DedicatedSpaceForm'
import { PartSpaceProperties } from '../src/editor/PartSpaceProperties'
import { CodeZonesList } from '../src/editor/spaces/CodeZonesList'
import { zoneRows } from '../src/editor/spaces/space-rows'
import { TooltipProvider } from '../src/ui/tooltip'

const TOP: ClearanceZone = { id: 'wiring', name: 'Wiring space', purpose: 'service_access', face: 'top', depth: 304.8 }

function placed(mount: PartMount | undefined, ...clearances: ClearanceZone[]) {
  const m = new Model()
  m.ok({ type: 'place_part', partId: 'p', typeId: 't', levelId: 'lvl-1', position: { x: 0, y: 0 }, offsetMm: 3000, rotationDeg: 30, mark: 'P-1', ...(mount ? { mount } : {}),
    partType: partDefinition('Sample panel', { typeName: 'A', category: 'generic', geometry: [{ kind: 'box', center: [0, 0, 40], size: [1200, 600, 80] }], typeParams: [], typeValues: {}, instanceParams: [{ name: 'depth', kind: 'length', label: 'Depth', default: 600 }],
      tagFields: ['mark'], connectors: [], source: { kind: 'builtin', libraryVersion: '1' }, symbol: [{ kind: 'rect', center: [0, 0], size: [1200, 600] }], clearances }) })
  const part = () => m.head.elements.p as PartInstance
  return { m, part, zone: () => partClearances(m.head, part())[0] }
}

function properties({ m, part }: ReturnType<typeof placed>) {
  const type = m.head.elements.t
  if (type?.kind !== 'part_type') throw new Error('no type')
  return <TooltipProvider><PartSpaceProperties projectId="demo" model={m.head} part={part()} type={type.definition} canEdit onCommand={(command) => { m.ok(command); return null }} /></TooltipProvider>
}

it.each([['turned_over', 'bottom'], ['on_side', 'back']] as const)('%s: shows the side the zone is on now, and saving the depth leaves it there', (mount, side) => {
  const p = placed(mount, TOP)
  render(properties(p))
  expect(screen.getByTestId('clearance-wiring')).toHaveTextContent(`${side} · 1'-0" deep`)
  fireEvent.click(screen.getByRole('button', { name: 'Change' }))
  expect(screen.getByLabelText('Side')).toHaveTextContent(side)
  fireEvent.change(screen.getByLabelText('Depth (ft)'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save for this part' }))
  // The override names the face as the type is drawn, so the zone stays on the side it was shown on.
  expect(p.part().clearances?.wiring).toEqual({ depth: 609.6, offset: 0, face: 'top' })
  expect(p.zone()?.face).toBe(side)
})

it('picking a side puts the zone on that side of the part as it is placed', () => {
  const p = placed('turned_over', TOP)
  render(properties(p))
  fireEvent.click(screen.getByRole('button', { name: 'Change' }))
  fireEvent.keyDown(screen.getByLabelText('Side'), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: 'top' }), { key: 'Enter' })
  fireEvent.click(screen.getByRole('button', { name: 'Save for this part' }))
  expect(p.part().clearances?.wiring?.face).toBe('bottom')
  expect(p.zone()).toMatchObject({ face: 'top', bottomMm: 3000, topMm: 3304.8 })
})

it('shifts a front zone the same way in plan whether or not the part is turned over, and offers no shift on its side', () => {
  const front = { ...TOP, face: 'front' as const, width: 1000 }
  const shifted = (mount: PartMount | undefined) => {
    const p = placed(mount, front)
    // The panel reads the part's own depth as the span the zone may slide past.
    p.m.ok({ type: 'set_parameters', id: 'p', scope: 'instance', values: { depth: 600 } })
    const { unmount } = render(properties(p))
    fireEvent.click(screen.getByRole('button', { name: 'right' }))
    unmount()
    render(properties(p)).unmount()
    return p.zone()?.min[1]
  }
  expect(shifted(undefined)).toBe(-300)
  expect(shifted('turned_over')).toBe(-300)
  const side = placed('on_side', { ...TOP, width: 1000 })
  side.m.ok({ type: 'set_parameters', id: 'p', scope: 'instance', values: { depth: 600 } })
  render(properties(side))
  expect(screen.queryByRole('group', { name: 'Shift Wiring space' })).toBeNull()
})

const dedicated = (p: ReturnType<typeof placed>) => <DedicatedSpaceForm model={p.m.head} part={p.part()} canEdit editBlocked={null} submit={(command) => { p.m.ok(command); return null }} />

it.each([['turned_over', 0], ['on_side', 600]] as const)('%s: adding the dedicated space puts it over the part as it stands, from the floor', (mount, top) => {
  const p = placed(mount)
  render(dedicated(p))
  fireEvent.click(screen.getByTestId('dedicated-space-add'))
  expect(p.zone()).toMatchObject({ face: 'top', bottomMm: 0, topMm: 3000 + top + 1828.8, toStructure: true })
})

it('a dedicated space that turned with its part says where it is now', () => {
  const p = placed('turned_over', { ...TOP, id: 'over', purpose: 'dedicated_space', excludes: 'foreign_systems', toStructure: true, fromFloor: true, depthFromFace: true })
  const { unmount } = render(dedicated(p))
  expect(screen.getByTestId('dedicated-space')).toHaveTextContent('Check 1 ft below P-1')
  expect(screen.queryByTestId('dedicated-space-structure')).toBeNull()
  unmount()
  withUpgradePolicy(() => true, () => p.m.ok({ type: 'accept_derived_zone', zoneId: 'z', hostId: 'p', rule: 'dedicated' } as Parameters<Model['ok']>[0]))
  expect(zoneRows(p.m.head)[0]?.boundsLine).toContain('up to 1 ft below it')
  render(<CodeZonesList model={p.m.head} levelId={p.part().levelId} editReason={null} send={() => false} />)
  expect(screen.getByTestId('spaces-code-zone')).toHaveTextContent('1 ft below it')
})
