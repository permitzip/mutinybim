'use client'

import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  ArrowRight,
  Bot,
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
  User,
  Users,
  X,
} from 'lucide-react'
import type {
  BranchRef,
  ClaimRole,
  ClaimViewItem,
  DecisionSourceKind,
  DecisionViewItem,
  DependencyViewItem,
  PropertyDelta,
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

const NON_DISPLAY_UNITS = new Set(['none', 'dimensionless', 'unitless', 'count'])
const UNIT_SYMBOL_MAP: Readonly<Record<string, string>> = {
  a: 'A',
  v: 'V',
  w: 'W',
  kw: 'kW',
  kva: 'kVA',
  cfm: 'CFM',
  gpm: 'GPM',
  hp: 'HP',
  btuh: 'BTU/h',
  mbh: 'MBH',
  psi: 'psi',
  lb: 'lb',
  lbs: 'lb',
  kg: 'kg',
  mm: 'mm',
  in: 'in.',
  ft: 'ft',
}

function formatDeltaVal(v: unknown, unit?: string): string {
  const cleanUnit = unit?.trim()
  const lower = cleanUnit?.toLowerCase()
  const shownUnit = cleanUnit && lower && !NON_DISPLAY_UNITS.has(lower) ? (UNIT_SYMBOL_MAP[lower] ?? cleanUnit) : undefined
  if (v === undefined || v === null) return 'none'
  if (typeof v === 'number') {
    const num = Number.isInteger(v) ? v.toLocaleString('en-US') : Number(v.toFixed(2)).toLocaleString('en-US')
    return shownUnit ? `${num} ${shownUnit}` : num
  }
  if (typeof v === 'string') {
    if (v.startsWith('obj:')) return 'updated definition'
    return shownUnit ? `${v} ${shownUnit}` : v
  }
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (typeof v === 'object' && v !== null) {
    if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? '' : 's'}`
    if ('x' in v && 'y' in v) {
      const pt = v as { x: number; y: number; z?: unknown }
      const coords = typeof pt.z === 'number' ? `(${Math.round(pt.x)}, ${Math.round(pt.y)}, ${Math.round(pt.z)})` : `(${Math.round(pt.x)}, ${Math.round(pt.y)})`
      return `${coords}${shownUnit ? ` ${shownUnit}` : ''}`
    }
    const rec = v as Record<string, unknown>
    if (typeof rec.kind === 'string' && typeof rec.elementId === 'string') {
      const extras: string[] = []
      if (typeof rec.side === 'string') extras.push(rec.side)
      if (typeof rec.stationMm === 'number') extras.push(`${Math.round(rec.stationMm).toLocaleString('en-US')} mm`)
      return `${rec.kind} ${rec.elementId}${extras.length > 0 ? ` (${extras.join(', ')})` : ''}`
    }
    const parts: string[] = []
    for (const k of Object.keys(rec).sort().slice(0, 4)) {
      const item = rec[k]
      if (item === undefined || item === null) continue
      const text =
        typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
          ? String(item)
          : Array.isArray(item)
            ? `${item.length} items`
            : '…'
      parts.push(`${k}: ${text}`)
    }
    return parts.length > 0 ? parts.join(', ').slice(0, 64) : 'updated'
  }
  return JSON.stringify(v).slice(0, 64)
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const diffMin = Math.round((Date.now() - ts) / 60_000)
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDays = Math.round(diffHr / 24)
  return `${diffDays}d ago`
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

function DeltaPill({ delta, showElement = false }: { readonly delta: PropertyDelta; readonly showElement?: boolean }) {
  const baseLabel = delta.label ?? delta.field
  const elPrefix = showElement ? (delta.elementLabel ?? delta.elementId) : undefined
  const label = elPrefix && baseLabel.toLowerCase() !== elPrefix.toLowerCase() ? `${elPrefix} · ${baseLabel}` : baseLabel
  return (
    <span className="inline-flex flex-wrap items-center gap-1 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) px-2 py-0.5 text-xs tabular-nums">
      <span className="font-medium text-(--mutiny-text)">{label}:</span>
      <span className="text-(--mutiny-muted) line-through">{formatDeltaVal(delta.previous, delta.unit)}</span>
      <ArrowRight className="size-3 text-(--mutiny-muted)" aria-hidden />
      <span className="font-semibold text-(--mutiny-text)">{formatDeltaVal(delta.next, delta.unit)}</span>
    </span>
  )
}

function ActorLabel({ actor }: { readonly actor: ClaimViewItem['actor'] }) {
  const isAgent = actor.kind === 'agent'
  const ownerText = isAgent && actor.personName ? `${actor.name} · for ${actor.personName}` : actor.personName ?? actor.name
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-(--mutiny-muted)">
      {isAgent ? <Bot className="size-3.5 shrink-0 text-(--mutiny-text)" aria-hidden /> : <User className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{ownerText}</span>
    </span>
  )
}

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
          <span className="font-medium text-(--mutiny-text)">Question:</span> {decision.questionText}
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
          {decision.canConfirm && canEdit ? (
            <Button
              size="sm"
              variant={expanded ? 'ghost' : 'outline'}
              onClick={() => setExpanded((v) => !v)}
              data-testid="coordination-expand-decision"
            >
              {expanded ? 'Collapse' : 'Review & confirm'}
            </Button>
          ) : null}
        </div>
      </div>

      {decision.canConfirm && canEdit && expanded ? (
        <div className="flex flex-col gap-2 pt-1">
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
              Confirm decision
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
        <p className="text-xs text-(--mutiny-muted)">Awaiting confirmation from the controlling person.</p>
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
        {item.event.deltas.length > 0 && item.event.elementLabel ? `${item.event.elementLabel} updated` : item.event.summary}
      </p>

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

const FIELD_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  operating_weight: 'Operating weight',
  mca: 'MCA',
  mop: 'MOP',
  mocp: 'MOCP',
  supply_cfm: 'Supply airflow',
  return_cfm: 'Return airflow',
  exhaust_cfm: 'Exhaust airflow',
  outdoor_cfm: 'Outdoor airflow',
  airflow_cfm: 'Airflow',
  chw_loop: 'CHW loop',
  elevationmm: 'Elevation',
  widthmm: 'Width',
  heightmm: 'Height',
  depthmm: 'Depth',
  diametermm: 'Diameter',
  thicknessmm: 'Thickness',
  offsetmm: 'Offset',
  rotationdeg: 'Rotation',
  angledeg: 'Angle',
  areasqm: 'Area',
}

const FIELD_UNIT_OVERRIDES: Readonly<Record<string, string>> = {
  mca: 'A',
  mop: 'A',
  mocp: 'A',
  supply_cfm: 'CFM',
  return_cfm: 'CFM',
  exhaust_cfm: 'CFM',
  outdoor_cfm: 'CFM',
  airflow_cfm: 'CFM',
  elevationmm: 'mm',
  widthmm: 'mm',
  heightmm: 'mm',
  depthmm: 'mm',
  diametermm: 'mm',
  thicknessmm: 'mm',
  offsetmm: 'mm',
  rotationdeg: '°',
  angledeg: '°',
  areasqm: 'm²',
}

function formatFieldLabel(raw: string): string {
  const shortKey = raw.includes('.') ? raw.slice(raw.indexOf('.') + 1) : raw
  const lower = shortKey.toLowerCase()
  const override = FIELD_LABEL_OVERRIDES[lower]
  if (override) return override
  const spaced = shortKey
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : shortKey
}

function summarizeBaseline(
  baseline: DependencyViewItem['baseline'],
  fieldMeta?: DependencyViewItem['baselineFieldMeta'],
  limit = 6,
): string[] {
  if (!baseline) return []
  const entries = Object.entries(baseline)
  const multiElement = entries.length > 1
  const items: string[] = []
  const seen = new Set<string>()
  for (const [elId, bag] of entries) {
    for (const [k, v] of Object.entries(bag)) {
      const meta = fieldMeta?.[elId]?.[k]
      const shortKey = k.includes('.') ? k.slice(k.indexOf('.') + 1) : k
      const label = meta?.label ?? formatFieldLabel(shortKey)
      const dedupeKey = multiElement ? `${elId}:${label}` : label
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      const fallbackUnit = typeof v === 'number' ? FIELD_UNIT_OVERRIDES[shortKey.toLowerCase()] : undefined
      const unit = meta?.unit ?? fallbackUnit
      const prefix = multiElement ? `${elId} · ${label}` : label
      items.push(`${prefix}: ${formatDeltaVal(v, unit)}`)
      if (items.length >= limit) return items
    }
  }
  return items
}

interface FrozenDependencyReviewPayload {
  readonly id: string
  readonly origin: DependencyViewItem['origin']
  readonly claimId?: string
  readonly kind: DependencyViewItem['kind']
  readonly targetLine?: string
  readonly reviewFromLine?: string
  readonly keepBaseline?: boolean
  readonly expectedSourceRevision?: number
  readonly expectedEventSeq?: number
  readonly expectedBaseline?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly expectedPresence?: Readonly<Record<string, boolean>>
  readonly elementIds?: readonly string[]
  readonly fields?: readonly string[]
  readonly questionId?: string
  readonly decisionId?: string
}

interface FrozenGapLineReview {
  readonly id: string
  readonly name: string
  readonly revision?: number
  readonly drifts: readonly PropertyDelta[]
  readonly liveBaseline?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly livePresence?: Readonly<Record<string, boolean>>
}

interface FrozenDependencyReviewState {
  readonly payload: FrozenDependencyReviewPayload
  readonly displayStatus: DependencyViewItem['status']
  readonly displayHasClosedSource: boolean
  readonly displayTargetClosedUnmerged: boolean
  readonly displayHistoryGapLines: readonly FrozenGapLineReview[]
  readonly displayDriftSourceName?: string
  readonly displayDrifts: readonly PropertyDelta[]
  readonly displayIsMultiElement: boolean
  readonly displayRecoveryItems: readonly string[]
  readonly displayRecoveryAbsentIds: readonly string[]
  readonly displayBaselineItems: readonly string[]
  readonly openFingerprint: string
}

function dependencyReviewFingerprint(dep: DependencyViewItem): string {
  // Compare only the watched values/presence/drifts (not unrelated `liveSourceRevision` bumps)
  // so unrelated commits on the source branch never trigger a false "Newer values arrived" warning.
  const hasValueBinding = Boolean(dep.liveBaseline || dep.recoveryBaseline || dep.livePresence || dep.recoveryPresence)
  return JSON.stringify({
    status: dep.status,
    liveSourceLine: dep.liveSourceLine,
    ...(hasValueBinding ? {} : { liveSourceRevision: dep.liveSourceRevision, latestEventSeq: dep.matchingEvents?.at(-1)?.seq }),
    liveBaseline: dep.liveBaseline,
    livePresence: dep.livePresence,
    recoveryBaseline: dep.recoveryBaseline,
    recoveryPresence: dep.recoveryPresence,
    baselineDrifts: dep.baselineDrifts,
    historyGapLines: dep.historyGapLines,
    historyGapDetails: dep.historyGapDetails?.map((g) => ({
      line: g.line,
      drifts: g.drifts,
      liveBaseline: g.liveBaseline,
      livePresence: g.livePresence,
    })),
  })
}

function freezeReviewSnapshot(
  dep: DependencyViewItem,
  branches?: readonly BranchRef[],
  currentBranch?: BranchRef | null,
): FrozenDependencyReviewState {
  const latestEv = dep.matchingEvents?.at(-1)
  const rawSourceLine = dep.liveSourceLine ?? dep.baselineDrifts?.[0]?.sourceLine ?? latestEv?.sourceLine ?? (dep.targetLine && dep.targetLine !== 'any' ? dep.targetLine : dep.baselineLine)
  // Claude R11 B2 / Codex R11 B1: Only recapture from the current open branch when a contributing source
  // actually closed WITHOUT merging (`closedBaselineLines` or `state === 'closed'`). When all contributing
  // branches are still open (e.g. history trimmed), omit `reviewFromLine` so open-branch accepted values
  // and provenance stay intact while re-verifying against live open heads!
  const closedUnmerged = new Set<string>(dep.closedBaselineLines ?? [])
  if (branches) {
    for (const b of branches) {
      if (b.state === 'closed') closedUnmerged.add(b.branchId)
    }
  }
  const hasClosedContributor =
    closedUnmerged.size > 0 &&
    ((dep.closedBaselineLines !== undefined && dep.closedBaselineLines.length > 0) ||
      (rawSourceLine !== undefined && rawSourceLine !== 'main' && closedUnmerged.has(rawSourceLine)) ||
      (dep.baselineSourceLines ?? []).some((id) => id !== 'main' && closedUnmerged.has(id)))
  const isOpenReverify = dep.status === 'unverified' && !dep.liveSourceLine && !hasClosedContributor
  const reviewFromLine =
    dep.status === 'unverified' && hasClosedContributor
      ? (currentBranch?.branchId ?? 'main')
      : isOpenReverify
        ? undefined
        : rawSourceLine
  const targetClosedUnmerged =
    dep.targetClosedUnmerged === true ||
    (dep.targetLine !== undefined && dep.targetLine !== 'any' && dep.targetLine !== 'main' && closedUnmerged.has(dep.targetLine))
  const nextTargetLine = dep.status === 'unverified' && targetClosedUnmerged ? undefined : dep.targetLine
  // Codex R12 B3 + Codex R13 B4: Bind BOTH watched values (`expectedBaseline`) AND explicit presence
  // (`expectedPresence`, including absent/deleted elements on closed-source recovery) so any local or peer
  // change after opening the review form refuses cleanly!
  const expectedBaseline = dep.status === 'unverified' && hasClosedContributor ? dep.recoveryBaseline : dep.liveBaseline
  const expectedPresence = dep.status === 'unverified' && hasClosedContributor ? dep.recoveryPresence : dep.livePresence
  // When `liveBaseline` / `recoveryBaseline` or `expectedPresence` is present, bind to exact watched state shown so unrelated commits never block review.
  const expectedSourceRevision =
    expectedBaseline || expectedPresence
      ? undefined
      : dep.status === 'unverified' && (hasClosedContributor || isOpenReverify)
        ? undefined
        : dep.liveSourceRevision ??
          (latestEv && (!reviewFromLine || latestEv.sourceLine === reviewFromLine) && latestEv.sourceRevision > 0
            ? latestEv.sourceRevision
            : undefined)
  // Use the board sequence through which this view was evaluated so already-reverted events never deadlock review (Claude R7 B2).
  const expectedEventSeq = dep.status === 'unverified' && hasClosedContributor ? undefined : (dep.evaluatedAtSeq ?? latestEv?.seq)
  const displayDrifts = [...(dep.baselineDrifts ?? [])]
  const displayDriftSourceName =
    displayDrifts[0]?.sourceBranchName ??
    (dep.liveSourceLine === 'main'
      ? 'Main'
      : branches?.find((b) => b.branchId === dep.liveSourceLine)?.name ?? dep.liveSourceLine)
  const displayIsMultiElement =
    (dep.elementIds?.length ?? 0) > 1 ||
    new Set(displayDrifts.map((d) => d.elementId).filter(Boolean)).size > 1
  const displayRecoveryAbsentIds = Object.entries(dep.recoveryPresence ?? {})
    .filter(([, present]) => present === false)
    .map(([elId]) => elId)
  const gapDetailByLine = new Map((dep.historyGapDetails ?? []).map((g) => [g.line, g] as const))
  const displayHistoryGapLines: FrozenGapLineReview[] = (dep.historyGapLines ?? []).map((lineId) => {
    const detail = gapDetailByLine.get(lineId)
    return {
      id: lineId,
      name: detail?.lineName ?? (lineId === 'main' ? 'Main' : branches?.find((b) => b.branchId === lineId)?.name ?? lineId),
      ...(detail?.revision !== undefined ? { revision: detail.revision } : {}),
      drifts: detail?.drifts ? [...detail.drifts] : [],
      ...(detail?.liveBaseline ? { liveBaseline: detail.liveBaseline } : {}),
      ...(detail?.livePresence ? { livePresence: detail.livePresence } : {}),
    }
  })
  return {
    payload: {
      id: dep.id,
      origin: dep.origin,
      ...(dep.claimId ? { claimId: dep.claimId } : {}),
      kind: dep.kind,
      ...(nextTargetLine ? { targetLine: nextTargetLine } : {}),
      ...(reviewFromLine ? { reviewFromLine } : {}),
      ...(expectedSourceRevision !== undefined ? { expectedSourceRevision } : {}),
      ...(expectedEventSeq !== undefined ? { expectedEventSeq } : {}),
      ...(expectedBaseline ? { expectedBaseline } : {}),
      ...(expectedPresence ? { expectedPresence } : {}),
      ...(dep.elementIds ? { elementIds: [...dep.elementIds] } : {}),
      ...(dep.fields ? { fields: [...dep.fields] } : {}),
      ...(dep.questionId ? { questionId: dep.questionId } : {}),
      ...(dep.decisionId ? { decisionId: dep.decisionId } : {}),
    },
    displayStatus: dep.status,
    displayHasClosedSource: hasClosedContributor,
    displayTargetClosedUnmerged: targetClosedUnmerged,
    displayHistoryGapLines,
    ...(displayDriftSourceName ? { displayDriftSourceName } : {}),
    displayDrifts,
    displayIsMultiElement,
    displayRecoveryItems: summarizeBaseline(dep.recoveryBaseline, dep.baselineFieldMeta, Number.POSITIVE_INFINITY),
    displayRecoveryAbsentIds,
    displayBaselineItems: summarizeBaseline(dep.baseline, dep.baselineFieldMeta),
    openFingerprint: dependencyReviewFingerprint(dep),
  }
}

function DependencyCard({
  dep,
  branches,
  currentBranch,
  canEdit,
  onSelectElements,
  onMarkReviewed,
  onLoadGapLine,
  onRemove,
}: {
  readonly dep: DependencyViewItem
  readonly branches: readonly BranchRef[]
  readonly currentBranch: BranchRef | null
  readonly canEdit: boolean
  readonly onSelectElements: (ids: readonly string[], label?: string) => void
  readonly onMarkReviewed?: (snapshot: FrozenDependencyReviewPayload, updatedAssumption: string) => Promise<void>
  readonly onLoadGapLine?: (lineId: string) => Promise<import('@permitzip/bim-kernel').CoordinationView | undefined>
  readonly onRemove?: (dep: DependencyViewItem) => Promise<void>
}) {
  const [busy, setBusy] = useState<'review' | 'remove' | null>(null)
  const [loadingGapLine, setLoadingGapLine] = useState<string | null>(null)
  const [reviewSnapshot, setReviewSnapshot] = useState<FrozenDependencyReviewState | null>(null)
  const [reviewedAssumption, setReviewedAssumption] = useState(dep.assumption)
  const reviewing = reviewSnapshot !== null
  const reviewFormStale = reviewSnapshot !== null && reviewSnapshot.openFingerprint !== dependencyReviewFingerprint(dep)
  const latest = dep.matchingEvents?.at(-1)
  const liveDrifts = dep.baselineDrifts ?? []
  const baselineItems = summarizeBaseline(dep.baseline, dep.baselineFieldMeta)
  const hasClosedSource = Boolean(dep.closedBaselineLines && dep.closedBaselineLines.length > 0)
  const isMultiElement =
    (dep.elementIds?.length ?? 0) > 1 ||
    new Set(liveDrifts.map((d) => d.elementId).filter(Boolean)).size > 1
  // Codex R12 B1: ALWAYS render authoritative `baselineDrifts` when present (1:1 WYSIWYG with what `Mark reviewed`
  // actually submits via `liveSourceLine` / `liveBaseline` — never substituting an event from another element or branch!).
  const showAuthoritativeDrifts = liveDrifts.length > 0
  const driftSourceName =
    liveDrifts[0]?.sourceBranchName ??
    (dep.liveSourceLine === 'main'
      ? 'Main'
      : branches.find((b) => b.branchId === dep.liveSourceLine)?.name ?? dep.liveSourceLine)
  const hasOtherBranchPendingEvent =
    showAuthoritativeDrifts &&
    dep.liveSourceLine !== undefined &&
    dep.matchingEvents.some((ev) => ev.sourceLine !== dep.liveSourceLine)
  return (
    <div
      className="flex flex-col gap-2 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-3"
      data-testid="coordination-dependency-card"
      data-dep-status={dep.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={dep.status === 'changed' ? 'destructive' : dep.status === 'holds' ? 'secondary' : 'outline'}>
            {dep.status === 'changed'
              ? 'Changed on another branch'
              : dep.status === 'untracked'
                ? 'Not tracked'
                : dep.status === 'unverified'
                  ? dep.sourceRedacted
                    ? 'Restricted branch — unverified'
                    : hasClosedSource
                      ? 'Source branch closed'
                      : 'History incomplete'
                  : 'Holds'}
          </Badge>
          <Badge variant="outline">{dep.origin === 'auto' ? 'Auto-captured' : 'Declared'}</Badge>
        </div>
        <span className="text-xs text-(--mutiny-muted)">{formatRelativeTime(dep.updatedAt)}</span>
      </div>
      <p className="text-sm text-(--mutiny-text) [overflow-wrap:anywhere]">{dep.assumption}</p>
      {dep.fields && dep.fields.length > 0 ? (
        <p className="text-xs text-(--mutiny-muted)">Watching: {dep.fields.map(formatFieldLabel).join(', ')}</p>
      ) : null}
      {dep.status === 'holds' && baselineItems.length > 0 ? (
        <p className="text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]" data-testid="coordination-dep-baseline">
          Current baseline: {baselineItems.join(' · ')}
        </p>
      ) : null}
      {!reviewing && showAuthoritativeDrifts ? (
        <div className="flex flex-col gap-1.5 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) p-2 text-xs">
          <span className="font-medium text-(--mutiny-text)">
            {driftSourceName
              ? `Live values on ${driftSourceName}`
              : 'Live value differs from recorded baseline'}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {liveDrifts.map((d) => (
              <DeltaPill key={`${d.elementId ?? ''}:${d.field}:${String(d.next)}`} delta={d} showElement={isMultiElement} />
            ))}
          </div>
          {hasOtherBranchPendingEvent ? (
            <span className="text-[11px] text-(--mutiny-muted)">
              Additional changes on another branch remain pending after reviewing {driftSourceName ?? 'this branch'}.
            </span>
          ) : null}
        </div>
      ) : !reviewing && latest ? (
        <div className="flex flex-col gap-1.5 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) p-2 text-xs">
          <span className="font-medium text-(--mutiny-text)">
            {latest.deltas.length > 0 && latest.elementLabel ? `${latest.elementLabel} updated` : latest.summary}
          </span>
          {latest.deltas.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {latest.deltas.map((d) => (
                <DeltaPill key={`${d.elementId ?? ''}:${d.field}:${String(d.next)}`} delta={d} showElement={isMultiElement} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {reviewing && reviewSnapshot && canEdit && onMarkReviewed ? (
        <div className="flex flex-col gap-2 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) p-2.5" data-testid="coordination-dep-review-form">
          <Label htmlFor={`coord-review-${dep.id}`} className="text-xs font-medium text-(--mutiny-text)">
            {reviewSnapshot.displayStatus === 'unverified'
              ? reviewSnapshot.displayHasClosedSource
                ? 'Source branch closed without merging — confirm recaptured assumption'
                : 'Re-verify existing baseline against open branches'
              : reviewSnapshot.displayDriftSourceName
                ? `Accepting reviewed values from ${reviewSnapshot.displayDriftSourceName}`
                : 'Update assumption to reflect reviewed values'}
          </Label>
          {reviewSnapshot.displayStatus === 'changed' && reviewSnapshot.displayDrifts.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" data-testid="coordination-dep-review-drifts">
              {reviewSnapshot.displayDrifts.map((d) => (
                <DeltaPill key={`rev:${d.elementId ?? ''}:${d.field}:${String(d.next)}`} delta={d} showElement={reviewSnapshot.displayIsMultiElement} />
              ))}
            </div>
          ) : null}
          {reviewSnapshot.displayStatus === 'unverified' ? (
            <div className="max-h-36 overflow-y-auto pr-0.5 text-xs text-(--mutiny-muted) [overflow-wrap:anywhere]">
              {reviewSnapshot.displayHasClosedSource
                ? reviewSnapshot.displayRecoveryItems.length > 0 || reviewSnapshot.displayRecoveryAbsentIds.length > 0
                  ? [
                      reviewSnapshot.displayRecoveryItems.length > 0
                        ? `Will recapture closed-branch values from ${currentBranch?.name ?? 'Main'}: ${reviewSnapshot.displayRecoveryItems.join(' · ')}`
                        : null,
                      reviewSnapshot.displayRecoveryAbsentIds.length > 0
                        ? `Will record as absent on ${currentBranch?.name ?? 'Main'}: ${reviewSnapshot.displayRecoveryAbsentIds.join(', ')}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join('; ') +
                    `${reviewSnapshot.displayTargetClosedUnmerged ? ' (and clear the closed branch target)' : ''}; values from open branches stay intact.`
                  : `Closed-branch values will recapture from ${currentBranch?.name ?? 'Main'}${reviewSnapshot.displayTargetClosedUnmerged ? ' and clear the closed branch target' : ''}; values from open branches stay intact.`
                : reviewSnapshot.displayBaselineItems.length > 0
                  ? `Preserving recorded baseline: ${reviewSnapshot.displayBaselineItems.join(' · ')}`
                  : 'Re-verifying open branches without overwriting recorded values.'}
            </div>
          ) : null}
          {reviewSnapshot.displayStatus === 'unverified' &&
          !reviewSnapshot.displayHasClosedSource &&
          reviewSnapshot.displayHistoryGapLines.length > 0 ? (
            <div className="flex flex-col gap-2 rounded border border-(--mutiny-border) bg-(--mutiny-panel) p-2" data-testid="coordination-dep-gap-actions">
              <p className="text-[11px] text-(--mutiny-muted)">
                History gap detected. Review the live differences below to adopt a branch or keep your current baseline:
              </p>
              {reviewSnapshot.displayHistoryGapLines.map((gap) => {
                const gapHasSnapshot = Boolean(gap.liveBaseline || gap.livePresence)
                const gapGuards = {
                  ...(reviewSnapshot.payload.expectedEventSeq !== undefined
                    ? { expectedEventSeq: reviewSnapshot.payload.expectedEventSeq }
                    : {}),
                  ...(gap.liveBaseline ? { expectedBaseline: gap.liveBaseline } : {}),
                  ...(gap.livePresence ? { expectedPresence: gap.livePresence } : {}),
                  ...(!gapHasSnapshot && gap.revision !== undefined ? { expectedSourceRevision: gap.revision } : {}),
                }
                const buildGapPayload = (keepBaseline?: boolean): FrozenDependencyReviewPayload => {
                  const {
                    expectedBaseline: _eb,
                    expectedPresence: _ep,
                    expectedSourceRevision: _er,
                    expectedEventSeq: _es,
                    ...basePayload
                  } = reviewSnapshot.payload
                  return {
                    ...basePayload,
                    reviewFromLine: gap.id,
                    ...(keepBaseline ? { keepBaseline: true } : { keepBaseline: undefined }),
                    ...gapGuards,
                  }
                }
                return (
                  <div key={gap.id} className="flex flex-col gap-1.5 rounded border border-(--mutiny-border) bg-(--mutiny-subtle) p-2">
                    <span className="text-xs font-medium text-(--mutiny-text) [overflow-wrap:anywhere]">{gap.name}</span>
                    {gap.drifts.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5" data-testid={`coordination-dep-gap-drifts-${gap.id}`}>
                        {gap.drifts.map((d) => (
                          <DeltaPill
                            key={`gap:${gap.id}:${d.elementId ?? ''}:${d.field}:${String(d.next)}`}
                            delta={d}
                            showElement={reviewSnapshot.displayIsMultiElement || new Set(gap.drifts.map((x) => x.elementId).filter(Boolean)).size > 1}
                          />
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-(--mutiny-muted)">
                        {gapHasSnapshot
                          ? `Live values on ${gap.name} match your recorded baseline.`
                          : `Live values on ${gap.name} were not preloaded yet. Load the live diff before adopting or keeping your baseline.`}
                      </span>
                    )}
                    <div className="flex flex-wrap items-center gap-1">
                      {!gapHasSnapshot && onLoadGapLine ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[11px]"
                          disabled={busy !== null || loadingGapLine !== null}
                          data-testid={`coordination-dep-gap-load-${gap.id}`}
                          onClick={() => {
                            setLoadingGapLine(gap.id)
                            void onLoadGapLine(gap.id)
                              .then((nextView) => {
                                const refreshed = nextView?.dependencies.find((d) => d.id === dep.id)
                                if (refreshed) {
                                  setReviewSnapshot(freezeReviewSnapshot(refreshed, branches, currentBranch))
                                }
                              })
                              .catch((err: unknown) =>
                                toast.error(err instanceof Error ? err.message : `Could not load live diff for ${gap.name}.`),
                              )
                              .finally(() => setLoadingGapLine(null))
                          }}
                        >
                          {loadingGapLine === gap.id ? 'Loading…' : 'Load live diff'}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy !== null || loadingGapLine !== null || !gapHasSnapshot || reviewFormStale || !reviewedAssumption.trim()}
                        data-testid={`coordination-dep-gap-adopt-${gap.id}`}
                        onClick={() => {
                          setBusy('review')
                          void onMarkReviewed(buildGapPayload(false), reviewedAssumption.trim())
                            .then(() => setReviewSnapshot(null))
                            .catch((err: unknown) => toast.error(err instanceof Error ? err.message : `Could not adopt ${gap.name}.`))
                            .finally(() => setBusy(null))
                        }}
                      >
                        Adopt {gap.name}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy !== null || loadingGapLine !== null || !gapHasSnapshot || reviewFormStale || !reviewedAssumption.trim()}
                        data-testid={`coordination-dep-gap-keep-${gap.id}`}
                        onClick={() => {
                          setBusy('review')
                          void onMarkReviewed(buildGapPayload(true), reviewedAssumption.trim())
                            .then(() => setReviewSnapshot(null))
                            .catch((err: unknown) => toast.error(err instanceof Error ? err.message : 'Could not keep baseline.'))
                            .finally(() => setBusy(null))
                        }}
                      >
                        Keep my baseline
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}
          {reviewFormStale ? (
            <p className="rounded border border-(--mutiny-border) bg-(--mutiny-panel) px-2 py-1 text-[11px] text-(--mutiny-text)" data-testid="coordination-dep-review-stale">
              Newer values arrived since you opened this review. Cancel and reopen to review the latest values before saving.
            </p>
          ) : null}
          <Input
            id={`coord-review-${dep.id}`}
            value={reviewedAssumption}
            onChange={(e) => setReviewedAssumption(e.target.value)}
            placeholder="Update design basis for the reviewed values…"
            data-testid="coordination-dep-review-input"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={busy !== null || reviewFormStale || !reviewedAssumption.trim()}
              data-testid="coordination-dep-save-review"
              onClick={() => {
                if (!reviewSnapshot) return
                setBusy('review')
                void onMarkReviewed(reviewSnapshot.payload, reviewedAssumption.trim())
                  .then(() => setReviewSnapshot(null))
                  .catch((err: unknown) => toast.error(err instanceof Error ? err.message : 'Could not save reviewed baseline.'))
                  .finally(() => setBusy(null))
              }}
            >
              {busy === 'review' ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
              {reviewSnapshot.displayStatus === 'unverified' &&
              !reviewSnapshot.displayHasClosedSource &&
              reviewSnapshot.displayHistoryGapLines.length > 0
                ? 'Verify unchanged'
                : 'Save reviewed baseline'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={busy !== null}
              onClick={() => {
                setReviewedAssumption(dep.assumption)
                setReviewSnapshot(null)
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <ActorLabel actor={dep.actor} />
        <div className="flex flex-wrap items-center gap-1">
          {dep.elementIds && dep.elementIds.length > 0 ? (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs whitespace-nowrap" onClick={() => onSelectElements(dep.elementIds ?? [], dep.assumption)}>
              <Crosshair className="size-3.5" aria-hidden />
              Select ({dep.elementIds.length})
            </Button>
          ) : null}
          {canEdit && (dep.canManage ?? true) && (dep.status === 'changed' || (dep.status === 'unverified' && !dep.sourceRedacted)) && onMarkReviewed && !reviewing ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs whitespace-nowrap"
              disabled={busy !== null}
              data-testid="coordination-dep-mark-reviewed"
              onClick={() => {
                setReviewedAssumption(dep.assumption)
                setReviewSnapshot(freezeReviewSnapshot(dep, branches, currentBranch))
              }}
            >
              <Check className="size-3.5" aria-hidden />
              {dep.status === 'unverified' ? 'Re-verify baseline' : 'Mark reviewed'}
            </Button>
          ) : null}
          {canEdit && (dep.canManage ?? true) && onRemove ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs whitespace-nowrap"
              disabled={busy !== null}
              data-testid="coordination-dep-remove"
              onClick={() => {
                setBusy('remove')
                void onRemove(dep)
                  .catch((err: unknown) => toast.error(err instanceof Error ? err.message : 'Could not remove dependency.'))
                  .finally(() => setBusy(null))
              }}
            >
              {busy === 'remove' ? <Spinner /> : <X className="size-3.5" aria-hidden />}
              Remove
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/**
 * Right-rail coordination drawer (#2793): shows who owns work across branches,
 * what changed on other branches with exact old->new values, and which sourced
 * decisions actually need confirmation from this person.
 */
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

  const unseenChanges = useMemo(() => (ready ? ready.view.relevantChanges.filter((r) => r.unseen) : []), [ready])
  const pendingDecisions = useMemo(() => (ready ? ready.view.pendingConfirmations : []), [ready])
  const actionablePendingDecisions = useMemo(() => pendingDecisions.filter((d) => d.canConfirm), [pendingDecisions])
  const flaggedDepsWithoutEvent = useMemo(() => {
    if (!ready) return []
    const unseenDepIds = new Set(unseenChanges.map((r) => r.dependencyId).filter(Boolean))
    return ready.view.dependencies.filter(
      (d) => (d.status === 'changed' || d.status === 'unverified') && !unseenDepIds.has(d.id),
    )
  }, [ready, unseenChanges])
  const filteredDependencies = useMemo(() => {
    if (!ready) return []
    if (!query) return ready.view.dependencies
    return ready.view.dependencies.filter((d) =>
      `${d.assumption} ${(d.fields ?? []).join(' ')} ${(d.elementIds ?? []).join(' ')} ${d.actor.name} ${d.actor.personName ?? ''} ${d.status}`
        .toLowerCase()
        .includes(query),
    )
  }, [ready, query])
  const filteredRelevantChanges = useMemo(() => {
    if (!ready) return []
    if (!query) return ready.view.relevantChanges
    return ready.view.relevantChanges.filter((r) =>
      `${r.event.summary} ${r.sourceLineName} ${r.reason} ${r.assumption ?? ''} ${r.event.actor.name} ${r.event.actor.personName ?? ''} ${r.event.elementLabel ?? ''}`
        .toLowerCase()
        .includes(query),
    )
  }, [ready, query])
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

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3"
      data-testid="agent-coordination-drawer"
      role="region"
      aria-label="Cross-branch coordination"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !claimFormOpen && !depFormOpen && !decisionFormOpen) {
          onClose()
        }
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
                { id: 'changes' as const, label: 'Changes', count: ready.view.dependencies.length + ready.view.relevantChanges.length },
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
          {/* Pinned Needs Attention block — strictly scoped to items needing THIS person, collapsible & height-bounded so tab content stays above the fold */}
          {actionablePendingDecisions.length > 0 || unseenChanges.length > 0 || flaggedDepsWithoutEvent.length > 0 ? (
            <section className="flex flex-col gap-2" aria-label="Needs your attention" data-testid="coordination-attention">
              <div className="flex items-center justify-between gap-1.5">
                <h3 className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-(--mutiny-text)">
                  <Sparkles className="size-3.5 shrink-0 text-(--mutiny-text)" aria-hidden />
                  Needs you
                  <Badge variant="default" className="tabular-nums">
                    {actionablePendingDecisions.length + unseenChanges.length + flaggedDepsWithoutEvent.length}
                  </Badge>
                </h3>
                <div className="flex shrink-0 items-center gap-0.5">
                  {unseenChanges.length > 0 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 whitespace-nowrap px-1.5 text-[11px]"
                      onClick={() => {
                        void board.acknowledge(ready.view.latestSeq).catch((err: unknown) => {
                          toast.error(err instanceof Error ? err.message : 'Could not mark updates seen.')
                        })
                      }}
                      data-testid="coordination-mark-all-seen"
                    >
                      {unseenChanges.length === 1 ? 'Mark seen' : `Mark ${unseenChanges.length} seen`}
                    </Button>
                  ) : null}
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
                <div className="flex max-h-60 flex-col gap-2 overflow-y-auto pr-0.5">
                  {unseenChanges.map((item) => (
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

                  {flaggedDepsWithoutEvent.map((dep) => (
                    <div
                      key={`attn-dep-${dep.id}`}
                      className="flex flex-col gap-1.5 rounded-lg border border-(--mutiny-border) bg-(--mutiny-panel) p-2.5"
                      data-testid="coordination-attention-dep"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant={dep.status === 'changed' ? 'destructive' : 'outline'}>
                          {dep.status === 'changed'
                            ? 'Changed on another branch'
                            : dep.sourceRedacted
                              ? 'Restricted branch — unverified'
                              : dep.closedBaselineLines && dep.closedBaselineLines.length > 0
                                ? 'Source branch closed'
                                : 'Needs verification'}
                        </Badge>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-xs"
                          onClick={() => setTab('changes')}
                        >
                          {dep.status === 'changed' ? 'Review' : 'Inspect'}
                        </Button>
                      </div>
                      <p className="text-xs text-(--mutiny-text) [overflow-wrap:anywhere]">{dep.assumption}</p>
                    </div>
                  ))}

                  {actionablePendingDecisions.map((dec) => (
                    <DecisionConfirmationCard
                      key={`${dec.id}:${dec.seq}`}
                      decision={dec}
                      canEdit={canEdit}
                      defaultExpanded={false}
                      onConfirm={async (id, outcome, expectedSeq, note, shareSource) => {
                        const got = await board.confirmDecision(id, outcome, expectedSeq, note, shareSource)
                        return got.message
                      }}
                      onSelectElements={onSelectElements}
                    />
                  ))}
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
                      branches={branches}
                      currentBranch={currentBranch}
                      canEdit={canEdit}
                      onSelectElements={onSelectElements}
                      onMarkReviewed={async (snapshot, updatedAssumption) => {
                        await board.recordDependency({
                          ...snapshot,
                          assumption: updatedAssumption,
                        })
                        toast.success('Updated dependency baseline after review.')
                      }}
                      onLoadGapLine={async (lineId) => {
                        const res = await board.loadLine(lineId)
                        return res.view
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
                <h4 className="text-xs font-semibold text-(--mutiny-muted)">Relevant cross-branch updates</h4>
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
                    .filter((d) => Boolean(query) || !attentionOpen || !actionablePendingDecisions.some((a) => a.id === d.id))
                    .map((dec) => (
                      <DecisionConfirmationCard
                        key={`${dec.id}:${dec.seq}`}
                        decision={dec}
                        canEdit={canEdit}
                        onConfirm={async (id, outcome, expectedSeq, note, shareSource) => {
                          const got = await board.confirmDecision(id, outcome, expectedSeq, note, shareSource)
                          return got.message
                        }}
                        onSelectElements={onSelectElements}
                      />
                    ))}
                  {!query &&
                  attentionOpen &&
                  actionablePendingDecisions.length > 0 &&
                  filteredPendingDecisions.every((d) => actionablePendingDecisions.some((a) => a.id === d.id)) &&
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

          <p className="pt-1 text-[11px] leading-relaxed text-(--mutiny-muted)">{ready.view.note}</p>
          </div>
        </div>
      ) : null}
    </div>
  )
}
