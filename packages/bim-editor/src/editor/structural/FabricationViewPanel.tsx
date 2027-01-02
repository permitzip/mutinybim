'use client'

import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { NativeSelect } from '@permitzip/bim-ui'
import type { FabricationJob, FabricationSolid, FabricationSolids } from '@permitzip/bim-pack-structural'
import type { DerivedKind } from '@permitzip/bim-viewer-3d'
import { Alert, AlertDescription } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Separator } from '../../ui/separator'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import type { FabricationMode } from './use-fabrication-view'

const KINDS: readonly { readonly kind: DerivedKind; readonly label: string; readonly one: string; readonly many: string }[] = [
  { kind: 'member', label: 'Members', one: 'member', many: 'members' },
  { kind: 'plate', label: 'Plates', one: 'plate or angle', many: 'plates and angles' },
  { kind: 'bolt', label: 'Bolts', one: 'bolt', many: 'bolts' },
  { kind: 'anchor rod', label: 'Rods', one: 'anchor rod', many: 'anchor rods' },
  { kind: 'weld', label: 'Welds', one: 'weld', many: 'welds' },
]
const MODES: readonly { readonly mode: FabricationMode; readonly label: string }[] = [
  { mode: 'design', label: 'Design' },
  { mode: 'fabrication', label: 'Fabrication' },
  { mode: 'combined', label: 'Combined' },
]
const isMode = (v: string): v is FabricationMode => MODES.some((m) => m.mode === v)
/** Long lists keep to their first few lines, and say how many more there are. */
const LISTED = 6

function Reasons({ title, rows, onSelect }: { readonly title: string; readonly rows: readonly { readonly id: string; readonly name: string; readonly why: string; readonly members: readonly string[] }[]; readonly onSelect?: ((ids: readonly string[]) => void) | undefined }): ReactNode {
  if (!rows.length) return null
  return (
    <section className="flex flex-col gap-1" aria-label={title}>
      <h4 className="text-xs font-medium">{title}</h4>
      <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
        {rows.slice(0, LISTED).map((r) => (
          <li key={r.id}>
            {onSelect && r.members.length ? <Button type="button" size="sm" variant="link" className="h-auto p-0 text-xs text-foreground underline" onClick={() => onSelect(r.members)}>{r.name}</Button> : <span className="text-foreground">{r.name}</span>}
            {`: ${r.why}`}
          </li>
        ))}
        {rows.length > LISTED && <li>{`And ${rows.length - LISTED} more.`}</li>}
      </ul>
    </section>
  )
}

/** Which steel the 3D view shows, and what of the job cannot be shown. */
export function FabricationViewPanel({ jobs, jobId, onJob, mode, onMode, hidden, onHidden, made, onSelect, onZoom, onClose }: {
  readonly jobs: readonly FabricationJob[]; readonly jobId: string; readonly onJob: (id: string) => void
  readonly mode: FabricationMode; readonly onMode: (mode: FabricationMode) => void
  readonly hidden: ReadonlySet<DerivedKind>; readonly onHidden: (hidden: ReadonlySet<DerivedKind>) => void
  /** Null while it is worked out. */
  readonly made: FabricationSolids | { readonly problems: readonly string[] } | null
  readonly onSelect?: ((ids: readonly string[]) => void) | undefined; readonly onZoom: () => void; readonly onClose: () => void
}): ReactNode {
  const solids = made && !('problems' in made) ? made : null
  const counts = KINDS.flatMap(({ kind, one, many }) => { const n = solids?.solids.filter((s) => s.kind === kind).length ?? 0; return n ? [`${n} ${n === 1 ? one : many}`] : [] })
  const outdated = solids?.issue?.outdated ?? []
  return (
    <div className="absolute bottom-3 left-3 z-20 flex max-h-[60%] w-80 flex-col gap-3 overflow-y-auto rounded-lg border bg-background/95 p-3 text-sm shadow-md" role="region" aria-label="Fabrication view" data-testid="fabrication-view">
      <div className="flex items-center gap-2">
        <h3 className="font-medium">Fabrication view</h3>
        <Button type="button" size="icon" variant="ghost" className="ml-auto size-6" aria-label="Close the fabrication view" onClick={onClose}><X className="size-4" /></Button>
      </div>
      {jobs.length > 1 ? (
        <NativeSelect aria-label="Job" value={jobId} onChange={(e) => onJob(e.target.value)}>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.job}</option>)}
        </NativeSelect>
      ) : <p className="text-muted-foreground">{jobs[0]?.job}</p>}
      <Badge variant="destructive" className="self-start whitespace-nowrap">NOT FOR FABRICATION</Badge>
      <ToggleGroup type="single" variant="outline" size="sm" className="justify-start" value={mode} aria-label="Steel shown" onValueChange={(v) => { if (isMode(v)) onMode(v) }}>
        {MODES.map((m) => <ToggleGroupItem key={m.mode} value={m.mode}>{m.label}</ToggleGroupItem>)}
      </ToggleGroup>
      {mode !== 'design' && (
        <ToggleGroup type="multiple" variant="outline" size="sm" className="flex-wrap justify-start" value={KINDS.filter((k) => !hidden.has(k.kind)).map((k) => k.kind)} aria-label="Parts shown" onValueChange={(on) => onHidden(new Set(KINDS.filter((k) => !on.includes(k.kind)).map((k) => k.kind)))}>
          {KINDS.map((k) => <ToggleGroupItem key={k.kind} value={k.kind}>{k.label}</ToggleGroupItem>)}
        </ToggleGroup>
      )}
      {mode === 'design' ? <p className="text-xs text-muted-foreground">The steel as the model has it.</p> : !made ? <p role="status" className="text-xs text-muted-foreground">Working out the steel from the model…</p> : null}
      {made && 'problems' in made && <Alert variant="destructive" role="alert"><AlertDescription>{`Nothing is shown for this job. ${made.problems.slice(0, LISTED).join('. ')}.`}</AlertDescription></Alert>}
      {solids && (
        <>
          <p role="status" className="text-xs" data-testid="fabrication-counts">{counts.length ? `${counts.join(', ')}.` : 'No piece of this job is ready.'}{solids.complete ? '' : ' This job is not complete.'}</p>
          <p className="text-xs text-muted-foreground" data-testid="fabrication-issue">
            {!solids.issue ? 'No files of this job were given out from this model.' : outdated.length ? `Revision ${solids.issue.revision} was given out. The drawings and machine files of ${outdated.length} ${outdated.length === 1 ? 'member are' : 'members are'} out of date.` : `As given out in revision ${solids.issue.revision}.`}
          </p>
          <Reasons title="Changed since that issue" onSelect={onSelect} rows={outdated.map((id) => ({ id, name: id, why: solids.solids.some((s) => s.id === id) ? 'no longer the steel its drawing shows' : 'no longer in the job or not ready', members: solids.solids.some((s) => s.id === id) ? [id] : [] }))} />
          <Reasons title="Not ready" onSelect={onSelect} rows={solids.open.map((o) => ({ id: o.id, name: o.id, why: o.reasons.join('. '), members: o.members }))} />
          <Reasons title="Shown as designed only" onSelect={onSelect} rows={solids.withheld.map((w) => ({ id: w.id, name: w.name, why: w.reasons.join('. '), members: [w.id] }))} />
          <Button type="button" size="sm" variant="outline" className="self-start" onClick={onZoom}>Zoom to this steel</Button>
        </>
      )}
    </div>
  )
}

/** The part under the last click, and every other part made for the same member. */
export function FabricationPartPanel({ part, parts, onPart, onZoom }: { readonly part: FabricationSolid; readonly parts: readonly FabricationSolid[]; readonly onPart: (id: string) => void; readonly onZoom: () => void }): ReactNode {
  return (
    <section className="flex min-w-0 flex-col gap-3 p-3" aria-label="Fabrication part" data-testid="fabrication-part">
      <Separator />
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 truncate text-sm font-medium">{part.title}</h3>
        <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={onZoom}>Zoom to part</Button>
      </div>
      <NativeSelect aria-label="Parts of this member" value={part.id} onChange={(e) => onPart(e.target.value)}>
        {KINDS.map(({ kind, label }) => {
          const own = parts.filter((p) => p.kind === kind)
          return own.length ? <optgroup key={kind} label={label}>{own.map((p) => <option key={p.id} value={p.id}>{`${p.mark ? `${p.mark}, ` : ''}${p.title}, ${p.id}`}</option>)}</optgroup> : null
        })}
      </NativeSelect>
      {part.facts.map((group) => (
        <div key={group.title} className="flex flex-col gap-1">
          <h4 className="text-xs font-medium text-muted-foreground">{group.title}</h4>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            {group.rows.map((r) => (
              <div key={r.label} className="contents"><dt className="text-muted-foreground">{r.label}</dt><dd className="break-words text-right">{r.value}</dd></div>
            ))}
          </dl>
        </div>
      ))}
    </section>
  )
}
