'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Crosshair,
  FileText,
  GitBranch,
  Link2,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import type {
  BranchRef,
  ClaimRole,
  ClaimViewItem,
  DecisionSourceKind,
  DecisionViewItem,
  RelevantChangeItem,
} from '@permitzip/bim-kernel'
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Field,
  FieldHint,
  Input,
  Label,
  NativeSelect,
  Separator,
  Spinner,
  Switch,
  Textarea,
} from '@permitzip/bim-ui'
import { ActorLabel, DeltaPill, formatRelativeTime, needsYou } from './coordination-parts'
import { DependencyCard, dependencyBadge, dependencyCardId } from './DependencyCard'
import type { useCoordinationBoard } from './useCoordination'

type TabId = 'work' | 'changes' | 'decisions'

const TAB_ORDER: readonly TabId[] = ['work', 'changes', 'decisions']

export interface AgentCoordinationDrawerProps {
  readonly board: ReturnType<typeof useCoordinationBoard>
  readonly connected: boolean
  readonly canEdit: boolean
  readonly currentBranch: BranchRef | null
  readonly branches: readonly BranchRef[]
  readonly selectedIds: readonly string[]
  readonly onSelectElements: (ids: readonly string[], label?: string) => void
  readonly onOpenBranch?: (branch: BranchRef | null) => void
  readonly onOpenRules?: () => void
  readonly onClose: () => void
}

function parseCsvTokens(raw: string): string[] | undefined {
  const items = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return items.length > 0 ? items : undefined
}

const ROLE_LABEL: Readonly<Record<ClaimRole, string>> = {
  lead: 'Lead',
  supporting: 'Supporting',
  alternative: 'Alternative',
}

const MATCH_LABEL: Readonly<Record<RelevantChangeItem['matchKind'], string>> = {
  declared_dependency: 'Declared dependency',
  auto_dependency: 'Auto dependency',
  connected_element: 'Connected element',
  claim_scope: 'Cross-discipline impact',
  handoff: 'Shared handoff',
  decision: 'Confirmed decision',
}

const SOURCE_KIND_LABEL: Readonly<Record<DecisionSourceKind, string>> = {
  document: 'Document',
  correspondence: 'Correspondence',
  meeting: 'Meeting minutes',
  submittal: 'Submittal',
  specification: 'Specification',
  code: 'Code reference',
  other: 'Reference',
}

/** How many "Needs you" items show before "Show more", so the tab below stays in reach. */
const ATTENTION_FIRST = 3

function DecisionConfirmationCard({
  decision,
  canEdit,
  defaultExpanded = false,
  onConfirm,
  onSelectElements,
}: {
  readonly decision: DecisionViewItem
  readonly canEdit: boolean
  readonly defaultExpanded?: boolean
  readonly onConfirm: (id: string, outcome: 'confirmed' | 'rejected', expectedSeq: number, note?: string, shareSource?: boolean) => Promise<string | undefined>
  readonly onSelectElements: (ids: readonly string[], label?: string) => void
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [note, setNote] = useState('')
  const [shareSource, setShareSource] = useState(false)
  const [busy, setBusy] = useState<'confirmed' | 'rejected' | null>(null)
  const noteId = useId()
  const shareId = useId()
  const formRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  // Opening the review brings Confirm and Reject into sight, however long the source is.
  useEffect(() => {
    if (expanded) formRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [expanded])

  const act = async (outcome: 'confirmed' | 'rejected') => {
    setBusy(outcome)
    try {
      const serverMessage = await onConfirm(decision.id, outcome, decision.seq, note, decision.source.restricted ? shareSource : undefined)
      toast.success(
        serverMessage ??
          (outcome === 'confirmed' ? `Confirmed decision: ${decision.title}` : `Rejected proposal: ${decision.title}`),
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Updating the decision failed.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      className="flex flex-col gap-1.5 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-2.5"
      data-testid="coordination-pending-decision"
      data-decision-id={decision.id}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !expanded) return
        e.stopPropagation()
        setExpanded(false)
        toggleRef.current?.focus()
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="default">Needs confirmation</Badge>
            {decision.questionId ? (
              <Badge variant="outline" title={decision.questionText ?? decision.questionId}>
                {decision.questionText ? 'Answers question' : `Question ${decision.questionId}`}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-medium text-(--mutiny-text) [overflow-wrap:anywhere]">{decision.title}</p>
        </div>
        <span className="shrink-0 text-xs text-(--mutiny-muted)">{formatRelativeTime(decision.proposedAt)}</span>
      </div>

      {decision.questionText ? (
        <p className="text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]">
          <span className="font-medium text-(--mutiny-text)">Question{decision.questionLineName ? ` on ${decision.questionLineName}` : ''}:</span> {decision.questionText}
        </p>
      ) : null}

      {expanded ? <p className="text-sm text-(--mutiny-text) [overflow-wrap:anywhere]">{decision.decision}</p> : null}

      <div className="flex flex-col gap-1 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) px-2 py-1 text-xs">
        <div className="flex flex-wrap items-center gap-1 font-medium text-(--mutiny-text)">
          {decision.sourceRedacted || decision.source.restricted ? <Lock className="size-3 shrink-0" aria-hidden /> : <FileText className="size-3 shrink-0" aria-hidden />}
          <span>{SOURCE_KIND_LABEL[decision.source.kind]}:</span>
          <span className="[overflow-wrap:anywhere]">{decision.source.title}</span>
          {expanded && decision.source.ref ? <span className="text-(--mutiny-muted)">({decision.source.ref})</span> : null}
        </div>
        {expanded && decision.source.excerpt ? <p className="text-(--mutiny-muted) [overflow-wrap:anywhere]">&ldquo;{decision.source.excerpt}&rdquo;</p> : null}
        {expanded && decision.sourceRedacted ? (
          <p className="text-(--mutiny-muted)">Restricted internal source details are hidden for your access level.</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <ActorLabel actor={decision.proposedBy} />
        <div className="flex flex-wrap items-center gap-1.5">
          {decision.elementIds && decision.elementIds.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => onSelectElements(decision.elementIds ?? [], decision.title)}>
              <Crosshair className="size-3.5" aria-hidden />
              Select ({decision.elementIds.length})
            </Button>
          ) : null}
          <Button
              ref={toggleRef}
              size="sm"
              variant={expanded ? 'ghost' : 'outline'}
              onClick={() => setExpanded((v) => !v)}
              data-testid="coordination-expand-decision"
            >
              {expanded ? 'Collapse' : decision.canConfirm && canEdit ? 'Review & confirm' : 'Read'}
            </Button>
        </div>
      </div>

      {decision.canConfirm && canEdit && expanded ? (
        <div ref={formRef} className="flex scroll-mb-3 flex-col gap-2 pt-1">
          <Field>
            <Label htmlFor={noteId} className="sr-only">Confirmation note (optional)</Label>
            <Input
              id={noteId}
              value={note}
              onChange={(e) => setNote(e.currentTarget.value)}
              placeholder="Optional confirmation note…"
              disabled={busy !== null}
            />
          </Field>
          {decision.source.restricted && !decision.sourceRedacted ? (
            <div className="flex items-center justify-between gap-2 text-xs text-(--mutiny-muted)">
              <Label htmlFor={shareId} className="font-normal">Share restricted source excerpt across readable branches</Label>
              <Switch id={shareId} checked={shareSource} onCheckedChange={setShareSource} disabled={busy !== null} />
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              className="flex-1"
              disabled={busy !== null}
              onClick={() => void act('confirmed')}
              data-testid="coordination-confirm-decision"
            >
              {busy === 'confirmed' ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
              Confirm
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void act('rejected')}
              data-testid="coordination-reject-decision"
            >
              {busy === 'rejected' ? <Spinner /> : <X className="size-3.5" aria-hidden />}
              Reject
            </Button>
          </div>
        </div>
      ) : !decision.canConfirm ? (
        <p className="text-xs text-(--mutiny-muted)">Waiting for {decision.proposedBy.personName ?? decision.proposedBy.name} to confirm.</p>
      ) : null}
    </div>
  )
}

function RelevantChangeCard({
  item,
  branches,
  onSelectElements,
  onOpenBranch,
  onAck,
}: {
  readonly item: RelevantChangeItem
  readonly branches: readonly BranchRef[]
  readonly onSelectElements: (ids: readonly string[], label?: string) => void
  readonly onOpenBranch?: (branch: BranchRef | null) => void
  readonly onAck?: (seq: number) => Promise<void>
}) {
  const [acking, setAcking] = useState(false)
  const sourceBranch = item.event.sourceLine === 'main' ? null : branches.find((b) => b.branchId === item.event.sourceLine)
  const canSwitch = onOpenBranch && (item.event.sourceLine === 'main' || sourceBranch !== undefined)
  const elementId = item.event.elementId

  return (
    <div
      className="flex flex-col gap-2 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-3"
      data-testid="coordination-change-card"
      data-unseen={item.unseen ? 'true' : 'false'}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={item.unseen ? 'default' : 'secondary'}>{MATCH_LABEL[item.matchKind]}</Badge>
          <Badge variant="outline">
            <GitBranch className="mr-1 size-3" aria-hidden />
            {item.sourceLineName}
            {item.event.sourceRevision > 0 ? ` · Rev ${item.event.sourceRevision}` : ''}
          </Badge>
        </div>
        <span className="text-xs text-(--mutiny-muted)">{formatRelativeTime(item.event.at)}</span>
      </div>

      <p className="text-sm font-medium text-(--mutiny-text) [overflow-wrap:anywhere]">
        {item.event.kind !== 'handoff_note' && item.event.deltas.length > 0 && item.event.elementLabel ? `${item.event.elementLabel} updated` : item.event.summary}
      </p>
      {item.event.note ? <p className="whitespace-pre-line text-sm text-(--mutiny-text) [overflow-wrap:anywhere]" data-testid="coordination-change-note">{item.event.note}</p> : null}

      {item.event.deltas.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {item.event.deltas.map((d) => (
            <DeltaPill key={`${d.field}:${String(d.next)}`} delta={d} />
          ))}
        </div>
      ) : null}

      <p className="text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]">
        <span className="font-medium text-(--mutiny-text)">Why it affects you:</span> {item.assumption ?? item.reason}
      </p>

      <div className="flex flex-col gap-1.5 pt-0.5">
        <ActorLabel actor={item.event.actor} />
        <div className="flex flex-wrap items-center gap-1">
          {elementId ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onSelectElements(item.event.connectedIds?.length && item.event.elementKind === 'part_type' ? item.event.connectedIds : [elementId], item.event.elementLabel ?? elementId)}
            >
              <Crosshair className="size-3.5" aria-hidden />
              Select
            </Button>
          ) : null}
          {canSwitch ? (
            <Button size="sm" variant="ghost" onClick={() => onOpenBranch(item.event.sourceLine === 'main' ? null : sourceBranch ?? null)}>
              Open branch
            </Button>
          ) : null}
          {item.unseen && onAck ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={acking}
              data-testid="coordination-ack-change"
              onClick={() => {
                setAcking(true)
                void onAck(item.event.seq)
                  .catch((err: unknown) => {
                    toast.error(err instanceof Error ? err.message : 'Could not mark update seen.')
                  })
                  .finally(() => {
                    setAcking(false)
                  })
              }}
            >
              {acking ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
              Mark seen
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function ClaimCard({
  claim,
  branches,
  canEdit,
  onSelectElements,
  onOpenBranch,
  onUpdateStatus,
  onRelease,
}: {
  readonly claim: ClaimViewItem
  readonly branches: readonly BranchRef[]
  readonly canEdit: boolean
  readonly onSelectElements: (ids: readonly string[], label?: string) => void
  readonly onOpenBranch?: (branch: BranchRef | null) => void
  readonly onUpdateStatus: (claim: ClaimViewItem, status: 'active' | 'paused' | 'done') => Promise<void>
  readonly onRelease: (claim: ClaimViewItem) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const targetBranch = claim.line === 'main' ? null : branches.find((b) => b.branchId === claim.line)
  const canOpenLine = !claim.onCurrentLine && onOpenBranch && (claim.line === 'main' || targetBranch !== undefined)
  const canManageClaim = canEdit && claim.onCurrentLine && (claim.canManage ?? claim.yours)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update claim.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="flex flex-col gap-2 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-3"
      data-testid="coordination-claim-card"
      data-claim-role={claim.role}
      data-claim-status={claim.status}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={claim.role === 'lead' ? 'default' : 'secondary'}>{ROLE_LABEL[claim.role]}</Badge>
            <Badge variant="outline">{claim.status === 'active' ? 'Active' : claim.status === 'paused' ? 'Paused' : 'Done'}</Badge>
            {claim.stale ? (
              <Badge variant="outline" title="No updates for over 7 days">
                <Clock className="mr-1 size-3" aria-hidden />
                Stale
              </Badge>
            ) : null}
            {claim.overlapsCurrentLine ? (
              <Badge variant="destructive">
                <AlertTriangle className="mr-1 size-3" aria-hidden />
                Overlaps this branch
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-medium text-(--mutiny-text) [overflow-wrap:anywhere]">{claim.title}</p>
        </div>
        <span className="shrink-0 text-xs text-(--mutiny-muted)">{formatRelativeTime(claim.updatedAt)}</span>
      </div>

      {claim.summary ? <p className="text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]">{claim.summary}</p> : null}

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline">
          <GitBranch className="mr-1 size-3" aria-hidden />
          {claim.lineName}
          {claim.onCurrentLine ? ' (here)' : ''}
        </Badge>
        {claim.scope.disciplines?.map((d) => (
          <Badge key={`d:${d}`} variant="secondary">{d}</Badge>
        ))}
        {claim.scope.areas?.map((a) => (
          <Badge key={`a:${a}`} variant="outline">{a}</Badge>
        ))}
        {claim.scope.systems?.map((s) => (
          <Badge key={`s:${s}`} variant="outline">{s}</Badge>
        ))}
        {claim.scope.excludes?.map((ex) => (
          <Badge key={`ex:${ex}`} variant="outline">Excludes: {ex}</Badge>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <ActorLabel actor={claim.actor} />
        <div className="flex flex-wrap items-center gap-1">
          {claim.scope.elementIds && claim.scope.elementIds.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => onSelectElements(claim.scope.elementIds ?? [], claim.title)}>
              <Crosshair className="size-3.5" aria-hidden />
              Select ({claim.scope.elementIds.length})
            </Button>
          ) : null}
          {canOpenLine ? (
            <Button size="sm" variant="ghost" onClick={() => onOpenBranch(claim.line === 'main' ? null : targetBranch ?? null)}>
              Open branch
            </Button>
          ) : null}
          {canManageClaim ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void run(() => onUpdateStatus(claim, claim.status === 'paused' ? 'active' : 'paused'))}
              >
                {claim.status === 'paused' ? <Play className="size-3.5" aria-hidden /> : <Pause className="size-3.5" aria-hidden />}
                {claim.status === 'paused' ? 'Resume' : 'Pause'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void run(() => onRelease(claim))}
              >
                Release
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export function AgentCoordinationDrawer({
  board,
  connected,
  canEdit,
  currentBranch,
  branches,
  selectedIds,
  onSelectElements,
  onOpenBranch,
  onOpenRules,
  onClose,
}: AgentCoordinationDrawerProps) {
  const [tab, setTab] = useState<TabId>('work')
  const [search, setSearch] = useState('')
  const [attentionOpen, setAttentionOpen] = useState(true)
  const [attentionAll, setAttentionAll] = useState(false)
  const [goTo, setGoTo] = useState<string | null>(null)
  const [claimFormOpen, setClaimFormOpen] = useState(false)
  const [depFormOpen, setDepFormOpen] = useState(false)
  const [decisionFormOpen, setDecisionFormOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  // Inline Claim form state
  const [claimTitle, setClaimTitle] = useState('')
  const [claimDisciplines, setClaimDisciplines] = useState('')
  const [claimAreas, setClaimAreas] = useState('')
  const [claimExcludes, setClaimExcludes] = useState('')
  const [claimRole, setClaimRole] = useState<ClaimRole>('lead')
  const [claimSummary, setClaimSummary] = useState('')

  // Inline Dependency / Handoff form state
  const [depMode, setDepMode] = useState<'dependency' | 'handoff'>('dependency')
  const [depAssumption, setDepAssumption] = useState('')
  const [depFields, setDepFields] = useState('')
  const [handoffDisciplines, setHandoffDisciplines] = useState('')

  // Inline Decision form state
  const [decTitle, setDecTitle] = useState('')
  const [decText, setDecText] = useState('')
  const [decSourceKind, setDecSourceKind] = useState<DecisionSourceKind>('meeting')
  const [decSourceTitle, setDecSourceTitle] = useState('')
  const [decSourceRef, setDecSourceRef] = useState('')
  const [decSourceExcerpt, setDecSourceExcerpt] = useState('')
  const [decRestricted, setDecRestricted] = useState(false)

  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({})

  const onTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, current: TabId) => {
      const idx = TAB_ORDER.indexOf(current)
      let nextIdx = -1
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ORDER.length
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length
      else if (e.key === 'Home') nextIdx = 0
      else if (e.key === 'End') nextIdx = TAB_ORDER.length - 1
      const nextTab = nextIdx >= 0 ? TAB_ORDER[nextIdx] : undefined
      if (nextTab) {
        e.preventDefault()
        setTab(nextTab)
        tabRefs.current[nextTab]?.focus()
      }
    },
    [],
  )

  const ready = board.state.status === 'ready' ? board.state : null
  const query = search.trim().toLowerCase()

  const filteredClaims = useMemo(() => {
    if (!ready) return []
    const active = ready.view.claims.filter((c) => c.status !== 'done')
    if (!query) return active
    return active.filter((c) => {
      const hay = [
        c.title,
        c.summary ?? '',
        c.lineName,
        c.actor.name,
        c.actor.personName ?? '',
        ...(c.scope.disciplines ?? []),
        ...(c.scope.areas ?? []),
        ...(c.scope.systems ?? []),
        ...(c.scope.excludes ?? []),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(query)
    })
  }, [ready, query])

  /** Opens a dependency's card with the keyboard on it, whatever was filtered before. */
  const reviewDependency = (id: string) => {
    setSearch('')
    setTab('changes')
    setGoTo(id)
  }
  useEffect(() => {
    if (goTo === null) return
    setGoTo(null)
    const card = document.getElementById(dependencyCardId(goTo))
    card?.focus()
    card?.scrollIntoView?.({ block: 'nearest' })
  }, [goTo])

  const pendingDecisions = useMemo(() => (ready ? ready.view.pendingConfirmations : []), [ready])
  const attention = useMemo(() => (ready ? needsYou(ready.view) : { dependencies: [], updates: [], decisions: [] }), [ready])
  // The Changes tab already lists its own dependencies and updates in full.
  const pinned = tab === 'changes' ? { ...attention, dependencies: [], updates: [] } : attention
  const pinnedCount = pinned.dependencies.length + pinned.updates.length + pinned.decisions.length
  const room = attentionAll ? pinnedCount : ATTENTION_FIRST
  const shown = {
    dependencies: pinned.dependencies.slice(0, room),
    updates: pinned.updates.slice(0, Math.max(0, room - pinned.dependencies.length)),
    decisions: pinned.decisions.slice(0, Math.max(0, room - pinned.dependencies.length - pinned.updates.length)),
  }
  const unseenCount = attention.updates.length
  const filteredDependencies = useMemo(() => {
    if (!ready) return []
    if (!query) return ready.view.dependencies
    return ready.view.dependencies.filter((d) =>
      `${d.assumption} ${(d.fields ?? []).join(' ')} ${(d.elementIds ?? []).join(' ')} ${d.actor.name} ${d.actor.personName ?? ''} ${d.status}`
        .toLowerCase()
        .includes(query),
    )
  }, [ready, query])
  const otherUpdates = useMemo(() => {
    const flagged = new Set(attention.dependencies.map((d) => d.id))
    return (ready?.view.relevantChanges ?? []).filter((r) => !r.dependencyId || !flagged.has(r.dependencyId))
  }, [ready, attention])
  const filteredRelevantChanges = useMemo(() => {
    if (!query) return otherUpdates
    return otherUpdates.filter((r) =>
      `${r.event.summary} ${r.sourceLineName} ${r.reason} ${r.assumption ?? ''} ${r.event.actor.name} ${r.event.actor.personName ?? ''} ${r.event.elementLabel ?? ''}`
        .toLowerCase()
        .includes(query),
    )
  }, [query, otherUpdates])
  const filteredPendingDecisions = useMemo(() => {
    if (!query) return pendingDecisions
    return pendingDecisions.filter((d) =>
      `${d.title} ${d.decision} ${d.source.title} ${d.questionId ?? ''} ${d.questionText ?? ''} ${d.proposedBy.name}`
        .toLowerCase()
        .includes(query),
    )
  }, [pendingDecisions, query])
  const confirmedDecisions = useMemo(() => {
    if (!ready) return []
    const list = ready.view.decisions.filter((d) => d.status !== 'proposed')
    if (!query) return list
    return list.filter((d) =>
      `${d.title} ${d.decision} ${d.source.title} ${d.questionId ?? ''} ${d.questionText ?? ''} ${d.confirmedBy?.name ?? ''}`
        .toLowerCase()
        .includes(query),
    )
  }, [ready, query])

  const submitClaim = async () => {
    if (!claimTitle.trim()) return
    setSaving(true)
    try {
      const res = await board.claimWork({
        title: claimTitle.trim(),
        ...(claimSummary.trim() ? { summary: claimSummary.trim() } : {}),
        role: claimRole,
        scope: {
          ...(parseCsvTokens(claimDisciplines) ? { disciplines: parseCsvTokens(claimDisciplines) } : {}),
          ...(parseCsvTokens(claimAreas) ? { areas: parseCsvTokens(claimAreas) } : {}),
          ...(parseCsvTokens(claimExcludes) ? { excludes: parseCsvTokens(claimExcludes) } : {}),
          ...(selectedIds.length > 0 ? { elementIds: selectedIds } : {}),
        },
      })
      toast.success(res.message ?? 'Claim saved.')
      setClaimTitle('')
      setClaimDisciplines('')
      setClaimAreas('')
      setClaimExcludes('')
      setClaimSummary('')
      setClaimRole('lead')
      setClaimFormOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Saving the claim failed.')
    } finally {
      setSaving(false)
    }
  }

  const submitDepOrHandoff = async () => {
    if (!depAssumption.trim()) return
    setSaving(true)
    try {
      if (depMode === 'dependency') {
        const res = await board.recordDependency({
          kind: selectedIds.length > 0 ? 'element' : 'assumption',
          ...(selectedIds.length > 0 ? { elementIds: selectedIds } : {}),
          ...(parseCsvTokens(depFields) ? { fields: parseCsvTokens(depFields) } : {}),
          assumption: depAssumption.trim(),
        })
        toast.success(res.message ?? 'Dependency recorded.')
      } else {
        const res = await board.shareHandoff({
          summary: depAssumption.trim(),
          ...(selectedIds.length > 0 ? { elementIds: selectedIds } : {}),
          ...(parseCsvTokens(handoffDisciplines) ? { affectedDisciplines: parseCsvTokens(handoffDisciplines) } : {}),
        })
        toast.success(res.message ?? 'Update shared.')
      }
      setDepAssumption('')
      setDepFields('')
      setHandoffDisciplines('')
      setDepFormOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Saving the update failed.')
    } finally {
      setSaving(false)
    }
  }

  const submitDecision = async () => {
    if (!decTitle.trim() || !decText.trim() || !decSourceTitle.trim()) return
    setSaving(true)
    try {
      const res = await board.proposeDecision({
        title: decTitle.trim(),
        decision: decText.trim(),
        source: {
          kind: decSourceKind,
          title: decSourceTitle.trim(),
          ...(decSourceRef.trim() ? { ref: decSourceRef.trim() } : {}),
          ...(decSourceExcerpt.trim() ? { excerpt: decSourceExcerpt.trim() } : {}),
          ...(decRestricted ? { restricted: true } : {}),
        },
        ...(selectedIds.length > 0 ? { elementIds: selectedIds } : {}),
      })
      toast.success(res.message ?? 'Proposed decision recorded for confirmation.')
      setDecTitle('')
      setDecText('')
      setDecSourceTitle('')
      setDecSourceRef('')
      setDecSourceExcerpt('')
      setDecRestricted(false)
      setDecisionFormOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Proposing the decision failed.')
    } finally {
      setSaving(false)
    }
  }

  const markAllSeen =
    unseenCount > 0 ? (
      <Button
        size="sm"
        variant="ghost"
        className="h-6 whitespace-nowrap px-1.5 text-[11px]"
        onClick={() => {
          void board.acknowledge(ready?.view.latestSeq ?? 0).catch((err: unknown) => {
            toast.error(err instanceof Error ? err.message : 'Could not mark updates seen.')
          })
        }}
        data-testid="coordination-mark-all-seen"
      >
        {unseenCount === 1 ? 'Mark seen' : `Mark ${unseenCount} seen`}
      </Button>
    ) : null

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3"
      data-testid="agent-coordination-drawer"
      role="region"
      aria-label="Cross-branch coordination"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        if (!claimFormOpen && !depFormOpen && !decisionFormOpen) {
          onClose()
          return
        }
        setClaimFormOpen(false)
        setDepFormOpen(false)
        setDecisionFormOpen(false)
        tabRefs.current[tab]?.focus()
      }}
    >
      {/* Top context & policy bar */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="max-w-full truncate">
            <GitBranch className="mr-1 size-3 shrink-0" aria-hidden />
            <span className="truncate">{currentBranch ? currentBranch.name : 'Main'}</span>
          </Badge>
          {ready ? (
            <Badge
              variant="secondary"
              title="Routine claims, dependencies and handoffs. Sourced decision confirmation always asks."
              data-testid="coordination-policy-badge"
            >
              <ShieldCheck className="mr-1 size-3 shrink-0" aria-hidden />
              {ready.policy.routine === 'autonomous' ? 'Coordination: Autonomous' : 'Coordination: Ask each step'}
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {onOpenRules ? (
            <Button size="sm" variant="ghost" onClick={onOpenRules} title="Configure branch and coordination rules">
              <SlidersHorizontal className="size-3.5" aria-hidden />
              Rules
            </Button>
          ) : null}
          <Button
            size="icon"
            variant="ghost"
            onClick={board.reload}
            disabled={!connected}
            aria-label="Refresh coordination board"
            title="Refresh"
          >
            <RefreshCw className={`size-3.5 ${ready?.refreshing ? 'animate-spin' : ''}`} aria-hidden />
          </Button>
        </div>
      </div>

      {!connected ? (
        <Alert data-testid="coordination-offline">
          <AlertTitle>Offline</AlertTitle>
          <AlertDescription>Reconnect to the model server to read or update cross-branch coordination.</AlertDescription>
        </Alert>
      ) : null}

      {board.state.status === 'unavailable' ? (
        <Empty data-testid="coordination-unavailable">
          <EmptyHeader>
            <EmptyMedia>
              <Users />
            </EmptyMedia>
            <EmptyTitle>Coordination board unavailable</EmptyTitle>
            <EmptyDescription>This model server does not serve cross-branch coordination yet.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {board.state.status === 'loading' && connected ? (
        <div className="flex items-center gap-2 py-6 text-sm text-(--mutiny-muted)" role="status" data-testid="coordination-loading">
          <Spinner />
          Loading cross-branch coordination…
        </div>
      ) : null}

      {board.state.status === 'error' ? (
        <Alert variant="destructive" data-testid="coordination-error">
          <AlertTitle>Couldn&apos;t load coordination board</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>{board.state.message}</span>
            <Button size="sm" variant="outline" onClick={board.reload}>
              <RefreshCw className="size-3.5" aria-hidden />
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {ready?.refreshError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2 text-xs">
            <span>Refresh failed: {ready.refreshError}. Showing last loaded snapshot.</span>
            <Button size="sm" variant="outline" onClick={board.reload}>Retry</Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {ready ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {/* Segmented tabs pinned above the scrolling drawer body so tabs never scroll out of view */}
          <div
            role="tablist"
            aria-label="Coordination views"
            className="grid shrink-0 grid-cols-3 gap-1 rounded-lg border border-(--mutiny-border) bg-(--mutiny-subtle) p-1"
          >
            {(
              [
                { id: 'work' as const, label: 'Work', count: ready.view.claims.filter((c) => c.status !== 'done').length },
                { id: 'changes' as const, label: 'Changes', count: ready.view.dependencies.length + otherUpdates.length },
                { id: 'decisions' as const, label: 'Decisions', count: ready.view.decisions.length },
              ] as const
            ).map((t) => {
              const active = tab === t.id
              return (
                <Button
                  key={t.id}
                  id={`coord-tab-${t.id}`}
                  ref={(el) => {
                    tabRefs.current[t.id] = el
                  }}
                  type="button"
                  size="sm"
                  variant={active ? 'default' : 'ghost'}
                  role="tab"
                  aria-selected={active}
                  aria-controls={`coord-panel-${t.id}`}
                  tabIndex={active ? 0 : -1}
                  data-testid={`coordination-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                  onKeyDown={(e) => onTabKeyDown(e, t.id)}
                  className="h-7 gap-1 px-1.5 text-[11px]"
                >
                  <span className="truncate">{t.label}</span>
                  <span className="tabular-nums opacity-80">{t.count}</span>
                </Button>
              )
            })}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden pr-0.5">
          {/* What needs this person, first. It scrolls with the rest of the panel, and a long list starts short. */}
          {pinnedCount > 0 ? (
            <section className="flex flex-col gap-2" aria-label="Needs your attention" data-testid="coordination-attention">
              <div className="flex items-center justify-between gap-1.5">
                <h3 className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-(--mutiny-text)">
                  <Sparkles className="size-3.5 shrink-0 text-(--mutiny-text)" aria-hidden />
                  Needs you
                  <Badge variant="default" className="tabular-nums">
                    {pinnedCount}
                  </Badge>
                </h3>
                <div className="flex shrink-0 items-center gap-0.5">
                  {pinned.updates.length > 0 ? markAllSeen : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 whitespace-nowrap px-1.5 text-[11px] text-(--mutiny-muted)"
                    aria-expanded={attentionOpen}
                    onClick={() => setAttentionOpen((v) => !v)}
                    data-testid="coordination-toggle-attention"
                  >
                    {attentionOpen ? 'Hide' : 'Show'}
                  </Button>
                </div>
              </div>

              {attentionOpen ? (
                <div className="flex flex-col gap-2">
                  {shown.dependencies.map((dep) => (
                    <div
                      key={`attn-dep-${dep.id}`}
                      className="flex flex-col gap-1.5 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-2.5"
                      data-testid="coordination-attention-dep"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant={dep.status === 'changed' ? 'destructive' : 'outline'}>{dependencyBadge(dep)}</Badge>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-xs"
                          onClick={() => reviewDependency(dep.id)}
                        >
                          {dep.status === 'changed' ? 'Review' : 'Inspect'}
                        </Button>
                      </div>
                      <p className="text-xs text-(--mutiny-text) [overflow-wrap:anywhere]">{dep.assumption}</p>
                      {(dep.sources ?? []).map((source) => (
                        <div key={source.line} className="flex flex-col items-start gap-1 text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]">
                          {source.lineName}
                          {source.drifts.map((drift) => (
                            <DeltaPill key={`${drift.elementId ?? ''}:${drift.field}`} delta={drift} showElement={(dep.elementIds?.length ?? 0) > 1} />
                          ))}
                        </div>
                      ))}
                    </div>
                  ))}

                  {shown.updates.map((item) => (
                    <RelevantChangeCard
                      key={`${item.event.seq}:${item.matchKind}`}
                      item={item}
                      branches={branches}
                      onSelectElements={onSelectElements}
                      onOpenBranch={onOpenBranch}
                      onAck={async (seq) => {
                        await board.acknowledgeEvent(seq)
                      }}
                    />
                  ))}

                  {shown.decisions.map((dec) => (
                    <DecisionConfirmationCard
                      key={`${dec.id}:${dec.seq}`}
                      decision={dec}
                      canEdit={canEdit}
                      defaultExpanded={false}
                      onConfirm={async (id, outcome, expectedSeq, note, shareSource) => {
                        const got = await board.confirmDecision(id, outcome, expectedSeq, note, shareSource)
                        // The card leaves the list, so keep the keyboard in the panel.
                        tabRefs.current[tab]?.focus()
                        return got.message
                      }}
                      onSelectElements={onSelectElements}
                    />
                  ))}
                  {pinnedCount > ATTENTION_FIRST ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="self-start"
                      aria-expanded={attentionAll}
                      onClick={() => setAttentionAll((v) => !v)}
                      data-testid="coordination-attention-more"
                    >
                      {attentionAll ? 'Show fewer' : `Show ${pinnedCount - ATTENTION_FIRST} more`}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <Separator />
            </section>
          ) : null}

          {/* Search & contextual primary action */}
          <div className="flex items-center gap-2">
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              placeholder={tab === 'work' ? 'Filter claims…' : tab === 'changes' ? 'Filter changes…' : 'Filter decisions…'}
              aria-label="Filter coordination items"
              className="flex-1"
            />
            {tab === 'work' && canEdit ? (
              <Button
                size="sm"
                variant={claimFormOpen ? 'default' : 'outline'}
                onClick={() => setClaimFormOpen((v) => !v)}
                data-testid="coordination-new-claim-toggle"
              >
                <Plus className="size-3.5" aria-hidden />
                Claim
              </Button>
            ) : null}
            {tab === 'changes' && canEdit ? (
              <Button
                size="sm"
                variant={depFormOpen ? 'default' : 'outline'}
                onClick={() => setDepFormOpen((v) => !v)}
                data-testid="coordination-new-dep-toggle"
              >
                <Link2 className="size-3.5" aria-hidden />
                Add
              </Button>
            ) : null}
            {tab === 'decisions' && canEdit ? (
              <Button
                size="sm"
                variant={decisionFormOpen ? 'default' : 'outline'}
                onClick={() => setDecisionFormOpen((v) => !v)}
                data-testid="coordination-new-decision-toggle"
              >
                <Plus className="size-3.5" aria-hidden />
                Propose
              </Button>
            ) : null}
          </div>

          {/* TAB 1: Active work (Claims) */}
          {tab === 'work' ? (
            <div id="coord-panel-work" role="tabpanel" aria-labelledby="coord-tab-work" className="flex flex-col gap-2.5">
              {claimFormOpen && canEdit ? (
                <div className="flex flex-col gap-2.5 rounded-lg border border-(--mutiny-border) bg-(--mutiny-subtle) p-3" data-testid="coordination-claim-form">
                  <p className="text-xs font-semibold text-(--mutiny-text)">Claim work on {currentBranch ? currentBranch.name : 'Main'}</p>
                  <Field>
                    <Label htmlFor="coord-claim-title">What are you working on?</Label>
                    <Input
                      id="coord-claim-title"
                      value={claimTitle}
                      onChange={(e) => setClaimTitle(e.currentTarget.value)}
                      placeholder="e.g. Rooftop mechanical equipment"
                      maxLength={160}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field>
                      <Label htmlFor="coord-claim-disc">Disciplines</Label>
                      <Input
                        id="coord-claim-disc"
                        value={claimDisciplines}
                        onChange={(e) => setClaimDisciplines(e.currentTarget.value)}
                        placeholder="mechanical, plumbing"
                      />
                    </Field>
                    <Field>
                      <Label htmlFor="coord-claim-area">Areas / levels</Label>
                      <Input
                        id="coord-claim-area"
                        value={claimAreas}
                        onChange={(e) => setClaimAreas(e.currentTarget.value)}
                        placeholder="Roof, Interior"
                      />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field>
                      <Label htmlFor="coord-claim-excludes">Excludes (optional)</Label>
                      <Input
                        id="coord-claim-excludes"
                        value={claimExcludes}
                        onChange={(e) => setClaimExcludes(e.currentTarget.value)}
                        placeholder="exterior, roof framing"
                      />
                    </Field>
                    <Field>
                      <Label htmlFor="coord-claim-role">Role</Label>
                      <NativeSelect
                        id="coord-claim-role"
                        value={claimRole}
                        onChange={(e) => setClaimRole(e.currentTarget.value as ClaimRole)}
                      >
                        <option value="lead">Lead (first claimant leads)</option>
                        <option value="supporting">Supporting work</option>
                        <option value="alternative">Deliberate alternative</option>
                      </NativeSelect>
                    </Field>
                  </div>
                  <Field>
                    <Label htmlFor="coord-claim-summary">Notes (optional)</Label>
                    <Textarea
                      id="coord-claim-summary"
                      rows={2}
                      value={claimSummary}
                      onChange={(e) => setClaimSummary(e.currentTarget.value)}
                      placeholder="Scope details or coordination boundary…"
                    />
                    {selectedIds.length > 0 ? (
                      <FieldHint>Attaches your {selectedIds.length} currently selected element{selectedIds.length === 1 ? '' : 's'} to this claim.</FieldHint>
                    ) : null}
                  </Field>
                  <div className="flex items-center gap-2">
                    <Button size="sm" disabled={saving || !claimTitle.trim()} onClick={() => void submitClaim()} data-testid="coordination-claim-submit">
                      {saving ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
                      Save claim
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setClaimFormOpen(false)}>Cancel</Button>
                  </div>
                </div>
              ) : null}

              {filteredClaims.length === 0 ? (
                <Empty data-testid="coordination-claims-empty">
                  <EmptyHeader>
                    <EmptyMedia>
                      <Users />
                    </EmptyMedia>
                    <EmptyTitle>{query ? 'No matching claims' : 'No active claims yet'}</EmptyTitle>
                    <EmptyDescription>
                      {query
                        ? 'Clear the filter to see all active work across readable branches.'
                        : 'Claim responsibility before drawing so people and agents on separate branches avoid duplicating work.'}
                    </EmptyDescription>
                  </EmptyHeader>
                  {!query && canEdit ? (
                    <EmptyContent>
                      <Button size="sm" variant="outline" onClick={() => setClaimFormOpen(true)}>
                        <Plus className="size-3.5" aria-hidden />
                        Claim work on this branch
                      </Button>
                    </EmptyContent>
                  ) : null}
                </Empty>
              ) : (
                filteredClaims.map((claim) => (
                  <ClaimCard
                    key={claim.id}
                    claim={claim}
                    branches={branches}
                    canEdit={canEdit}
                    onSelectElements={onSelectElements}
                    onOpenBranch={onOpenBranch}
                    onUpdateStatus={async (c, status) => {
                      await board.claimWork({ id: c.id, title: c.title, summary: c.summary, status, role: c.role, scope: c.scope })
                      toast.success(status === 'paused' ? `Paused "${c.title}"` : `Resumed "${c.title}"`)
                    }}
                    onRelease={async (c) => {
                      await board.claimWork(null, c.id)
                      toast.success(`Released "${c.title}"`)
                    }}
                  />
                ))
              )}
            </div>
          ) : null}

          {/* TAB 2: Dependencies & Relevant Changes */}
          {tab === 'changes' ? (
            <div id="coord-panel-changes" role="tabpanel" aria-labelledby="coord-tab-changes" className="flex flex-col gap-3">
              {depFormOpen && canEdit ? (
                <div className="flex flex-col gap-2.5 rounded-lg border border-(--mutiny-border) bg-(--mutiny-subtle) p-3" data-testid="coordination-dep-form">
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant={depMode === 'dependency' ? 'default' : 'outline'} onClick={() => setDepMode('dependency')}>
                      Record dependency
                    </Button>
                    <Button size="sm" variant={depMode === 'handoff' ? 'default' : 'outline'} onClick={() => setDepMode('handoff')}>
                      Share update
                    </Button>
                  </div>
                  <Field>
                    <Label htmlFor="coord-dep-text">{depMode === 'dependency' ? 'Assumption or design basis' : 'Coordination update for other disciplines'}</Label>
                    <Textarea
                      id="coord-dep-text"
                      rows={2}
                      value={depAssumption}
                      onChange={(e) => setDepAssumption(e.currentTarget.value)}
                      placeholder={
                        depMode === 'dependency'
                          ? 'e.g. Support beams sized for RTU-3 at 10,800 lb'
                          : 'e.g. Updated RTU-3 support loads and feeder MCA on Roof'
                      }
                    />
                  </Field>
                  {depMode === 'dependency' ? (
                    <Field>
                      <Label htmlFor="coord-dep-fields">Watched fields (optional)</Label>
                      <Input
                        id="coord-dep-fields"
                        value={depFields}
                        onChange={(e) => setDepFields(e.currentTarget.value)}
                        placeholder="weight, mca, position"
                      />
                      <FieldHint>
                        {selectedIds.length > 0
                          ? `Watches ${selectedIds.length} selected element${selectedIds.length === 1 ? '' : 's'}.`
                          : 'Select elements on the canvas first to watch specific model elements.'}
                      </FieldHint>
                    </Field>
                  ) : (
                    <Field>
                      <Label htmlFor="coord-handoff-disc">Affected disciplines</Label>
                      <Input
                        id="coord-handoff-disc"
                        value={handoffDisciplines}
                        onChange={(e) => setHandoffDisciplines(e.currentTarget.value)}
                        placeholder="structure, electrical"
                      />
                    </Field>
                  )}
                  <div className="flex items-center gap-2">
                    <Button size="sm" disabled={saving || !depAssumption.trim()} onClick={() => void submitDepOrHandoff()}>
                      {saving ? <Spinner /> : <Send className="size-3.5" aria-hidden />}
                      {depMode === 'dependency' ? 'Save dependency' : 'Share update'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDepFormOpen(false)}>Cancel</Button>
                  </div>
                </div>
              ) : null}

              <section className="flex flex-col gap-2">
                <h4 className="text-xs font-semibold text-(--mutiny-muted)">Recorded dependencies on this branch</h4>
                {filteredDependencies.length === 0 ? (
                  <p className="text-xs text-(--mutiny-muted)">
                    {query
                      ? 'No recorded dependencies match your filter.'
                      : 'No dependencies recorded on this branch yet. Unrelated changes on other branches stay quiet.'}
                  </p>
                ) : (
                  filteredDependencies.map((dep) => (
                    <DependencyCard
                      key={dep.id}
                      dep={dep}
                      canEdit={canEdit}
                      onSelectElements={onSelectElements}
                      here={ready.view.currentLine}
                      onSave={async (item) => {
                        await board.recordDependency(item)
                      }}
                      onReadBranch={async (lineId) => {
                        await board.loadLine(lineId)
                      }}
                      onRemove={async (d) => {
                        await board.removeDependency(d.id)
                        toast.success('Removed dependency.')
                      }}
                    />
                  ))
                )}
              </section>

              <Separator />

              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-1.5">
                  <h4 className="text-xs font-semibold text-(--mutiny-muted)">Other updates that affect this branch</h4>
                  {markAllSeen}
                </div>
                {ready.view.updatesPending && ready.view.updatesPending.length > 0 ? (
                  <p className="text-xs text-(--mutiny-muted)" data-testid="coordination-updates-pending">
                    Notes about the latest edits on {ready.view.updatesPending.join(', ')} are still arriving. Your dependencies above already include those edits.
                  </p>
                ) : null}
                {filteredRelevantChanges.length === 0 ? (
                  (() => {
                    const hasFlaggedDeps = !query && ready.view.dependencies.some((d) => d.status === 'changed' || d.status === 'unverified')
                    return (
                      <Empty data-testid="coordination-changes-empty">
                        <EmptyHeader>
                          <EmptyMedia>
                            {hasFlaggedDeps ? <AlertTriangle /> : <CheckCircle2 />}
                          </EmptyMedia>
                          <EmptyTitle>
                            {query ? 'No matching updates' : hasFlaggedDeps ? 'Dependencies need review' : 'All clear'}
                          </EmptyTitle>
                          <EmptyDescription>
                            {query
                              ? 'Clear the filter to see all relevant cross-branch updates.'
                              : hasFlaggedDeps
                                ? 'One or more recorded dependencies above changed or could not be verified. Review them above before continuing.'
                                : "No cross-branch changes affect this branch's claims or recorded dependencies."}
                          </EmptyDescription>
                        </EmptyHeader>
                      </Empty>
                    )
                  })()
                ) : (
                  filteredRelevantChanges.map((item) => (
                    <RelevantChangeCard
                      key={`${item.event.seq}:${item.matchKind}`}
                      item={item}
                      branches={branches}
                      onSelectElements={onSelectElements}
                      onOpenBranch={onOpenBranch}
                      onAck={async (seq) => {
                        await board.acknowledgeEvent(seq)
                      }}
                    />
                  ))
                )}
              </section>
            </div>
          ) : null}

          {/* TAB 3: Decisions */}
          {tab === 'decisions' ? (
            <div id="coord-panel-decisions" role="tabpanel" aria-labelledby="coord-tab-decisions" className="flex flex-col gap-2.5">
              {decisionFormOpen && canEdit ? (
                <div className="flex flex-col gap-2.5 rounded-lg border border-(--mutiny-border) bg-(--mutiny-subtle) p-3" data-testid="coordination-decision-form">
                  <p className="text-xs font-semibold text-(--mutiny-text)">Propose sourced decision</p>
                  <Field>
                    <Label htmlFor="coord-dec-title">Decision title</Label>
                    <Input id="coord-dec-title" value={decTitle} onChange={(e) => setDecTitle(e.currentTarget.value)} placeholder="e.g. RTU-3 roof curb height" />
                  </Field>
                  <Field>
                    <Label htmlFor="coord-dec-text">Answer / decision</Label>
                    <Textarea id="coord-dec-text" rows={2} value={decText} onChange={(e) => setDecText(e.currentTarget.value)} placeholder="State the project decision clearly…" />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field>
                      <Label htmlFor="coord-dec-kind">Source kind</Label>
                      <NativeSelect id="coord-dec-kind" value={decSourceKind} onChange={(e) => setDecSourceKind(e.currentTarget.value as DecisionSourceKind)}>
                        <option value="meeting">Meeting minutes</option>
                        <option value="document">Project document</option>
                        <option value="correspondence">Correspondence</option>
                        <option value="submittal">Submittal</option>
                        <option value="specification">Specification</option>
                        <option value="code">Code reference</option>
                        <option value="other">Other</option>
                      </NativeSelect>
                    </Field>
                    <Field>
                      <Label htmlFor="coord-dec-source">Source title</Label>
                      <Input id="coord-dec-source" value={decSourceTitle} onChange={(e) => setDecSourceTitle(e.currentTarget.value)} placeholder="OAC Minutes #4" />
                    </Field>
                  </div>
                  <Field>
                    <Label htmlFor="coord-dec-ref">Source reference (optional)</Label>
                    <Input id="coord-dec-ref" value={decSourceRef} onChange={(e) => setDecSourceRef(e.currentTarget.value)} placeholder="Section 4.2 / Email 2026-12-20" />
                  </Field>
                  <Field>
                    <Label htmlFor="coord-dec-excerpt">Excerpt (optional)</Label>
                    <Textarea id="coord-dec-excerpt" rows={2} value={decSourceExcerpt} onChange={(e) => setDecSourceExcerpt(e.currentTarget.value)} placeholder="Relevant quote from the source…" />
                  </Field>
                  <div className="flex items-center justify-between gap-2 text-xs text-(--mutiny-muted)">
                    <Label htmlFor="coord-dec-restricted" className="font-normal">Mark source as restricted internal document</Label>
                    <Switch id="coord-dec-restricted" checked={decRestricted} onCheckedChange={setDecRestricted} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" disabled={saving || !decTitle.trim() || !decText.trim() || !decSourceTitle.trim()} onClick={() => void submitDecision()}>
                      {saving ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
                      Propose for confirmation
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDecisionFormOpen(false)}>Cancel</Button>
                  </div>
                </div>
              ) : null}

              {filteredPendingDecisions.length === 0 && confirmedDecisions.length === 0 ? (
                <Empty data-testid="coordination-decisions-empty">
                  <EmptyHeader>
                    <EmptyMedia>
                      <FileText />
                    </EmptyMedia>
                    <EmptyTitle>{query ? 'No matching decisions' : 'No project decisions recorded yet'}</EmptyTitle>
                    <EmptyDescription>
                      {query
                        ? 'Clear the filter to see all proposed and confirmed decisions.'
                        : 'When an agent or team member finds an answer in meeting notes or project documents, propose it here with its source for confirmation.'}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <>
                  {filteredPendingDecisions
                    .filter((d) => Boolean(query) || !attentionOpen || !shown.decisions.some((a) => a.id === d.id))
                    .map((dec) => (
                      <DecisionConfirmationCard
                        key={`${dec.id}:${dec.seq}`}
                        decision={dec}
                        canEdit={canEdit}
                        onConfirm={async (id, outcome, expectedSeq, note, shareSource) => {
                          const got = await board.confirmDecision(id, outcome, expectedSeq, note, shareSource)
                          tabRefs.current[tab]?.focus()
                          return got.message
                        }}
                        onSelectElements={onSelectElements}
                      />
                    ))}
                  {!query &&
                  attentionOpen &&
                  shown.decisions.length > 0 &&
                  filteredPendingDecisions.every((d) => shown.decisions.some((a) => a.id === d.id)) &&
                  confirmedDecisions.length === 0 ? (
                    <p className="text-xs text-(--mutiny-muted)">
                      Pending decisions awaiting your confirmation are pinned in Needs you above.
                    </p>
                  ) : null}
                  {confirmedDecisions.map((dec) => (
                    <div
                      key={dec.id}
                      className="flex flex-col gap-2 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-3"
                      data-testid="coordination-decision-card"
                      data-decision-status={dec.status}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={dec.status === 'confirmed' ? 'secondary' : 'outline'}>
                            {dec.status === 'confirmed' ? 'Confirmed' : dec.status === 'rejected' ? 'Rejected' : dec.status}
                          </Badge>
                          {dec.questionId ? (
                            <Badge variant="outline" title={dec.questionText ?? dec.questionId}>
                              {dec.status === 'confirmed' && dec.questionResolution === 'resolved'
                                ? 'Answered question'
                                : `Linked question`}
                            </Badge>
                          ) : null}
                        </div>
                        <span className="text-xs text-(--mutiny-muted)">{formatRelativeTime(dec.confirmedAt ?? dec.proposedAt)}</span>
                      </div>
                      <p className="text-sm font-medium text-(--mutiny-text) [overflow-wrap:anywhere]">{dec.title}</p>
                      {dec.questionText ? (
                        <p className="text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]">
                          <span className="font-medium text-(--mutiny-text)">Question:</span> {dec.questionText}
                        </p>
                      ) : null}
                      <p className="text-sm text-(--mutiny-text) [overflow-wrap:anywhere]">{dec.decision}</p>
                      <div className="flex items-start gap-1.5 text-xs text-(--mutiny-muted)">
                        {dec.sourceRedacted || dec.source.restricted ? <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <FileText className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {SOURCE_KIND_LABEL[dec.source.kind]}: {dec.source.title}
                          {dec.source.ref ? ` (${dec.source.ref})` : ''}
                        </span>
                      </div>
                      {dec.confirmedBy ? (
                        <p className="text-xs text-(--mutiny-muted)">
                          {dec.status === 'rejected' ? 'Rejected by' : 'Confirmed by'} {dec.confirmedBy.personName ?? dec.confirmedBy.name}
                          {dec.confirmationNote ? ` — ${dec.confirmationNote}` : ''}
                        </p>
                      ) : null}
                      {dec.elementIds && dec.elementIds.length > 0 ? (
                        <div className="flex justify-end">
                          <Button size="sm" variant="ghost" onClick={() => onSelectElements(dec.elementIds ?? [], dec.title)}>
                            <Crosshair className="size-3.5" aria-hidden />
                            Select ({dec.elementIds.length})
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </>
              )}
            </div>
          ) : null}

          </div>
        </div>
      ) : null}
    </div>
  )
}
