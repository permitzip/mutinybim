import { editorTiming } from '../src/editor/editor-timing'

function timeline() {
  let ms = 5
  const clock = { now: () => ms, clearMeasures: jest.fn(), measure: jest.fn() }
  const timing = editorTiming(clock)
  if (!timing) throw Error('No timer')
  return { timing, clock, at: (time: number) => { ms = time } }
}

it('counts failed attempts and backoff once, apart from redraw and catch-up', () => {
  const { timing, clock, at } = timeline()
  at(10)
  timing.status('offline')
  at(30)
  timing.status('live')
  timing.redraw()
  timing.redraw()
  timing.status('catching_up')
  timing.status('live')
  at(40)
  timing.status('offline')
  at(81)
  timing.status('offline')
  timing.status('live')
  expect(clock.measure.mock.calls).toEqual([
    ['mutinybim:editor:connect', { start: 5 }],
    ['mutinybim:editor:first-redraw', { start: 5 }],
    ['mutinybim:editor:reconnect', { start: 40 }],
  ])
  expect(clock.clearMeasures.mock.calls).toEqual(clock.measure.mock.calls.map(([name]) => [name]))
})

it('matches out-of-order outcomes from first send without publishing keys', () => {
  const { timing, clock, at } = timeline()
  timing.sent('private A')
  at(25)
  timing.sent('private B')
  timing.sent('private A')
  timing.outcome('private B', 'rejected')
  timing.outcome('private A', 'committed')
  timing.outcome('private A', 'committed')
  timing.sent('reset')
  timing.resetCommands()
  timing.outcome('reset', 'committed')
  expect(clock.measure.mock.calls).toEqual([
    ['mutinybim:editor:command-rejected', { start: 25 }],
    ['mutinybim:editor:command-committed', { start: 5 }],
  ])
})

it('bounds missing replies and disables incompatible measurements without throwing', () => {
  const { timing, clock } = timeline()
  for (let i = 0; i < 129; ++i) timing.sent(String(i))
  timing.outcome('128', 'committed')
  expect(clock.measure).not.toHaveBeenCalled()
  clock.measure.mockImplementation(() => { throw Error('User Timing options unsupported') })
  timing.outcome('1', 'committed')
  timing.redraw()
  expect(clock.measure).toHaveBeenCalledTimes(1)
})

it('does not count an overflow retry as a new first send when space opens', () => {
  const { timing, clock, at } = timeline()
  const pending = {}
  for (let i = 0; i < 128; ++i) timing.sent(String(i))
  timing.sent('overflow', pending)
  timing.outcome('0', 'committed')
  at(50)
  timing.sent('overflow', pending)
  timing.outcome('overflow', 'committed')
  at(75)
  timing.sent('new', {})
  timing.outcome('new', 'rejected')
  expect(clock.measure.mock.calls).toEqual([
    ['mutinybim:editor:command-committed', { start: 5 }],
    ['mutinybim:editor:command-rejected', { start: 75 }],
  ])
})

it('keeps a broken clock out of connecting, sending and reopening', () => {
  const fail = () => { throw Error('Clock unavailable') }
  expect(editorTiming({ now: fail, clearMeasures: jest.fn(), measure: jest.fn() })).toBeNull()
  for (const step of ['send', 'offline']) {
    const { timing, clock } = timeline()
    timing.status('live')
    clock.now = fail
    if (step === 'send') timing.sent('a')
    timing.status('offline')
    timing.status('live')
    timing.redraw()
    expect(clock.measure).toHaveBeenCalledTimes(1)
  }
})
