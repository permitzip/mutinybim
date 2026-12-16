import { useCallback, useEffect, useRef } from 'react'

/**
 * Referentially stable hint emitter that deduplicates consecutive identical
 * messages while keeping every caller (hover handlers and child grips alike)
 * in sync through one shared last-emitted ref.
 *
 * Resets its dedup cache whenever external state (`tool` or `selectedIds`)
 * changes so a host-side hint clear (such as Escape) never leaves the cache
 * stale.
 */
export function useDedupedHint(
  sink: (msg: string | null) => void,
  tool: unknown,
  selectedIds: readonly string[],
): (msg: string | null) => void {
  const lastRef = useRef<string | null>(null)
  const emit = useCallback(
    (msg: string | null) => {
      if (lastRef.current === msg) return
      lastRef.current = msg
      sink(msg)
    },
    [sink],
  )
  useEffect(() => {
    lastRef.current = null
  }, [tool, selectedIds])
  return emit
}
