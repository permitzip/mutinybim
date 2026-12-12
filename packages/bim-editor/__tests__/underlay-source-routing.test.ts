/** @jest-environment jsdom */
import { renderHook, waitFor } from '@testing-library/react'
import { asElementId, asRevision, DEFAULT_SETTINGS, type DrawingUnderlay, type ModelState } from '@permitzip/bim-kernel'
import { drawingLineworkFrom, useUnderlayPageFrom } from '../src/editor/spaces/use-underlays'
import { lineworkSnapSegments, traceableUnderlays } from '../src/editor/spaces/trace-geometry'
import { proposeRooms } from '../src/editor/spaces/propose-rooms'

const levelId = asElementId('L1')
const plan: DrawingUnderlay = {
  kind: 'drawing_underlay', id: asElementId('plan'), version: 1, authoredRev: {}, levelId,
  source: { format: 'dwg', provider: 'local.cad', ref: 'plan.dwg', name: 'plan.dwg' },
  calibration: { sourceOrigin: { x: 0, y: 0 }, modelOrigin: { x: 0, y: 0 }, mmPerUnit: 1000, rotationDeg: 0, method: 'cad_units' },
  hiddenLayers: ['grid'],
  vectors: {
    bounds: { minX: 0, minY: 0, maxX: 4, maxY: 4 },
    layers: [{ name: 'Walls' }, { name: 'Grid' }, { name: 'Off', visible: false }],
    segments: [[0, 0, 4, 0, 0], [4, 0, 4, 4, 0], [4, 4, 0, 4, 0], [2, 0, 2, 4, 1], [0, 2, 4, 2, 2]],
    segments3d: [[0, 4, 0, 0, 0, 0, 0]],
  },
}
const model: ModelState = { modelId: 'test', revision: asRevision(0), elements: { plan }, connections: [], settings: DEFAULT_SETTINGS }

test.each(['dwg', 'dxf', 'pdf'] as const)('embedded %s supplies visible lines for snaps and room proposals without a host request', async (format) => {
  const drawing = { ...plan, source: { ...plan.source, format } }
  const port = { candidates: jest.fn(), pageInfo: jest.fn(), linework: jest.fn() }
  const { result } = renderHook(() => useUnderlayPageFrom(port, 'test', drawing))
  expect(result.current.page).toBeNull()
  const lines = result.current.linework
  expect(lines).toHaveLength(4)
  expect(lineworkSnapSegments(plan.calibration!, lines)[0]?.b).toEqual({ x: 4000, y: 0 })
  expect(await drawingLineworkFrom(port, 'test', drawing)).toEqual(lines)
  expect(proposeRooms(model, levelId, drawing, lines)).toMatchObject({ kind: 'review', proposals: [expect.anything()] })
  expect(port.pageInfo).not.toHaveBeenCalled()
  expect(port.linework).not.toHaveBeenCalled()
})

test('a vertical section and view-specific plan cannot become the trace source on another floor plan', () => {
  const viewId = asElementId('view')
  const scoped: ModelState = { ...model, elements: {
    plan: { ...plan, viewOnlyId: viewId },
    section: { ...plan, id: asElementId('section'), placement: { kind: 'view_plane', viewId } },
  } }
  expect(traceableUnderlays(scoped, levelId, asElementId('other'))).toHaveLength(0)
  expect(traceableUnderlays(scoped, levelId, viewId).map(u => u.id)).toEqual(['plan'])
})

test.each(['image', 'pdf'] as const)('host-backed %s retains its image and optional linework', async (format) => {
  const page = format === 'pdf' ? 3 : 1
  const source = { format, provider: 'workspace', ref: format, name: format, ...(format === 'pdf' ? { page } : {}) }
  const info = { fileId: format, name: format, format, page, pageCount: page, width: 100, height: 90, imageUrl: '/picture', lineworkUrl: format === 'pdf' ? '/lines' : null }
  const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  const port = { candidates: jest.fn(), pageInfo: jest.fn(async () => reply(info)), linework: jest.fn(async () => reply({ segments: [[1, 2, 3, 4]] })) }
  const drawing = { ...plan, vectors: undefined, source }
  const { result } = renderHook(() => useUnderlayPageFrom(port, 'test', drawing))
  await waitFor(() => expect(result.current.page).toEqual({ state: 'ready', value: info }))
  expect(port.pageInfo).toHaveBeenCalledWith({ projectId: 'test', fileId: format, page })
  expect(await drawingLineworkFrom(port, 'test', drawing)).toEqual(format === 'pdf' ? [[1, 2, 3, 4]] : null)
  expect(port.linework).toHaveBeenCalledTimes(format === 'pdf' ? 1 : 0)
})
