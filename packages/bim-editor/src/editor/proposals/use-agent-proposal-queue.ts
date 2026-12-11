'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BimElement, ModelDiffSummary, RebaseConflict } from '@permitzip/bim-kernel'

export interface QueuedAgentProposal {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly agent: string
  readonly modelId: string
  readonly baseRevision: number
  readonly currentRevision: number
  readonly stale: boolean
  readonly rebaseStatus?: 'clean' | 'rebased' | 'conflict'
  readonly diffBasis?: 'head' | 'base'
  readonly conflicts?: readonly RebaseConflict[]
  readonly canAutoRebaseWithOverrides?: boolean
  readonly blockingDeterminationIds?: readonly string[]
  readonly createdAt: string
  readonly status: 'pending' | 'approved' | 'returned' | 'declined'
  readonly landedRevision?: number
  readonly feedback?: { readonly note: string; readonly elementId?: string; readonly at: string }
  readonly stepCount: number
  readonly diff: ModelDiffSummary
  readonly beforeElements: Readonly<Record<string, BimElement | null>>
  readonly afterElements: Readonly<Record<string, BimElement | null>>
}

const POLL_MS = 5000

export interface UseAgentProposalQueueResult {
  readonly available: boolean
  readonly proposals: readonly QueuedAgentProposal[]
  readonly pendingCount: number
  readonly loading: boolean
  readonly error: string | null
  readonly refresh: () => Promise<void>
}

export function useAgentProposalQueue(modelId: string | null, enabled = false): UseAgentProposalQueueResult {
  const [available, setAvailable] = useState(false)
  const [proposals, setProposals] = useState<readonly QueuedAgentProposal[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lastJsonRef = useRef<string>('')
  const missingRef = useRef(false)
  // The model the queue is for now. A reply that comes back after the person
  // opened another model belongs to the old one and is dropped unread.
  const currentRef = useRef<string | null>(enabled ? modelId : null)

  const refresh = useCallback(async () => {
    if (!enabled || !modelId || missingRef.current || typeof fetch !== 'function') return
    const asked = modelId
    const stillCurrent = () => currentRef.current === asked
    try {
      const res = await fetch(`/api/dev/proposals?model=${encodeURIComponent(asked)}`, { cache: 'no-store' })
      if (!stillCurrent()) return
      if (res.status === 404) {
        missingRef.current = true
        setAvailable(false)
        if (lastJsonRef.current !== '[]') {
          lastJsonRef.current = '[]'
          setProposals([])
        }
        return
      }
      if (!res.ok) throw new Error(`Proposal queue returned ${res.status}`)
      const raw = await res.text()
      if (!stillCurrent()) return
      setAvailable(true)
      // Avoid replacing React state on identical 5s polls so sheet diff views keep zoom/pan intact.
      if (raw !== lastJsonRef.current) {
        lastJsonRef.current = raw
        const data = JSON.parse(raw) as { proposals?: QueuedAgentProposal[] }
        // Only this model's proposals: one for another model must never be drawn over this one.
        setProposals(Array.isArray(data.proposals) ? data.proposals.filter((p) => p.modelId === asked) : [])
      }
      setError(null)
    } catch (err) {
      if (stillCurrent()) setError(err instanceof Error ? err.message : 'Could not reach proposal queue.')
    } finally {
      if (stillCurrent()) setLoading(false)
    }
  }, [enabled, modelId])

  useLayoutEffect(() => {
    // Opening another model drops the last one's proposals at once, before its first reply.
    currentRef.current = enabled ? modelId : null
    lastJsonRef.current = ''
    setProposals([])
    setError(null)
  }, [enabled, modelId])

  useEffect(() => {
    missingRef.current = false
    if (!enabled || !modelId) {
      setAvailable(false)
      setLoading(false)
      return
    }
    setLoading(true)
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !missingRef.current) void refresh()
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [enabled, modelId, refresh])

  const pendingCount = useMemo(() => proposals.filter((p) => p.status === 'pending').length, [proposals])
  return { available, proposals, pendingCount, loading, error, refresh }
}
