'use client'

import { useEffect, useId, useState } from 'react'
import { lengthText, unitSystemOf, wallLength, type ModelState, type UnitSystem, type Wall } from '@permitzip/bim-kernel'
import { Alert, AlertDescription, AlertTitle, Button, Card, Field, Label, NativeSelect, Spinner } from '@permitzip/bim-ui'
import type { VersionEntry } from '../../contracts/building-model/branch-versions'
import { ask, type BranchChannel } from '../branches/useBranches'

const REWIND_LIMIT = 120
const FRAME_LIMIT = 20
type SavedEntry = Extract<VersionEntry, { kind: 'saved' }>
type Head = Pick<ModelState, 'modelId' | 'revision' | 'settings'>

export interface WallRevisionPlaybackProps {
  readonly modelId: string
  readonly wallId: string
  readonly entries: readonly VersionEntry[]
  readonly channel: BranchChannel | null
  readonly connected: boolean
  readonly historySupported: boolean
  readonly confirmedHead: (channel: BranchChannel) => Head | null
}

type FrameValue =
  | { readonly kind: 'present'; readonly wall: Wall; readonly units: UnitSystem }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unavailable'; readonly reason: string }

type Answer = {
  readonly channel: NonNullable<WallRevisionPlaybackProps['channel']>
  readonly modelId: string
  readonly wallId: string
  readonly frame: SavedEntry
  readonly attempt: number
  readonly value: FrameValue
}

function availableFrames(entries: readonly VersionEntry[], modelId: string): SavedEntry[] {
  const frames: SavedEntry[] = []
  for (const entry of entries) {
    if (entry.kind !== 'saved' || entry.version.modelId !== modelId || entry.version.revision !== entry.revision ||
        !Number.isSafeInteger(entry.revision) || entry.revision < 0) continue
    // The existing Versions list is newest first. Show one frame per revision.
    if (!frames.some((v) => v.revision === entry.revision)) frames.push(entry)
    if (frames.length === FRAME_LIMIT) break
  }
  return frames
}

async function readFrame(props: Pick<WallRevisionPlaybackProps, 'modelId' | 'wallId' | 'confirmedHead'>, channel: Answer['channel'], frame: SavedEntry): Promise<FrameValue> {
  const head = props.confirmedHead(channel)
  if (!head || head.modelId !== props.modelId) return { kind: 'unavailable', reason: 'Connect to this exact model before reading its history.' }
  if (head.revision - frame.revision > REWIND_LIMIT) {
    return { kind: 'unavailable', reason: `Playback reads the last ${REWIND_LIMIT} revisions. This saved version is older.` }
  }
  if (frame.revision > head.revision) return { kind: 'unavailable', reason: 'This saved version is newer than the confirmed model. Wait for the model to catch up.' }
  const got = await ask(channel, { type: 'state_at', revision: frame.revision, ids: [props.wallId] }, 'state_at_result')
  if (props.confirmedHead(channel)?.modelId !== props.modelId) return { kind: 'unavailable', reason: 'Connect to this exact model before reading its history.' }
  if (got.revision !== frame.revision || !Object.hasOwn(got.elements, props.wallId)) {
    return { kind: 'unavailable', reason: "The model server didn't return the requested wall and revision." }
  }
  const row = got.elements[props.wallId]
  if (row === null) return { kind: 'absent' }
  if (row?.kind !== 'wall' || row.id !== props.wallId ||
      ![row.start?.x, row.start?.y, row.end?.x, row.end?.y, row.thickness].every(Number.isFinite) || !Number.isFinite(wallLength(row))) {
    return { kind: 'unavailable', reason: "The saved record isn't a readable native wall." }
  }
  return { kind: 'present', wall: row, units: unitSystemOf(head) }
}

/** Read one historical wall record without changing the displayed or saved model. */
export function WallRevisionPlayback({ modelId, wallId, entries, channel, connected, historySupported, confirmedHead }: WallRevisionPlaybackProps) {
  const selectId = useId()
  const [picked, setPicked] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const frames = availableFrames(entries, modelId)
  const index = frames.findIndex((entry) => entry.key === picked)
  const frame = frames[index]

  useEffect(() => {
    if (!channel || !connected || !historySupported || !frame) return
    let active = true
    const accept = (value: FrameValue) => {
      if (active) setAnswer({ channel, modelId, wallId, frame, attempt, value })
    }
    void readFrame({ modelId, wallId, confirmedHead }, channel, frame).then(
      accept,
      (error: unknown) => accept({ kind: 'unavailable', reason: error instanceof Error ? error.message : "Couldn't read this saved revision." }),
    )
    return () => { active = false }
  }, [channel, connected, historySupported, frame, modelId, wallId, confirmedHead, attempt])

  const shown = answer?.channel === channel && answer.modelId === modelId && answer.wallId === wallId &&
    answer.frame === frame && answer.attempt === attempt ? answer.value : null
  const blocked = !connected || !channel ? 'Connect to the model server to read saved revisions.'
    : !historySupported ? "This model server doesn't support revision history reads."
      : frames.length === 0 ? 'There are no named saved versions of this model to play back.' : null
  const pending = frame !== undefined && shown === null

  return (
    <Card aria-label="Saved wall playback" className="gap-2 p-3">
      <h3 className="text-sm font-medium">Saved wall playback</h3>
      <p className="text-xs text-(--mutiny-muted)">Read the selected wall&apos;s saved plan centreline. Playback doesn&apos;t change the current model or restore a version.</p>
      <p className="break-all text-xs text-(--mutiny-muted)">Model {modelId} · Wall {wallId}</p>
      {blocked ? <p role="status" className="text-sm">{blocked}</p> : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <Field className="min-w-40 flex-1">
              <Label htmlFor={selectId}>Saved revision</Label>
              <NativeSelect id={selectId} value={frame?.key ?? ''} disabled={pending} onChange={(e) => setPicked(e.target.value || null)}>
                <option value="">Choose a saved version</option>
                {frames.map((entry) => <option key={entry.key} value={entry.key}>Rev {entry.revision} · {entry.label}</option>)}
              </NativeSelect>
            </Field>
            <Button type="button" variant="outline" size="sm" disabled={pending || index < 0 || !frames[index + 1]} onClick={() => setPicked(frames[index + 1]?.key ?? null)}>Older</Button>
            <Button type="button" variant="outline" size="sm" disabled={pending || index <= 0} onClick={() => setPicked(frames[index - 1]?.key ?? null)}>Newer</Button>
          </div>
          {pending ? <p role="status" className="flex items-center gap-2 text-sm"><Spinner aria-hidden /> Reading revision {frame.revision}…</p> : null}
          {shown?.kind === 'unavailable' ? (
            <Alert>
              <AlertTitle>Revision {frame?.revision} unavailable</AlertTitle>
              <AlertDescription>
                <p>{shown.reason}</p>
                <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {shown?.kind === 'absent' ? <p role="status" className="text-sm">The wall was not present at saved revision {frame?.revision}.</p> : null}
          {shown?.kind === 'present' ? <FrameFacts revision={frame?.revision} wall={shown.wall} units={shown.units} /> : null}
        </>
      )}
    </Card>
  )
}

function FrameFacts({ revision, wall, units }: { readonly revision: number | undefined; readonly wall: Wall; readonly units: UnitSystem }) {
  const displayPoint = (point: Wall['start']) => `X ${lengthText(point.x, units)}, Y ${lengthText(point.y, units)}`
  return (
    <div role="status" className="text-sm">
      <p className="font-medium">Saved revision {revision}</p>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        <div><dt className="text-(--mutiny-muted)">Start in model coordinates</dt><dd>{displayPoint(wall.start)}</dd></div>
        <div><dt className="text-(--mutiny-muted)">End in model coordinates</dt><dd>{displayPoint(wall.end)}</dd></div>
        <div><dt className="text-(--mutiny-muted)">Centreline length</dt><dd>{lengthText(wallLength(wall), units)}</dd></div>
        <div><dt className="text-(--mutiny-muted)">Thickness</dt><dd>{lengthText(wall.thickness, units)}</dd></div>
      </dl>
    </div>
  )
}
