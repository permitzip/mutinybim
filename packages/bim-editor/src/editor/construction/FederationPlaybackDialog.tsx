'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  buildFederationFrame, isFederationDate, prepareFederationMilestone, readFederationMilestone, sha256HexOf,
  type FederationFrame, type FederationFrameMode, type FederationMilestone,
} from '@permitzip/bim-kernel'
import {
  Alert, AlertDescription, Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  Field, Input, Label, NativeSelect,
} from '@permitzip/bim-ui'
import { usePortalContainer } from '../../ui/overlay-boundary'
import { initPartGeometry } from '../../contracts/bim/part-geometry'
import { FederationViewport } from './FederationViewport'
import { federationPlaybackDates, readPlaybackSnapshot, selectPlaybackFrame } from './federation-playback'

const MiB = 1024 * 1024
const FILE_LIMIT = 48 * MiB
const TOTAL_LIMIT = 128 * MiB
const MEMBER_LIMIT = 1500
const geometryLabel = {
  included: 'Visible',
  'outside-date-filter': 'Outside this date filter',
  'source-unavailable': 'Source unavailable',
  'no-3d-geometry': 'No 3D geometry',
} as const
const plannedLabel = {
  'not-scheduled': 'No plan', 'planned-not-started': 'Not due', 'planned-in-progress': 'In progress', 'planned-complete': 'Due by date',
} as const
const observedLabel = {
  'not-observed': 'No observation', 'not-started': 'Not started', 'in-progress': 'In progress', complete: 'Complete',
} as const

interface Prepared {
  readonly milestone: FederationMilestone
  readonly frame: FederationFrame
}

export function FederationPlaybackDialog({ onClose }: { readonly onClose: () => void }) {
  const portal = usePortalContainer()
  const [milestones, setMilestones] = useState<readonly FederationMilestone[]>([])
  const [snapshots, setSnapshots] = useState<ReadonlyMap<string, Uint8Array>>(new Map())
  const [activeId, setActiveId] = useState('')
  const [day, setDay] = useState('')
  const [mode, setMode] = useState<FederationFrameMode>('coordination')
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const [busy, setBusy] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState<string | null>(null)
  const [rowPage, setRowPage] = useState(0)
  const candidate = milestones.find((milestone) => milestone.sha256 === activeId)
  const dates = useMemo(() => prepared ? federationPlaybackDates(prepared.milestone) : [], [prepared])
  const next = dates.find((item) => item > day)
  const previous = dates.findLast((item) => item < day)
  const isDay = isFederationDate(day)
  const view = useMemo(() => prepared && isDay
    ? selectPlaybackFrame(prepared.frame, prepared.milestone, day, mode) : null, [prepared, day, isDay, mode])

  useEffect(() => {
    if (!playing || !next) return
    const timer = window.setTimeout(() => {
      setDay(next)
      if (next === dates[dates.length - 1]) setPlaying(false)
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [playing, next, dates])

  const report = (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure))
  const reset = () => {
    setPrepared(null)
    setPlaying(false)
    setRowPage(0)
    setUnavailable(null)
  }

  async function loadMilestones(files: readonly File[]) {
    setBusy(true)
    setError(null)
    try {
      if (files.length > 16) throw new Error('Review at most 16 milestones at once.')
      const byId = new Map(milestones.map((item) => [item.sha256, item]))
      for (const file of files) {
        if (file.size > 4 * MiB) throw new Error('A milestone receipt must be 4 MB or smaller.')
        const milestone = readFederationMilestone(JSON.parse(await file.text()))
        if (milestone.plan.members.length > MEMBER_LIMIT) throw new Error('The local playback preview supports 1,500 members per milestone. Use mutiny coordinate frame for a larger frame.')
        byId.set(milestone.sha256, milestone)
      }
      if (byId.size > 16) throw new Error('Review at most 16 milestones at once.')
      const all = [...byId.values()].sort((a, b) => a.plan.reviewedOn.localeCompare(b.plan.reviewedOn) || a.plan.milestoneId.localeCompare(b.plan.milestoneId))
      const parents = new Set(all.map((item) => item.previousSha256))
      const newest = all.findLast((item) => !parents.has(item.sha256))
      if (!newest) return
      if (all.some((item) => item.plan.projectId !== newest.plan.projectId || item.plan.frameId !== newest.plan.frameId)) {
        throw new Error('Choose a single project and coordinate frame for this playback session.')
      }
      for (const item of all) {
        const parent = item.previousSha256 ? byId.get(item.previousSha256) : undefined
        if (parent) prepareFederationMilestone(item.plan, parent)
      }
      reset()
      setMilestones(all)
      setActiveId(newest.sha256)
      setDay(newest.plan.reviewedOn)
    } catch (failure) {
      report(failure)
    } finally { setBusy(false) }
  }

  async function loadSnapshots(files: readonly File[]) {
    setBusy(true)
    setError(null)
    try {
      const known = new Set(milestones.flatMap((item) => item.plan.sources.map((source) => source.contentSha256)))
      const byDigest = new Map(snapshots)
      if (files.length > 32) throw new Error('Choose at most 32 source snapshots at once.')
      let total = [...byDigest.values()].reduce((sum, bytes) => sum + bytes.length, 0)
      for (const file of files) {
        if (file.size > FILE_LIMIT) throw new Error('A source snapshot must be 48 MB or smaller for local playback.')
        const bytes = new Uint8Array(await file.arrayBuffer())
        const digest = sha256HexOf(bytes)
        if (!known.has(digest)) throw new Error(`${file.name} does not match any loaded milestone source. Select the original saved revision.`)
        if (byDigest.has(digest)) continue
        total += bytes.length
        if (total > TOTAL_LIMIT) throw new Error('The selected source snapshots exceed the 128 MB budget for local playback.')
        byDigest.set(digest, bytes)
      }
      reset()
      setSnapshots(byDigest)
    } catch (failure) {
      report(failure)
    } finally { setBusy(false) }
  }

  async function prepare(milestone: FederationMilestone) {
    setBusy(true)
    setError(null)
    reset()
    try {
      await initPartGeometry()
      const frame = buildFederationFrame(milestone, milestone.plan.reviewedOn, 'coordination', {
        bytesFor: (source) => snapshots.get(source.contentSha256),
        modelFrom: readPlaybackSnapshot,
      })
      setPrepared({ milestone, frame })
    } catch (failure) {
      report(failure)
    } finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent container={portal} className="sm:max-w-4xl" data-testid="federation-playback">
        <DialogHeader>
          <DialogTitle>Coordination playback</DialogTitle>
          <DialogDescription>Review a saved milestone with its pinned native model files. Files stay in this browser session. Viewing a milestone does not edit or issue it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 md:grid-cols-2">
          <Field>
            <Label htmlFor="federation-receipts">Milestone receipts</Label>
            <Input id="federation-receipts" type="file" accept=".json,application/json" multiple disabled={busy}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? [])
                event.currentTarget.value = ''
                if (files.length) void loadMilestones(files)
              }} />
          </Field>
          <Field>
            <Label htmlFor="federation-snapshots">Pinned model snapshots</Label>
            <Input id="federation-snapshots" type="file" accept=".json,application/json" multiple disabled={busy || !candidate}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? [])
                event.currentTarget.value = ''
                if (files.length) void loadSnapshots(files)
              }} />
          </Field>
        </div>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {candidate && <>
          <div className="flex flex-wrap items-end gap-3">
            <Field className="min-w-0 flex-1">
              <Label htmlFor="federation-selection">Milestone</Label>
              <NativeSelect id="federation-selection" value={activeId} disabled={busy} onChange={(event) => {
                const { value } = event.target
                reset()
                setError(null)
                setActiveId(value)
                const match = milestones.find((item) => item.sha256 === value)
                if (match) setDay(match.plan.reviewedOn)
              }}>
                {milestones.map((item) => <option key={item.sha256} value={item.sha256}>{item.plan.milestoneId} · {item.plan.reviewedOn} · {item.sha256.slice(0, 8)}</option>)}
              </NativeSelect>
            </Field>
            <Button disabled={busy} onClick={() => void prepare(candidate)}>{busy ? 'Reading…' : 'Prepare local view'}</Button>
          </div>
          <div className="space-y-1">
            <p className="break-all text-xs text-(--mutiny-muted)">Frame {candidate.plan.frameId} · Receipt {candidate.sha256}</p>
            {candidate.previousSha256 && <p className="break-all text-xs text-(--mutiny-muted)">Previous receipt {candidate.previousSha256}{milestones.some((item) => item.sha256 === candidate.previousSha256) ? ' · loaded' : ' · not loaded'}</p>}
            <ul className="flex flex-wrap gap-2" aria-label="Pinned source coverage">
              {candidate.plan.sources.map((source) =>
                <li key={source.id}><Badge variant="outline" title={source.contentSha256}>
                  {source.discipline} · {source.id} · revision {source.revision} · {snapshots.has(source.contentSha256) ? 'exact bytes loaded' : 'missing'}
                </Badge></li>)}
            </ul>
          </div>
        </>}
        {prepared && <>
          <div className="flex flex-wrap items-end gap-3">
            <Field>
              <Label htmlFor="federation-day">As of</Label>
              <Input id="federation-day" type="date" value={day} onChange={(event) => { setPlaying(false); setDay(event.target.value) }} />
            </Field>
            <Field>
              <Label htmlFor="federation-mode">Show</Label>
              <NativeSelect id="federation-mode" value={mode} onChange={(event) => {
                const { value } = event.target
                if (value === 'coordination' || value === 'planned' || value === 'observed') setMode(value)
              }}>
                <option value="coordination">All coordinated geometry</option>
                <option value="planned">Planned by this date</option>
                <option value="observed">Observed by this date</option>
              </NativeSelect>
            </Field>
            <Button variant="outline" disabled={!previous} onClick={() => { if (previous) { setPlaying(false); setDay(previous) } }}>Previous date</Button>
            <Button variant="outline" disabled={!next} onClick={() => { if (next) { setPlaying(false); setDay(next) } }}>Next date</Button>
            <Button variant="outline" disabled={!playing && !next} onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play dates'}</Button>
          </div>
          <p className="text-xs text-(--mutiny-muted)">Planned activity is not a site observation. No observation means actual progress is unknown.</p>
          {view && prepared.frame.scene.nodes.length > 0 &&
            <FederationViewport frame={prepared.frame} visible={view.nodeIds} onUnavailable={setUnavailable} />}
          {unavailable && <Alert><AlertDescription>{unavailable}</AlertDescription></Alert>}
          {view && <p aria-live="polite" className="text-sm">{view.nodeIds.size} visible {view.nodeIds.size === 1 ? 'mesh' : 'meshes'} on {day}</p>}
          {prepared.frame.scene.warnings.length > 0 &&
            <Alert><AlertDescription>{prepared.frame.scene.warnings[0]} {prepared.frame.scene.warnings.length > 1 && `+${prepared.frame.scene.warnings.length - 1} more. See the table for each member's coverage.`}</AlertDescription></Alert>}
          {view && <>
            <div className="max-h-60 overflow-auto">
              <table className="w-full border-separate text-left text-xs" aria-label="Coordination member progress">
                <thead><tr>{['Member', 'Source status', 'Planned', 'Observed', '3D coverage'].map((title) => <th key={title} scope="col" className="p-1">{title}</th>)}</tr></thead>
                <tbody>{view.rows.slice(rowPage * 40, rowPage * 40 + 40).map((row) =>
                  <tr key={row.member.id}>
                    <th scope="row" className="p-1 font-medium">{row.member.id} <span className="font-normal text-(--mutiny-muted)">· {row.member.sourceId}</span></th>
                    <td className="p-1" title={row.member.reviewRef}>{row.member.state}</td>
                    <td className="p-1">{plannedLabel[row.planned]}</td>
                    <td className="p-1">{observedLabel[row.observed]}{row.evidence && <span className="block text-(--mutiny-muted)">{row.evidence.date} · {row.evidence.evidenceRef}</span>}</td>
                    <td className="p-1">{geometryLabel[row.geometry]}</td>
                  </tr>)}</tbody>
              </table>
            </div>
            {view.rows.length > 40 && <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={rowPage === 0} onClick={() => setRowPage(rowPage - 1)}>Previous members</Button>
              <Button variant="outline" size="sm" disabled={(rowPage + 1) * 40 >= view.rows.length} onClick={() => setRowPage(rowPage + 1)}>Next members</Button>
            </div>}
          </>}
        </>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
