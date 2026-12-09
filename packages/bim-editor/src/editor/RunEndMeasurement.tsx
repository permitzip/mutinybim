'use client'

import { useId, useState } from 'react'
import { lengthText, measureRunEnds, resolveRunEndAnchor, unitSystemOf, type RunEndAnchor, type RunEndMeasurement as Answer } from '@permitzip/bim-kernel'
import { to } from '@permitzip/bim-units'
import { Button, Field, Label, NativeSelect } from '@permitzip/bim-ui'
import { selectModel, type ModelStore } from './model-store'
import { useModelSelector } from './use-model-selector'

export interface RunEndPins {
  readonly modelId: string
  readonly revision: number
  readonly first: RunEndAnchor
  readonly second?: RunEndAnchor
}

const WHY: Record<Extract<Answer, { kind: 'unavailable' }>['reason'], string> = {
  missing_run: 'A pinned run is no longer available.',
  not_run: 'That object is not a native run segment.',
  missing_level: 'The level of a pinned run could not be read.',
  missing_position: 'A run end does not have a readable position.',
  same_anchor: 'Choose a different run end for the second point.',
}

function anchorText(ref: RunEndAnchor): string {
  return `${ref.end === 'start' ? 'Start' : 'End'} of ${ref.elementId}`
}

export function RunEndMeasurement({ savedStore, selectedRunId, unready, pins, onPins }: {
  readonly savedStore: ModelStore
  readonly selectedRunId: string | null
  readonly unready: string | null
  readonly pins: RunEndPins | null
  readonly onPins: (pins: RunEndPins | null) => void
}) {
  const saved = useModelSelector(savedStore, selectModel)
  const endId = useId()
  const titleId = useId()
  const [end, setEnd] = useState<RunEndAnchor['end']>('start')
  const pick = selectedRunId ? { elementId: selectedRunId, end } : null
  const picked = pick && saved ? resolveRunEndAnchor(saved.elements, pick) : null
  const canPick = !unready && picked?.kind === 'point'
  const sameModel = saved !== null && pins?.modelId === saved.modelId
  const readyAtPin = !unready && sameModel && pins?.revision === saved?.revision
  const answer = saved && readyAtPin && pins?.second ? measureRunEnds(saved.elements, pins.first, pins.second) : null
  const lost = saved && sameModel && pins && [pins.first, pins.second].some((anchor) => anchor && resolveRunEndAnchor(saved.elements, anchor).kind === 'unavailable')
  const pendingWords = unready ?? (!saved ? 'Waiting for the saved model.' : null)
  const pin = (role: 'first' | 'second') => {
    // Recheck the confirmed store rather than comparing to a drag or save preview.
    const snapshot = savedStore.getSnapshot().model
    if (unready || !snapshot || !pick || resolveRunEndAnchor(snapshot.elements, pick).kind !== 'point') return
    if (role === 'first') onPins({ modelId: snapshot.modelId, revision: snapshot.revision, first: pick })
    else if (pins?.modelId === snapshot.modelId && pins.revision === snapshot.revision) onPins({ ...pins, second: pick })
  }
  const unavailable = pendingWords ?? (pins && !sameModel ? 'The model or branch changed. Pin both ends again.'
    : lost ? 'A pinned end is no longer available. Pin both ends again.'
    : pins && !readyAtPin ? 'The saved revision changed. Pin both ends again.'
    : answer?.kind === 'unavailable' ? WHY[answer.reason]
    : !pins && picked?.kind === 'unavailable' ? WHY[picked.reason] : null)

  if (!selectedRunId && !pins) return null
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2 rounded-(--mutiny-radius) border border-(--mutiny-border) p-2 text-sm" data-testid="run-end-measurement">
      <h3 id={titleId} className="font-medium">Measure between run ends in 3D</h3>
      <p className="text-xs text-(--mutiny-muted)">Pin a centreline end on each run. This reads the straight distance, not surface clearance or routed length.</p>
      {selectedRunId && (
        <Field>
          <Label htmlFor={endId}>End of the selected run</Label>
          <NativeSelect id={endId} value={end} onChange={(event) => setEnd(event.target.value === 'end' ? 'end' : 'start')}>
            <option value="start">Start</option>
            <option value="end">End</option>
          </NativeSelect>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!canPick} onClick={() => pin('first')}>Pin first end</Button>
            <Button type="button" variant="outline" size="sm" disabled={!canPick || !readyAtPin} onClick={() => pin('second')}>Pin second end</Button>
          </div>
        </Field>
      )}
      {pins && sameModel && (
        <div className="break-all text-xs text-(--mutiny-muted)">
          <p>First: {anchorText(pins.first)}</p>
          {pins.second ? <p>Second: {anchorText(pins.second)}</p> : <p>Select the next run and pin its end.</p>}
        </div>
      )}
      {unavailable && <p role="status">Measurement unavailable. {unavailable}</p>}
      {!unavailable && answer?.kind === 'measured' && saved && (
        <dl role="status" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
          <dt>3D distance</dt><dd className="font-medium">{lengthText(to(answer.distance, 'mm'), unitSystemOf(saved))}</dd>
          <dt>In plan</dt><dd>{lengthText(to(answer.inPlan, 'mm'), unitSystemOf(saved))}</dd>
          <dt>Elevation difference</dt><dd>{lengthText(to(answer.elevationDifference, 'mm'), unitSystemOf(saved))}</dd>
          <dt>Saved revision</dt><dd>{pins?.revision}</dd>
        </dl>
      )}
      {pins && <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => onPins(null)}>Clear measurement</Button>}
    </section>
  )
}
