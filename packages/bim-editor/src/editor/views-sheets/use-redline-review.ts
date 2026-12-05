import { useEffect, useMemo, useState } from 'react'
import type { DrawingItem, ModelState } from '@permitzip/bim-kernel'
import { STATE_AT_MAX_IDS } from '@permitzip/bim-sync/branch-limits'
import { ask, type BranchChannel } from '../branches/useBranches'
import { appliedRevision, NO_REVIEW_LINES, projectRedlineChange, type RedlineHistory } from './redline-review'

type Answer = {
  readonly key: string
  readonly channel: BranchChannel
  readonly history: RedlineHistory | null
}

export type RedlineHistoryState = { readonly kind: 'loading' | 'unavailable' } | { readonly kind: 'ready'; readonly history: RedlineHistory; readonly ids: readonly string[] }

// Limit the proof to recent redlines and bounded historical rows. An unverified ghost is worse than none.
const MAX_HISTORY_REVISIONS = 128
const MAX_HISTORY_ROWS = Math.min(256, STATE_AT_MAX_IDS)

/** Confirm a selected redline's historical context without fetching a complete model snapshot. */
export function useRedlineHistory(model: ModelState | null, sheetId: string | null, selected: DrawingItem | null, channel: BranchChannel | null, contextAtApplication = false): RedlineHistoryState {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const revision = model?.revision ?? 0
  const at = appliedRevision(selected, revision)
  const ids = selected?.markup?.revision?.targetElementIds
  const uniqueIds = useMemo(() => ids?.length ? [...new Set(ids)] : [], [ids])
  const branch = channel?.branch()
  const key = model && sheetId && selected && at !== undefined && revision - at < MAX_HISTORY_REVISIONS && uniqueIds.length && (!branch || branch.modelId === model.modelId)
    ? JSON.stringify([model.modelId, sheetId, selected.id, at, revision, uniqueIds, contextAtApplication]) : null
  useEffect(() => {
    if (!key || !channel || at === undefined) return
    let live = true
    const read = async (): Promise<RedlineHistory | null> => {
      const changed = await ask(channel, { type: 'changed_between', from: at - 1, to: revision }, 'changed_between_result')
      if (!live || changed.truncated) return null
      const historicalIds = [...new Set([...uniqueIds, ...changed.ids])]
      if (historicalIds.length > MAX_HISTORY_ROWS) return null
      const [before, after] = await Promise.all([
        ask(channel, { type: 'state_at', revision: at - 1, ids: historicalIds }, 'state_at_result'),
        ask(channel, { type: 'state_at', revision: at, ids: contextAtApplication ? historicalIds : uniqueIds }, 'state_at_result'),
      ])
      return before.revision === at - 1 && after.revision === at
        ? { at, before: before.elements, after: after.elements, changed: changed.ids, verifiedThrough: revision }
        : null
    }
    void read().then((history) => {
      if (live) setAnswer({ key, channel, history })
    }, () => {
      // History can be unavailable (for example after a history cut). The sheet remains usable.
      if (live) setAnswer({ key, channel, history: null })
    })
    return () => { live = false }
  }, [at, channel, contextAtApplication, key, revision, uniqueIds])
  return useMemo(() => {
    if (!key || !channel) return { kind: 'unavailable' }
    if (answer?.key !== key || answer.channel !== channel) return { kind: 'loading' }
    return answer.history ? { kind: 'ready', history: answer.history, ids: uniqueIds } : { kind: 'unavailable' }
  }, [answer, channel, key, uniqueIds])
}

export function useRedlineReview(model: ModelState, sheetId: string | null, selected: DrawingItem | null, channel: BranchChannel | null) {
  const state = useRedlineHistory(model, sheetId, selected, channel)
  return useMemo(() => {
    if (!sheetId || state.kind !== 'ready') return NO_REVIEW_LINES
    try {
      return projectRedlineChange(model, sheetId, state.ids, state.history)
    } catch (error) {
      console.warn('[DrawingCanvas] Could not draw historical redline geometry', error)
      return NO_REVIEW_LINES
    }
  }, [model, sheetId, state])
}
