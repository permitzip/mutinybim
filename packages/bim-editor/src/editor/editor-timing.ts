/** Local User Timing entries. Never include model, actor, request or connection
 * identifiers in a name or detail. A PerformanceObserver can consume each event,
 * while the page retains just the latest duration for each operation.
 */
type Clock = Pick<Performance, 'now' | 'clearMeasures' | 'measure'>
type Step = 'connect' | 'first-redraw' | 'reconnect' | 'command-committed' | 'command-rejected'

export function editorTiming(clock: Clock | undefined = globalThis.performance) {
  if (!clock?.measure || !clock.clearMeasures || !clock.now) return null
  let enabled = true
  const now = () => {
    try {
      const time = clock.now()
      if (Number.isFinite(time)) return time
    } catch {
      // Timing is optional, even if the clock becomes unavailable mid-session.
    }
    enabled = false
    return null
  }
  const start = now()
  if (start === null) return null
  let waiting: number | null = start
  let connected = false
  let drawn = false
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
      if (!enabled) return
      if (status === 'offline' && waiting === null) waiting = now()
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
    sent(key: string, pending?: { timingAttempted?: true }) {
      if (!enabled || pending?.timingAttempted || sent.has(key)) return
      // Remember an omitted first send on the existing pending edit. A retry
      // after space opens must not look like a new, faster first send.
      if (pending) pending.timingAttempted = true
      if (sent.size >= 128) return
      const from = now()
      if (from !== null) sent.set(key, from)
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
