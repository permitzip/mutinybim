import { ModelSession } from '../src/editor/model-session'

function opening(linked = false) {
  const viewer = {
    frame: jest.fn(),
    workBox: jest.fn().mockResolvedValue('work and surroundings'),
    setAuthored: jest.fn(),
    setDisplayContext: jest.fn(),
    setCategoryView: jest.fn(),
  }
  const display = { phaseFilterId: 'pf-complete' }
  const session: ModelSession = Object.assign(Object.create(ModelSession.prototype), {
    viewer,
    referenceInfo: new Map(linked ? [['ref', {}]] : []),
    displayContext: display,
    categoryView: null,
    accepted: {},
    view: {},
  })
  return { session, viewer, display }
}

it('opens standalone work at Fit without scanning for linked surroundings or animating over a restored camera', async () => {
  const { session, viewer } = opening()
  await session.frameWork()
  expect(viewer.workBox).not.toHaveBeenCalled()
  expect(viewer.frame).toHaveBeenCalledWith(undefined, false)
})

it('keeps the work and its surroundings in frame on a linked site', async () => {
  const { session, viewer } = opening(true)
  await session.frameWork()
  expect(viewer.frame).toHaveBeenCalledWith('work and surroundings', false)
})

it('reuses the initial display but redraws for a changed phase, category view, or return to the free model', () => {
  const { session, viewer, display } = opening()
  session.setDisplayContext(display)
  session.setCategoryView(null)
  expect(viewer.setAuthored).not.toHaveBeenCalled()
  session.setDisplayContext({ phaseFilterId: 'another' })
  session.setCategoryView({ props: { hiddenElementIds: ['wall'] } })
  session.setCategoryView(null)
  expect(viewer.setAuthored).toHaveBeenCalledTimes(3)
})
