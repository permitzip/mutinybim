'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Crosshair, GitBranch, RefreshCw, X } from 'lucide-react'
import { dependencyReviewRequest, type DependencyReviewItem, type DependencySource, type DependencyViewItem } from '@permitzip/bim-kernel'
import { Badge, Button, Label, Spinner, Textarea } from '@permitzip/bim-ui'
import { ActorLabel, DeltaPill, formatFieldLabel, formatRelativeTime, summarizeBaseline } from './coordination-parts'

const OUTCOME_BADGE = { confirmed: 'Decision confirmed', rejected: 'Proposal rejected', superseded: 'Decision replaced' } as const

/** What a dependency's state is called, on its card and in the attention list. */
export function dependencyBadge(dep: DependencyViewItem): string {
  if (dep.status === 'holds') return 'Holds'
  if (dep.status === 'untracked') return 'Not tracked'
  if (dep.status === 'changed') return dep.kind === 'decision' && !dep.sources ? OUTCOME_BADGE[dep.outcome?.status ?? 'confirmed'] : (dep.sources ?? []).some((source) => source.drifts.length > 0) ? 'Changed' : 'New note'
  if (dep.sourceRedacted) return 'On a branch you can’t open'
  if (dep.closedBaselineLines && dep.closedBaselineLines.length > 0) return 'Source branch closed'
  return (dep.sources ?? []).some((source) => source.unread) ? 'Couldn’t check' : 'Can’t be checked'
}

export const dependencyCardId = (id: string): string => `coordination-dep-${id}`

/** Changes only when what the person is deciding on changes, never for unrelated edits. */
const decidedOn = (dep: DependencyViewItem): string =>
  JSON.stringify([dep.status, dep.assumption, dep.targetLine, dep.outcome, dep.baseline, dep.recoveryBaseline, dep.recoveryPresence, (dep.sources ?? []).map((source) => [source.line, source.drifts, source.liveBaseline, source.livePresence, source.notes, source.unread])])

interface OpenReview {
  /** The dependency as it was when the person opened the review. */
  readonly shown: DependencyViewItem
  readonly item: DependencyReviewItem
  readonly from?: DependencySource
}

export function DependencyCard({
  dep,
  here,
  canEdit,
  onSelectElements,
  onSave,
  onReadBranch,
  onRemove,
}: {
  readonly dep: DependencyViewItem
  readonly here: { readonly id: string; readonly name: string }
  readonly canEdit: boolean
  readonly onSelectElements: (ids: readonly string[], label?: string) => void
  readonly onSave: (item: DependencyReviewItem) => Promise<void>
  readonly onReadBranch: (lineId: string) => Promise<void>
  readonly onRemove: (dep: DependencyViewItem) => Promise<void>
}) {
  const [busy, setBusy] = useState<string | null>(null)
  /** Its buttons come and go as it is reviewed, so the card holds the keyboard's place. */
  const card = useRef<HTMLDivElement>(null)
  const [review, setReview] = useState<OpenReview | null>(null)
  /** What the person has typed. It outlasts "Show the latest", and Cancel drops it. */
  const [typed, setTyped] = useState<string | null>(null)
  const assumption = typed ?? dep.assumption
  const mayChange = canEdit && (dep.canManage ?? true)
  const sources = dep.sources ?? []
  const baseline = summarizeBaseline(dep.baseline, dep.baselineFieldMeta)
  const several = (dep.elementIds?.length ?? 0) > 1
  const newer = review !== null && decidedOn(review.shown) !== decidedOn(dep)
  const closed = (dep.closedBaselineLines?.length ?? 0) > 0
  // Nothing to compare on a branch: a decision was made, or no value was ever recorded.
  // Anyone who can see the card reads what was decided and why. Only marking it read needs the right to change it.
  const plain = !dep.sourceRedacted && !closed && sources.length === 0 && (dep.status === 'changed' || dep.status === 'unverified')

  const run = async (what: string, work: () => Promise<void>, failed: string) => {
    setBusy(what)
    try {
      await work()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : failed)
    } finally {
      setBusy(null)
    }
  }
  const save = (what: string, accept: 'theirs' | 'ours', said: string, from?: string) =>
    run(
      what,
      async () => {
        const asked = dependencyReviewRequest(dep, here.id, accept, from)
        if (!asked.ok) throw new Error(asked.reason)
        await onSave(asked.item)
        card.current?.focus()
        toast.success(said)
      },
      'Could not save the review.',
    )
  const open = (from?: string) => {
    const asked = dependencyReviewRequest(dep, here.id, 'theirs', from)
    if (!asked.ok) {
      toast.error(asked.reason)
      return
    }
    setReview({ shown: dep, item: asked.item, ...(asked.source ? { from: asked.source } : {}) })
  }
  const cancel = () => {
    setReview(null)
    setTyped(null)
    card.current?.focus()
  }
  const saveReview = () => {
    if (!review || newer || !assumption.trim()) return
    void run(
      'review',
      async () => {
        await onSave({ ...review.item, assumption: assumption.trim() })
        cancel()
        toast.success(review.from ? `Now based on ${review.from.lineName}.` : `Now based on ${here.name}.`)
      },
      'Could not save the review.',
    )
  }

  return (
    <div ref={card} id={dependencyCardId(dep.id)} tabIndex={-1} role="group" aria-label={dep.assumption} className="flex flex-col gap-2 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-3 outline-none focus-visible:ring-2 focus-visible:ring-(--mutiny-focus-ring)" data-testid="coordination-dependency-card" data-dep-status={dep.status}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={dep.status === 'changed' ? 'destructive' : dep.status === 'holds' ? 'secondary' : 'outline'}>{dependencyBadge(dep)}</Badge>
          {dep.origin === 'auto' ? <Badge variant="outline">Added automatically</Badge> : null}
        </div>
        <span className="text-xs text-(--mutiny-muted)">{formatRelativeTime(dep.updatedAt)}</span>
      </div>
      <p className="text-sm text-(--mutiny-text) [overflow-wrap:anywhere]">{dep.assumption}</p>
      {baseline.length > 0 ? (
        <p className="text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]" data-testid="coordination-dep-baseline">
          Based on {baseline.join(' · ')}
        </p>
      ) : dep.fields && dep.fields.length > 0 ? (
        <p className="text-xs text-(--mutiny-muted)">Watching {dep.fields.map(formatFieldLabel).join(', ')}</p>
      ) : null}
      {dep.sourceRedacted ? <p className="text-xs text-(--mutiny-muted)">Its values come from a branch you can’t open. Ask for access to check it.</p> : null}

      {sources.map((source) => {
        const changed = source.drifts.length > 0
        return (
          <div key={source.line} className="flex flex-col gap-1.5 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) p-2 text-xs" data-testid="coordination-dep-source" data-line={source.line}>
            <span className="flex items-center gap-1 font-medium text-(--mutiny-text) [overflow-wrap:anywhere]">
              <GitBranch className="size-3 shrink-0" aria-hidden />
              {source.lineName}
            </span>
            {changed ? (
              <div className="flex flex-wrap gap-1.5">
                {source.drifts.map((drift) => (
                  <DeltaPill key={`${drift.elementId ?? ''}:${drift.field}`} delta={drift} showElement={several} />
                ))}
              </div>
            ) : null}
            {source.notes?.map((note) => (
              <p key={note.seq} className="text-(--mutiny-text) [overflow-wrap:anywhere]">
                “{note.summary}” <span className="text-(--mutiny-muted)">{note.actor.personName ?? note.actor.name}</span>
                {note.note ? <span className="block whitespace-pre-line">{note.note}</span> : null}
              </p>
            ))}
            {source.unread ? (
              <div className="flex items-center justify-between gap-2 text-(--mutiny-muted)">
                <span>This branch couldn’t be read just now.</span>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy !== null} data-testid="coordination-dep-read" onClick={() => void run(source.line, () => onReadBranch(source.line), 'Could not read the branch.')}>
                  {busy === source.line ? <Spinner /> : <RefreshCw className="size-3.5" aria-hidden />}
                  Try again
                </Button>
              </div>
            ) : mayChange && !review ? (
              <div className="flex flex-wrap items-center gap-1">
                {changed ? (
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy !== null} data-testid="coordination-dep-adopt" onClick={() => open(source.line)}>
                    <Check className="size-3.5" aria-hidden />
                    {source.drifts.length === 1 ? 'Use this value' : 'Use these values'}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  disabled={busy !== null}
                  data-testid={changed ? 'coordination-dep-keep' : 'coordination-dep-read-note'}
                  onClick={() => void save(source.line, 'ours', changed ? `Kept as is. You’ll hear if ${source.lineName} changes it again.` : 'Marked read.', source.line)}
                >
                  {busy === source.line ? <Spinner /> : null}
                  {changed ? 'Keep as is' : 'Mark read'}
                </Button>
              </div>
            ) : null}
          </div>
        )
      })}

      {closed && !review ? (
        <div className="flex flex-col items-start gap-1.5 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) p-2 text-xs text-(--mutiny-text)">
          <span>The branch this value came from closed without merging, so it may never be built.{mayChange && sources.some((source) => !source.unread) ? ' Settle the changes above first.' : ''}</span>
          {mayChange ? (
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy !== null || sources.some((source) => !source.unread)} data-testid="coordination-dep-recover" onClick={() => open()}>
              {here.name === 'Main' ? 'Use Main’s value instead' : 'Use this branch’s value instead'}
            </Button>
          ) : null}
        </div>
      ) : null}

      {plain && !review ? (
        <div className="flex flex-col items-start gap-1.5 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) p-2 text-xs text-(--mutiny-text)">
          {dep.outcome ? (
            <div className="flex flex-col gap-0.5 [overflow-wrap:anywhere]" data-testid="coordination-dep-outcome">
              <span className="font-medium">{dep.outcome.title}</span>
              <span className={dep.outcome.status === 'confirmed' ? undefined : 'line-through'}>{dep.outcome.decision}</span>
              {dep.outcome.note ? <span>“{dep.outcome.note}”</span> : null}
              <span className="text-(--mutiny-muted)">
                {dep.outcome.status === 'confirmed' ? 'Confirmed' : dep.outcome.status === 'rejected' ? 'Rejected' : 'Replaced'}
                {dep.outcome.by ? ` by ${dep.outcome.by}` : ''} on {dep.outcome.lineName}
              </span>
            </div>
          ) : (
            <span>{dep.status === 'changed' ? 'This was decided.' : 'What this depends on isn’t on this branch or any branch you can open.'}</span>
          )}
          {mayChange ? (
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy !== null} data-testid="coordination-dep-again" onClick={() => void save('again', 'theirs', dep.status === 'changed' ? 'Marked read.' : 'Checked again.')}>
              {busy === 'again' ? <Spinner /> : null}
              {dep.status === 'changed' ? 'Mark read' : 'Check again'}
            </Button>
          ) : null}
        </div>
      ) : null}

      {review ? (
        <form
          className="flex flex-col gap-2 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) p-2.5"
          data-testid="coordination-dep-review-form"
          onSubmit={(event) => {
            event.preventDefault()
            saveReview()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && event.target instanceof HTMLTextAreaElement && !event.nativeEvent.isComposing) {
              event.preventDefault()
              saveReview()
            }
            if (event.key !== 'Escape') return
            event.stopPropagation()
            cancel()
          }}
        >
          <Label htmlFor={`coord-review-${dep.id}`} className="text-xs font-medium text-(--mutiny-text)">
            {review.from ? `Using ${review.from.lineName}’s value. What does your work assume now?` : `Using ${here.name}’s value. What does your work assume now?`}
          </Label>
          {review.from ? (
            <div className="flex flex-wrap gap-1.5" data-testid="coordination-dep-review-drifts">
              {review.from.drifts.map((drift) => (
                <DeltaPill key={`${drift.elementId ?? ''}:${drift.field}`} delta={drift} showElement={several} />
              ))}
            </div>
          ) : (
            <p className="text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]">
              {[...summarizeBaseline(review.shown.recoveryBaseline, review.shown.baselineFieldMeta, Number.POSITIVE_INFINITY), ...Object.entries(review.shown.recoveryPresence ?? {}).flatMap(([id, present]) => (present ? [] : [`${id} isn’t on ${here.name}`]))].join(' · ')}
            </p>
          )}
          <Textarea id={`coord-review-${dep.id}`} rows={2} value={assumption} autoFocus onChange={(event) => setTyped(event.currentTarget.value)} data-testid="coordination-dep-review-input" />
          {newer ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-(--mutiny-text)" role="status" data-testid="coordination-dep-review-stale">
              <span>This changed again while you were reviewing it.</span>
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setReview(null)}>
                Show the latest
              </Button>
            </div>
          ) : null}
          <div className="flex items-center gap-1.5">
            <Button type="submit" size="sm" className="h-7 px-2.5 text-xs" disabled={busy !== null || newer || !assumption.trim()} data-testid="coordination-dep-save-review">
              {busy === 'review' ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy !== null} onClick={cancel}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-1">
        <ActorLabel actor={dep.actor} />
        <div className="flex flex-wrap items-center gap-1">
          {dep.elementIds && dep.elementIds.length > 0 ? (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onSelectElements(dep.elementIds ?? [], dep.assumption)}>
              <Crosshair className="size-3.5" aria-hidden />
              Select ({dep.elementIds.length})
            </Button>
          ) : null}
          {mayChange ? (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy !== null} data-testid="coordination-dep-remove" onClick={() => void run('remove', () => onRemove(dep), 'Could not remove the dependency.')}>
              <X className="size-3.5" aria-hidden />
              Remove
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
