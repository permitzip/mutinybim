'use client'

import { useEffect, useRef, useState } from 'react'
import { impactedSheetsSteps, type ImpactedSheet, type ModelDiffSummary, type ModelState } from '@permitzip/bim-kernel'
import { inTurns } from '@permitzip/bim-lint'

/** Two copies of the model that differ by one proposal. */
export interface ProposalModels {
  readonly before: ModelState
  readonly after: ModelState
  readonly diff: ModelDiffSummary
}

export interface ImpactedSheetsAnswer {
  /** The last answer for this proposal. An edit elsewhere keeps it on screen until the next one is ready. */
  readonly sheets: readonly ImpactedSheet[]
  readonly status: 'checking' | 'ready' | 'failed'
}

const NONE: readonly ImpactedSheet[] = []

/**
 * The sheets a proposal shows on. Every sheet in the set is checked, which takes seconds on a large set, so the check
 * runs a little at a time and the page keeps answering clicks. `proposalKey` says which proposal `models` are of:
 * another one stops the check. An edit elsewhere doesn't, or a busy model would never get an answer. It is checked
 * again afterwards.
 */
export function useImpactedSheets(proposalKey: string, models: ProposalModels | null): ImpactedSheetsAnswer {
  const [found, setFound] = useState<{ readonly key: string; readonly models: ProposalModels; readonly sheets: readonly ImpactedSheet[] | null } | null>(null)
  const running = useRef<{ readonly key: string; readonly left: AbortController } | null>(null)

  useEffect(() => {
    if (running.current && (!models || running.current.key !== proposalKey)) {
      running.current.left.abort()
      running.current = null
    }
    if (!models || running.current || (found?.key === proposalKey && found.models === models)) return
    const left = new AbortController()
    running.current = { key: proposalKey, left }
    const answer = (sheets: readonly ImpactedSheet[] | null) => {
      if (left.signal.aborted) return
      running.current = null
      setFound({ key: proposalKey, models, sheets })
    }
    inTurns(impactedSheetsSteps(models.before, models.after, models.diff), left.signal).then(answer, (err: unknown) => {
      if (!left.signal.aborted) console.error('[proposals] the sheets a proposal shows on could not be checked', err)
      answer(null)
    })
  }, [proposalKey, models, found])

  useEffect(() => () => {
    running.current?.left.abort()
    running.current = null
  }, [])

  if (!models) return { sheets: NONE, status: 'ready' }
  const mine = found?.key === proposalKey ? found : null
  return {
    sheets: mine?.sheets ?? NONE,
    status: mine?.models !== models ? 'checking' : mine.sheets ? 'ready' : 'failed',
  }
}
