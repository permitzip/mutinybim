/** Local User Timing entries. Never include model, actor, request or connection
 * identifiers in a name or detail. A PerformanceObserver can consume each event,
 * while the page retains just the latest duration for each operation.
 */
type Clock = Pick<Performance, 'now' | 'clearMeasures' | 'measure'>
type Step = 'connect' | 'first-redraw' | 'reconnect' | 'command-committed' | 'command-rejected'

export function editorTiming(clock: Clock | undefined = globalThis.performance) {
  if (!clock?.measure || !clock.clearMeasures || !clock.now) return null
  const start = clock.now()
  let waiting: number | null = start
  let connected = false
  let drawn = false
  let enabled = true
  const sent = new Map<string, number>()
  function finish(step: Step, from: number) {
    if (!enabled) return
    const name = 'mutinybim:editor:' + step
    try {
      clock?.clearMeasures(name)
      clock?.measure(name, { start: from })
    } catch {
      // An incomplete User Timing implementation must never interrupt editing.
      enabled = false
    }
  }
  return {
    status(status: string) {
      if (status === 'offline' && waiting === null) waiting = clock.now()
      if (status !== 'live' || waiting === null) return
      finish(connected ? 'reconnect' : 'connect', waiting)
      connected = true
      waiting = null
    },
    redraw() {
      if (drawn) return
      drawn = true
      finish('first-redraw', start)
    },
    sent(key: string) {
      // Retain first send across retries. Bound storage even if replies never arrive.
      if (enabled && sent.size < 128 && !sent.has(key)) sent.set(key, clock.now())
    },
    outcome(key: string, status: 'committed' | 'rejected') {
      const from = sent.get(key)
      if (from === undefined) return
      sent.delete(key)
      finish(status === 'committed' ? 'command-committed' : 'command-rejected', from)
    },
    resetCommands() {
      sent.clear()
    },
  }
}
