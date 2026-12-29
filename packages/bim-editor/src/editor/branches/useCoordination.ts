'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ClaimRole,
  ClaimStatus,
  ClaimViewItem,
  CoordinationPolicy,
  CoordinationScope,
  CoordinationView,
  DecisionSource,
  DependencyKind,
} from '@permitzip/bim-kernel'
import { ask, type BranchChannel } from './useBranches'
import { needsYou } from './coordination-parts'

export type CoordinationBoardState =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'error'; readonly message: string }
  | {
      readonly status: 'ready'
      readonly view: CoordinationView
      readonly policy: CoordinationPolicy
      readonly refreshing?: boolean
      readonly refreshError?: string
    }

export interface ClaimWorkInput {
  readonly id?: string
  readonly title: string
  readonly summary?: string
  readonly status?: ClaimStatus
  readonly role?: ClaimRole
  readonly scope?: CoordinationScope
}

export interface RecordDependencyInput {
  readonly id?: string
  readonly origin?: 'declared' | 'auto'
  readonly claimId?: string
  readonly kind: DependencyKind
  readonly targetLine?: string
  readonly reviewFromLine?: string
  readonly expectedSourceRevision?: number
  readonly expectedEventSeq?: number
  readonly expectedBaseline?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly expectedPresence?: Readonly<Record<string, boolean>>
  readonly expectedAssumption?: string
  readonly keepBaseline?: boolean
  readonly elementIds?: readonly string[]
  readonly fields?: readonly string[]
  readonly questionId?: string
  readonly decisionId?: string
  readonly assumption: string
}

export interface ProposeDecisionInput {
  readonly questionId?: string
  readonly title: string
  readonly decision: string
  readonly source: DecisionSource
  readonly affectsDisciplines?: readonly string[]
  readonly elementIds?: readonly string[]
}

/**
 * Live React hook for the shared cross-branch coordination board (#2793).
 * Preserves the last readable snapshot across refreshes so the drawer never
 * flashes empty, and exposes attention counts scoped strictly to items that
 * actually need this person or branch.
 */
export function useCoordinationBoard(
  channel: BranchChannel | null,
  connected: boolean,
  refreshKey?: number | string | null,
) {
  const [nonce, setNonce] = useState(0)
  const focusedLineRef = useRef<{ readonly channel: BranchChannel; readonly line: string } | null>(null)
  const [answer, setAnswer] = useState<{
    readonly channel: BranchChannel
    readonly nonce: number
    readonly state: CoordinationBoardState
  } | null>(null)
  const [shown, setShown] = useState<{
    readonly channel: BranchChannel
    readonly view: CoordinationView
    readonly policy: CoordinationPolicy
  } | null>(null)

  const available = channel !== null && connected && (channel.coordinationAvailable?.() ?? false)

  useEffect(() => {
    if (!channel || !available) {
      setAnswer(null)
      setShown(null)
      return
    }
    let live = true
    const focused = focusedLineRef.current?.channel === channel ? focusedLineRef.current.line : null
    const read = (focusLine: string | null) => ask(channel, { type: 'coordination_read', includeDone: true, ...(focusLine ? { focusLine } : {}) }, 'coordination_state')
    // A branch asked for earlier may be closed or out of reach by now. The rest of the board still shows.
    const reading = focused
      ? read(focused).catch(() => {
          if (focusedLineRef.current?.line === focused) focusedLineRef.current = null
          return read(null)
        })
      : read(null)
    reading.then(
      (got) => {
        if (!live) return
        setAnswer({ channel, nonce, state: { status: 'ready', view: got.view, policy: got.policy } })
        setShown({ channel, view: got.view, policy: got.policy })
      },
      (err: unknown) => {
        console.error('[coordination] reading coordination board failed', err)
        if (!live) return
        setAnswer({
          channel,
          nonce,
          state: { status: 'error', message: err instanceof Error ? err.message : "Couldn't load coordination board." },
        })
      },
    )
    return () => {
      live = false
    }
  }, [channel, available, nonce, refreshKey])

  const reload = useCallback(() => setNonce((n) => n + 1), [])

  useEffect(() => {
    if (!available || !channel) return
    const onFocus = () => reload()
    const onVisible = () => {
      if (document.visibilityState === 'visible') reload()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = channel.onCoordinationChanged?.(() => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        reload()
      }, 120)
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
      if (timer !== null) clearTimeout(timer)
      unsubscribe?.()
    }
  }, [available, channel, reload])

  const state = useMemo<CoordinationBoardState>(() => {
    const lastShown = available && shown && shown.channel === channel ? shown : null
    if (channel !== null && connected && !available) return { status: 'unavailable' }
    if (available && answer && answer.channel === channel && answer.nonce === nonce) {
      return answer.state.status === 'error' && lastShown
        ? { status: 'ready', view: lastShown.view, policy: lastShown.policy, refreshError: answer.state.message }
        : answer.state
    }
    if (lastShown) return { status: 'ready', view: lastShown.view, policy: lastShown.policy, refreshing: true }
    return { status: 'loading' }
  }, [channel, connected, available, shown, answer, nonce])

  const applyReply = useCallback(
    (got: { readonly view: CoordinationView; readonly policy: CoordinationPolicy }) => {
      if (!channel) return
      setShown({ channel, view: got.view, policy: got.policy })
      setAnswer({ channel, nonce, state: { status: 'ready', view: got.view, policy: got.policy } })
    },
    [channel, nonce],
  )

  const claimWork = useCallback(
    async (claim: ClaimWorkInput | null, claimId?: string) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(channel, { type: 'coordination_claim_set', claim, ...(claimId ? { claimId } : {}) }, 'coordination_state')
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const recordDependency = useCallback(
    async (dep: RecordDependencyInput) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(
        channel,
        { type: 'coordination_dependency_set', items: [{ ...dep, origin: dep.origin ?? 'declared' }] },
        'coordination_state',
      )
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const removeDependency = useCallback(
    async (dependencyId: string) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(channel, { type: 'coordination_dependency_set', items: [], removeIds: [dependencyId] }, 'coordination_state')
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const shareHandoff = useCallback(
    async (input: { readonly summary: string; readonly note?: string; readonly elementIds?: readonly string[]; readonly affectedDisciplines?: readonly string[]; readonly affectedAreas?: readonly string[] }) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(channel, { type: 'coordination_handoff', ...input }, 'coordination_state')
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const proposeDecision = useCallback(
    async (input: ProposeDecisionInput) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(channel, { type: 'coordination_decision_propose', ...input }, 'coordination_state')
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const confirmDecision = useCallback(
    async (decisionId: string, outcome: 'confirmed' | 'rejected', expectedSeq: number, note?: string, shareSource?: boolean) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(
        channel,
        {
          type: 'coordination_decision_confirm',
          decisionId,
          outcome,
          expectedSeq,
          ...(note?.trim() ? { note: note.trim() } : {}),
          ...(shareSource !== undefined ? { shareSource } : {}),
        },
        'coordination_state',
      )
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const acknowledge = useCallback(
    async (seenSeq: number) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(channel, { type: 'coordination_ack', seenSeq }, 'coordination_state')
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const loadLine = useCallback(
    async (lineId: string) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(channel, { type: 'coordination_read', includeDone: true, focusLine: lineId }, 'coordination_state')
      focusedLineRef.current = { channel, line: lineId }
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const acknowledgeEvent = useCallback(
    async (eventSeq: number) => {
      if (!channel) throw new Error('Not connected to the model server yet.')
      const got = await ask(channel, { type: 'coordination_ack', eventSeq }, 'coordination_state')
      applyReply(got)
      return got
    },
    [channel, applyReply],
  )

  const needsAttentionCount = useMemo(() => {
    if (state.status !== 'ready') return 0
    const { dependencies, updates, decisions } = needsYou(state.view)
    return dependencies.length + updates.length + decisions.length
  }, [state])

  const claimsByBranch = useMemo<ReadonlyMap<string, readonly ClaimViewItem[]>>(() => {
    const map = new Map<string, ClaimViewItem[]>()
    if (state.status !== 'ready') return map
    for (const c of state.view.claims) {
      if (c.status === 'done') continue
      const list = map.get(c.line) ?? []
      list.push(c)
      map.set(c.line, list)
    }
    return map
  }, [state])

  return {
    available,
    state,
    reload,
    loadLine,
    needsAttentionCount,
    claimsByBranch,
    claimWork,
    recordDependency,
    removeDependency,
    shareHandoff,
    proposeDecision,
    confirmDecision,
    acknowledge,
    acknowledgeEvent,
  }
}
