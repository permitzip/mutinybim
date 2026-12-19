/** @jest-environment jsdom */
import { renderHook, waitFor } from '@testing-library/react'
import type { ViewElement } from '@permitzip/bim-kernel'
import { clearViewBackgroundCache, useViewBackgroundsFrom } from '../src/editor/views-sheets/view-backgrounds'

function plan(cutHeightMm: number): ViewElement {
  return {
    kind: 'view', id: 'plan' as ViewElement['id'], version: 1, authoredRev: {},
    name: 'Plan', viewType: 'floor_plan', props: { level: 'Level 1', cutHeightMm },
    cropMin: { x: 0, y: 0 }, cropMax: { x: 10000, y: 10000 },
  }
}

afterEach(clearViewBackgroundCache)

it('keeps a previous cut through a view edit but never across projects or link revisions', async () => {
  const cut = jest.fn(async ({ projectId }: { projectId: string }) => ({
    ok: true, status: 200, text: async () => '',
    json: async () => ({ backgrounds: [{ label: projectId, plan: { id: projectId, layers: [{ id: 'walls', segments: [0, 0, 100, 100] }], labels: [], bounds: {} } }] }),
  }))
  const port = { cut }
  const initialProps = { project: 'east', revision: '1', views: [plan(1200)] }
  const { result, rerender } = renderHook(
    ({ project, revision, views }) => useViewBackgroundsFrom(port, project, views, [], { referenceRevision: revision }),
    { initialProps },
  )
  const ready = (project: string) => waitFor(() => expect(result.current.states.plan).toMatchObject({ state: 'ready', drawn: [project] }))
  await ready('east')
  const edited = { ...initialProps, views: [plan(1500)] }
  rerender(edited)
  expect(result.current.states.plan).toMatchObject({ state: 'updating', drawn: ['east'] })
  await ready('east')
  rerender({ ...edited, project: 'west' })
  expect(result.current.backgrounds.plan).toEqual([])
  await ready('west')
  rerender({ ...edited, project: 'west', revision: '2' })
  expect(result.current.backgrounds.plan).toEqual([])
  await ready('west')
  expect(cut).toHaveBeenCalledTimes(4)
})
