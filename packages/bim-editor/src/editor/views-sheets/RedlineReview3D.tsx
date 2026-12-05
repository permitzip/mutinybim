'use client'

import { useLayoutEffect, useMemo, useState } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { Button } from '../../ui/button'
import type { BranchChannel } from '../branches/useBranches'
import { selectedRedlineForRequest, type RedlineReviewRequest } from './redline-review'
import { projectRedlineSolids } from './redline-review-3d'
import { useRedlineHistory } from './use-redline-review'

interface Props {
  readonly model: ModelState | null
  readonly request: RedlineReviewRequest
  readonly channel: BranchChannel | null
  readonly viewer: Pick<ModelViewer3D, 'setRedlineComparison' | 'setRedlineComparisonSide'> | null
  readonly onBack: () => void
}

const SIDES = [
  { side: 'both', label: 'Both outlines' },
  { side: 'before', label: 'Previous outline' },
  { side: 'after', label: 'Applied outline' },
] as const

export function RedlineReview3D({ model, request, channel, viewer, onBack }: Props) {
  const [side, setSide] = useState<(typeof SIDES)[number]['side']>('both')
  const selected = model ? selectedRedlineForRequest(model, request) : null
  const state = useRedlineHistory(model, request.sheetId, selected, channel, true)
  const solids = useMemo(() => {
    if (!model || !viewer || state.kind !== 'ready') return null
    try {
      return projectRedlineSolids(model, request.sheetId, state.ids, state.history)
    } catch (error) {
      console.warn('[RedlineReview3D] Could not verify historical outlines', error)
      return null
    }
  }, [model, request.sheetId, state, viewer])

  useLayoutEffect(() => {
    if (!viewer) return
    viewer.setRedlineComparison(solids)
    return () => viewer.setRedlineComparison(null)
  }, [solids, viewer])
  useLayoutEffect(() => viewer?.setRedlineComparisonSide(side), [side, viewer])

  const missingSide = solids && (side === 'before' ? solids.before.length === 0 : side === 'after' && solids.after.length === 0)
  return (
    <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center" data-testid="redline-3d-review">
      <div className="pointer-events-auto flex w-fit max-w-xl flex-col gap-2 rounded-md border bg-background p-3 text-xs shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="font-medium text-foreground">Redline comparison in 3D</strong>
          <Button type="button" size="sm" variant="outline" onClick={onBack}>Back to sheet</Button>
        </div>
        <p className="text-muted-foreground" aria-live="polite">
          {!viewer ? 'Waiting for the 3D viewer.' : !model ? 'Waiting for the saved model before showing historical outlines.' : state.kind === 'loading' ? 'Checking the saved geometry…'
            : !selected ? 'This redline is no longer available for comparison on the current model.'
              : !solids ? 'A 3D comparison could not be verified. The saved history or drawable geometry may be unavailable, or the targets may have changed since this redline was applied.'
                : <>Revision {request.at - 1} (dashed) and {request.at} (solid) · {solids.targetCount} changed {solids.targetCount === 1 ? 'target' : 'targets'}. The live model stays visible.</>}
        </p>
        {solids && <div className="flex flex-wrap gap-1" role="group" aria-label="Visible comparison outlines">
          {SIDES.map(({ side: value, label }) => (
            <Button key={value} type="button" size="sm" variant={side === value ? 'secondary' : 'outline'} aria-pressed={side === value} onClick={() => setSide(value)}>{label}</Button>
          ))}
        </div>}
        {missingSide && <p className="text-muted-foreground" role="status">No drawable geometry on this side of the change.</p>}
      </div>
    </div>
  )
}
