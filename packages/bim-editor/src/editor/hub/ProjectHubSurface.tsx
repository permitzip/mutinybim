'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  BookOpenCheck,
  Calculator,
  CalendarRange,
  CheckCircle2,
  ExternalLink,
  FilePen,
  FileSpreadsheet,
  GitBranch,
  Layers3,
  Lock,
  MessageSquareWarning,
  Plus,
  ShieldCheck,
  Unlock,
  UserCheck,
} from 'lucide-react'
import {
  constructionStages,
  currentCodesFor,
  elementsOfKind,
  organizationOf,
  stageMembersOf,
  type ConstructionStageElement,
  type ModelState,
  type Question,
} from '@permitzip/bim-kernel'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { PriceWith } from '../schedules/PriceWith'
import { newId, type ProjectHubSection, type SubmitCommand } from '../views-sheets/types'

export type HubDialogRequest =
  | 'phases'
  | 'filters'
  | 'groups'
  | 'codes'
  | 'versions'
  | 'responsibilities'
  | 'change_orders'
  | 'coordination'

interface Props {
  readonly projectId: string
  readonly projectName: string
  readonly model: ModelState | null
  readonly section: ProjectHubSection
  readonly onSectionChange: (section: ProjectHubSection) => void
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  readonly selectedIds: readonly string[]
  readonly onShowInModel: (ids: readonly string[]) => void
  readonly onOpenSheet: (sheetId: string) => void
  readonly onOpenView: (viewId: string) => void
  readonly onOpenDialog: (dialog: HubDialogRequest) => void
}

const NO_PHASE = '__none__'

interface SubmittalRecord {
  readonly id: string
  readonly title: string
  readonly revision?: string
  readonly itemCount: number
  readonly elementIds: readonly string[]
  readonly requirementRefs: readonly string[]
  readonly state?: string
  readonly notes?: string
}

interface DivergenceRecord {
  readonly id: string
  readonly approvedLabel: string
  readonly submittalId?: string
  readonly notes: string
  readonly responsibleParty?: string
  readonly responsibilityNote?: string
  readonly elementIds: readonly string[]
}

interface LocalChangeOrderRow {
  readonly id: string
  readonly title: string
  readonly statusWords: string
  readonly targetWords: string
  readonly waitingWords?: string
  readonly openedByLabel?: string
  readonly addressee?: { readonly label?: string }
}

interface LocalResponsibilityRow {
  readonly id: string
  readonly discipline: string
  readonly assigneeLabel?: string
  readonly scopeLabel?: string
  readonly state?: string
}

function dayMs(iso: string): number {
  return Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
}

function plural(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`
}

function readSubmittalsAndDivergences(model: ModelState | null): {
  readonly submittals: readonly SubmittalRecord[]
  readonly divergences: readonly DivergenceRecord[]
} {
  if (!model) return { submittals: [], divergences: [] }
  const submittals: SubmittalRecord[] = []
  const divergences: DivergenceRecord[] = []
  for (const raw of Object.values(model.elements)) {
    const rec = raw as unknown as Record<string, unknown>
    if (rec.deleted) continue
    if (rec.kind === 'submittal' && typeof rec.submittal === 'object' && rec.submittal !== null) {
      const s = rec.submittal as {
        readonly title?: string
        readonly revision?: string
        readonly items?: readonly { readonly review?: { readonly state?: string; readonly notes?: string } }[]
        readonly offeredFor?: { readonly elementIds?: readonly string[]; readonly requirementRefs?: readonly string[] }
        readonly review?: { readonly state?: string; readonly notes?: string }
      }
      const firstReviewed = s.review ?? s.items?.find((i) => i.review)?.review
      submittals.push({
        id: String(rec.id),
        title: s.title ?? String(rec.id),
        revision: s.revision,
        itemCount: s.items?.length ?? 0,
        elementIds: s.offeredFor?.elementIds ?? [],
        requirementRefs: s.offeredFor?.requirementRefs ?? [],
        state: firstReviewed?.state,
        notes: firstReviewed?.notes,
      })
    } else if (rec.kind === 'divergence' && typeof rec.divergence === 'object' && rec.divergence !== null) {
      const d = rec.divergence as {
        readonly approvedProduct?: { readonly label?: string; readonly submittalId?: string }
        readonly notes?: string
        readonly responsibleParty?: { readonly label?: string }
        readonly responsibilityNote?: string
        readonly designBasis?: { readonly elementIds?: readonly string[] }
      }
      divergences.push({
        id: String(rec.id),
        approvedLabel: d.approvedProduct?.label ?? 'Approved product divergence',
        submittalId: d.approvedProduct?.submittalId,
        notes: d.notes ?? '',
        responsibleParty: d.responsibleParty?.label,
        responsibilityNote: d.responsibilityNote,
        elementIds: d.designBasis?.elementIds ?? [],
      })
    }
  }
  return { submittals, divergences }
}

/**
 * Full-page Procore-style Project Hub tab: unifies 4D Schedule & Gantt, 5D Pricing & Bids,
 * RFIs / Submittals / Divergences, Change Orders, Codes & Responsibilities, and Versions & Work Groups
 * into one dedicated workspace tab alongside 3D, plans, schedules, and sheets.
 */
export function ProjectHubSurface({
  projectId,
  projectName,
  model,
  section,
  onSectionChange,
  canEdit,
  blockedReason,
  submit,
  selectedIds,
  onShowInModel,
  onOpenSheet,
  onOpenView,
  onOpenDialog,
}: Props) {
  const host = useEditorHost()
  const stages = useMemo(() => (model ? constructionStages(model.elements) : []), [model])
  const members = useMemo(() => (model ? stageMembersOf(model.elements) : null), [model])
  const org = useMemo(() => (model ? organizationOf(model) : null), [model])
  const questions = useMemo(
    () => (model ? elementsOfKind(model.elements, 'question') : []),
    [model],
  )
  const { submittals, divergences } = useMemo(() => readSubmittalsAndDivergences(model), [model])
  const sheets = useMemo(
    () => (model ? elementsOfKind(model.elements, 'sheet').filter((s) => !s.deleted) : []),
    [model],
  )
  const views = useMemo(
    () => (model ? elementsOfKind(model.elements, 'view').filter((v) => !v.deleted) : []),
    [model],
  )
  const codes = useMemo(() => (model ? currentCodesFor(model).codesOfRecord : []), [model])

  const sheetByNumber = (num: string) => sheets.find((s) => s.number === num)?.id ?? null
  const qtoScheduleId = useMemo(
    () => views.find((v) => v.viewType === 'schedule' && v.props?.scheduleV2?.groups?.[0]?.path === 'qto.code')?.id ?? null,
    [views],
  )

  const [changeOrders, setChangeOrders] = useState<readonly LocalChangeOrderRow[]>([])
  const [responsibilities, setResponsibilities] = useState<readonly LocalResponsibilityRow[]>([])
  const [newStageName, setNewStageName] = useState('')
  const [stageError, setStageError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const coPort = host.data.changeOrders
    if (coPort) {
      coPort
        .list({ projectId }, {})
        .then((r) => r.json())
        .then((body) => {
          if (!live || typeof body !== 'object' || body === null) return
          const rows = (body as { readonly orders?: readonly LocalChangeOrderRow[] }).orders ?? []
          setChangeOrders(rows)
        })
        .catch(() => {})
    }
    const respPort = host.data.responsibilities
    if (respPort) {
      respPort
        .list({ projectId }, {})
        .then((r) => r.json())
        .then((body) => {
          if (!live || typeof body !== 'object' || body === null) return
          const rows = (body as { readonly responsibilities?: readonly LocalResponsibilityRow[] }).responsibilities ?? []
          setResponsibilities(rows)
        })
        .catch(() => {})
    }
    return () => {
      live = false
    }
  }, [host.data.changeOrders, host.data.responsibilities, projectId])

  const navItems: readonly {
    readonly id: ProjectHubSection
    readonly label: string
    readonly badge?: string
    readonly icon: typeof CalendarRange
  }[] = [
    { id: 'schedule', label: '4D Schedule & Gantt', badge: String(stages.length), icon: CalendarRange },
    { id: 'pricing', label: '5D Pricing & Bids', icon: Calculator },
    {
      id: 'coordination',
      label: 'RFIs & Submittals',
      badge: String(questions.length + submittals.length),
      icon: MessageSquareWarning,
    },
    { id: 'change-orders', label: 'Change Orders', badge: String(changeOrders.length), icon: FilePen },
    { id: 'governance', label: 'Codes & Sign-off', badge: String(codes.length), icon: BookOpenCheck },
    { id: 'versions', label: 'Versions & Groups', badge: String(org?.groups.length ?? 0), icon: GitBranch },
  ]

  const g721 = sheetByNumber('G-721')
  const g901 = sheetByNumber('G-901')
  const g902 = sheetByNumber('G-902')

  return (
    <div className="flex h-full w-full min-w-0 bg-background text-foreground" data-testid="project-hub-surface">
      {/* Left Procore-style vertical module rail */}
      <aside className="flex w-60 shrink-0 flex-col border-r bg-muted/20 p-3">
        <div className="mb-3 px-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Project Hub</div>
          <div className="truncate text-sm font-semibold" title={projectName}>
            {projectName}
          </div>
          {model && (
            <div className="mt-0.5 text-xs text-muted-foreground">
              Model Rev {model.revision} · {Object.keys(model.elements).length.toLocaleString('en-US')} records
            </div>
          )}
        </div>
        <nav className="flex flex-col gap-1" aria-label="Project Hub sections">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = section === item.id
            return (
              <Button
                key={item.id}
                variant={active ? 'secondary' : 'ghost'}
                size="sm"
                className="justify-between px-2.5 text-xs font-medium"
                onClick={() => onSectionChange(item.id)}
                data-testid={`hub-nav-${item.id}`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <Badge variant={active ? 'default' : 'secondary'} className="h-5 px-1.5 text-[10px]">
                    {item.badge}
                  </Badge>
                )}
              </Button>
            )
          })}
        </nav>

        <div className="mt-auto border-t pt-3">
          <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Linked Drawing Sheets
          </div>
          <div className="flex flex-col gap-1">
            {g721 && (
              <Button size="sm" variant="ghost" className="justify-start gap-2 px-2 text-xs" onClick={() => onOpenSheet(g721)}>
                <FileSpreadsheet className="size-3.5 text-muted-foreground" aria-hidden />
                G-721 · 4D Gantt Sheet
              </Button>
            )}
            {g901 && (
              <Button size="sm" variant="ghost" className="justify-start gap-2 px-2 text-xs" onClick={() => onOpenSheet(g901)}>
                <FileSpreadsheet className="size-3.5 text-muted-foreground" aria-hidden />
                G-901 · 5D Budget Sheet
              </Button>
            )}
            {g902 && (
              <Button size="sm" variant="ghost" className="justify-start gap-2 px-2 text-xs" onClick={() => onOpenSheet(g902)}>
                <FileSpreadsheet className="size-3.5 text-muted-foreground" aria-hidden />
                G-902 · BEP Matrix
              </Button>
            )}
          </div>
        </div>
      </aside>

      {/* Main full-page workspace */}
      <main className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-6">
          {section === 'schedule' && (
            <ScheduleHubSection
              model={model}
              stages={stages}
              members={members}
              org={org}
              canEdit={canEdit}
              blockedReason={blockedReason}
              submit={submit}
              selectedIds={selectedIds}
              newStageName={newStageName}
              setNewStageName={setNewStageName}
              stageError={stageError}
              setStageError={setStageError}
              g721={g721}
              onShowInModel={onShowInModel}
              onOpenSheet={onOpenSheet}
              onOpenDialog={onOpenDialog}
            />
          )}

          {section === 'pricing' && (
            <section className="flex flex-col gap-4" data-testid="hub-section-pricing">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                <div>
                  <h1 className="text-lg font-semibold">5D Estimating, Bid Leveling &amp; Pricing Integrity</h1>
                  <p className="text-xs text-muted-foreground">
                    Live quantities come straight from the 3D model; prices stay strictly private in party-scoped books and are never written to the model.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {qtoScheduleId && (
                    <Button size="sm" variant="outline" onClick={() => onOpenView(qtoScheduleId)}>
                      <ExternalLink className="size-3.5" data-icon="inline-start" />
                      Open Takeoff Schedule
                    </Button>
                  )}
                  {g901 && (
                    <Button size="sm" variant="outline" onClick={() => onOpenSheet(g901)}>
                      <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
                      Open Sheet G-901
                    </Button>
                  )}
                </div>
              </div>
              <PriceWith projectId={projectId} model={model} onShowInModel={onShowInModel} />
            </section>
          )}

          {section === 'coordination' && (
            <CoordinationHubSection
              questions={questions}
              submittals={submittals}
              divergences={divergences}
              g902={g902}
              onShowInModel={onShowInModel}
              onOpenSheet={onOpenSheet}
              onOpenDialog={onOpenDialog}
            />
          )}

          {section === 'change-orders' && (
            <section className="flex flex-col gap-4" data-testid="hub-section-change-orders">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                <div>
                  <h1 className="text-lg font-semibold">Change Orders</h1>
                  <p className="text-xs text-muted-foreground">
                    Track design revisions issued to contractors for private quantity-delta pricing and formal acceptance.
                  </p>
                </div>
                <Button size="sm" onClick={() => onOpenDialog('change_orders')}>
                  <Plus className="size-3.5" data-icon="inline-start" />
                  New / Manage Change Orders
                </Button>
              </div>
              {changeOrders.length === 0 ? (
                <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                  No change orders opened yet.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Change Order</TableHead>
                      <TableHead>Revision Scope</TableHead>
                      <TableHead>Addressee</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {changeOrders.map((co) => (
                      <TableRow key={co.id}>
                        <TableCell className="font-medium">
                          <div>{co.title}</div>
                          {co.openedByLabel && <div className="text-xs text-muted-foreground">Opened by {co.openedByLabel}</div>}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{co.targetWords}</TableCell>
                        <TableCell className="text-xs">{co.addressee?.label ?? '—'}</TableCell>
                        <TableCell>
                          <Badge variant="secondary">{co.statusWords}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" onClick={() => onOpenDialog('change_orders')}>
                            Open
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          )}

          {section === 'governance' && (
            <section className="flex flex-col gap-6" data-testid="hub-section-governance">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                <div>
                  <h1 className="text-lg font-semibold">Codes of Record &amp; Discipline Responsibilities</h1>
                  <p className="text-xs text-muted-foreground">
                    Applicable design codes per discipline and the Engineer / Architect of Record accountable for each scope.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => onOpenDialog('codes')}>
                    Edit Codes of Record
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onOpenDialog('responsibilities')}>
                    Manage Responsibilities
                  </Button>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="flex flex-col gap-2 rounded-md border p-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">Codes of Record</h2>
                    <Badge variant="secondary">{codes.length} configured</Badge>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Discipline</TableHead>
                        <TableHead>Code &amp; Edition</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {codes.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={2} className="text-xs text-muted-foreground">
                            No discipline codes set yet. Click &quot;Edit Codes of Record&quot; to configure IBC, IMC, IPC, NEC, or ASHRAE editions.
                          </TableCell>
                        </TableRow>
                      ) : (
                        codes.map((c) => (
                          <TableRow key={c.discipline}>
                            <TableCell className="capitalize">{c.discipline.replace(/_/g, ' ')}</TableCell>
                            <TableCell className="font-medium">
                              {c.instrument} {c.edition}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>

                <div className="flex flex-col gap-2 rounded-md border p-4">
                  <div className="flex items-center justify-between">
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                      <UserCheck className="size-4 text-muted-foreground" aria-hidden />
                      Discipline Responsibilities
                    </h2>
                    <Badge variant="secondary">{responsibilities.length} active</Badge>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Discipline</TableHead>
                        <TableHead>Responsible Party</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {responsibilities.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={3} className="text-xs text-muted-foreground">
                            No discipline leads assigned yet.
                          </TableCell>
                        </TableRow>
                      ) : (
                        responsibilities.map((r) => (
                          <TableRow key={r.id}>
                            <TableCell className="capitalize">{r.discipline.replace(/_/g, ' ')}</TableCell>
                            <TableCell className="font-medium">{r.assigneeLabel ?? 'Project Lead'}</TableCell>
                            <TableCell>
                              <Badge variant="secondary">{r.state ?? 'Accepted'}</Badge>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </section>
          )}

          {section === 'versions' && (
            <section className="flex flex-col gap-6" data-testid="hub-section-versions">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                <div>
                  <h1 className="text-lg font-semibold">Versions, Issued Sets &amp; Work Groups</h1>
                  <p className="text-xs text-muted-foreground">
                    Manage model checkpoints, branches, and scope-based visibility/lock Work Groups independently of 4D project phases.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => onOpenDialog('versions')}>
                    <GitBranch className="size-3.5" data-icon="inline-start" />
                    Save Version / Branch
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onOpenDialog('groups')}>
                    <Layers3 className="size-3.5" data-icon="inline-start" />
                    Manage Work Groups
                  </Button>
                </div>
              </div>

              {org && (
                <div className="rounded-md border p-4">
                  <h2 className="mb-3 text-sm font-semibold">Work Groups (Visibility &amp; Lock Buckets)</h2>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Group</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead>Lock State</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {org.groups.map((g) => (
                        <TableRow key={g.id}>
                          <TableCell className="font-medium">{g.entry.name}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{g.entry.description ?? '—'}</TableCell>
                          <TableCell>
                            <Badge variant={g.entry.locked ? 'destructive' : 'secondary'}>
                              {g.entry.locked ? 'Locked' : 'Unlocked'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!canEdit}
                              onClick={() =>
                                submit(
                                  { type: 'lock_group', groupId: g.id, locked: !g.entry.locked },
                                  `${g.entry.locked ? 'unlock' : 'lock'} ${g.entry.name}`,
                                )
                              }
                            >
                              {g.entry.locked ? <Unlock className="size-3.5" data-icon="inline-start" /> : <Lock className="size-3.5" data-icon="inline-start" />}
                              {g.entry.locked ? 'Unlock' : 'Lock'}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  )
}

function ScheduleHubSection({
  model,
  stages,
  members,
  org,
  canEdit,
  blockedReason,
  submit,
  selectedIds,
  newStageName,
  setNewStageName,
  stageError,
  setStageError,
  g721,
  onShowInModel,
  onOpenSheet,
  onOpenDialog,
}: {
  readonly model: ModelState | null
  readonly stages: readonly ConstructionStageElement[]
  readonly members: ReturnType<typeof stageMembersOf> | null
  readonly org: ReturnType<typeof organizationOf> | null
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  readonly selectedIds: readonly string[]
  readonly newStageName: string
  readonly setNewStageName: (v: string) => void
  readonly stageError: string | null
  readonly setStageError: (v: string | null) => void
  readonly g721: string | null
  readonly onShowInModel: (ids: readonly string[]) => void
  readonly onOpenSheet: (sheetId: string) => void
  readonly onOpenDialog: (dialog: HubDialogRequest) => void
}) {
  const phaseNames = new Map((org?.phases ?? []).map((p) => [p.id, p.entry.name]))
  const dated = stages.filter((s) => s.stage.plannedStart && s.stage.plannedFinish)
  const minMs = dated.length > 0 ? Math.min(...dated.map((s) => dayMs(s.stage.plannedStart!))) : 0
  const maxMs = dated.length > 0 ? Math.max(...dated.map((s) => dayMs(s.stage.plannedFinish!))) : 0
  const spanMs = Math.max(86_400_000, maxMs - minMs)

  const ticks: { label: string; pct: number }[] = []
  if (dated.length > 0) {
    const startDate = new Date(minMs)
    const cursor = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1))
    const fmt = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    while (cursor.getTime() <= maxMs && ticks.length < 16) {
      const pct = Math.max(0, Math.min(100, ((cursor.getTime() - minMs) / spanMs) * 100))
      ticks.push({ label: fmt.format(cursor), pct })
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
  }

  const move = (from: number, to: number) => {
    const ids = stages.map((s) => s.id)
    const [moved] = ids.splice(from, 1)
    if (moved === undefined) return
    ids.splice(to, 0, moved)
    setStageError(submit({ type: 'reorder_construction_stages', stageIds: ids }, 'reorder construction stages'))
  }

  return (
    <section className="flex flex-col gap-6" data-testid="hub-section-schedule">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div>
          <h1 className="text-lg font-semibold">4D Schedule, Construction Stages &amp; Project Phases</h1>
          <p className="text-xs text-muted-foreground">
            Interactive 4D Gantt timeline linked directly to native model elements, Design Phases, and staged 5D takeoffs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => onOpenDialog('phases')}>
            Edit Phases ({org?.phases.length ?? 0})
          </Button>
          <Button size="sm" variant="outline" onClick={() => onOpenDialog('filters')}>
            Phase Filters ({org?.filters.length ?? 0})
          </Button>
          {g721 && (
            <Button size="sm" variant="outline" onClick={() => onOpenSheet(g721)}>
              <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
              Open Sheet G-721
            </Button>
          )}
        </div>
      </div>

      {/* Full-width interactive 4D Gantt Timeline */}
      {dated.length > 0 && (
        <div className="flex flex-col gap-3 rounded-lg border bg-muted/15 p-4" data-testid="hub-gantt-chart">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold">Master 4D Construction Gantt Timeline</span>
            <span className="text-muted-foreground">
              {new Date(minMs).toISOString().slice(0, 10)} → {new Date(maxMs).toISOString().slice(0, 10)}
            </span>
          </div>
          <div className="grid grid-cols-[240px_1fr] items-center gap-3 border-b pb-1 text-[11px] text-muted-foreground">
            <span>Stage &amp; Parent Phase</span>
            <div className="relative h-4">
              {ticks.map((t, i) => (
                <span key={i} className="absolute top-0 -translate-x-1/2 whitespace-nowrap" style={{ left: `${Math.min(96, Math.max(4, t.pct))}%` }}>
                  {t.label}
                </span>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            {stages.map((s) => {
              const ids = [...(members?.byStage.get(s.id) ?? [])]
              const phaseLabel = s.stage.phaseId ? phaseNames.get(s.stage.phaseId) : null
              const hasDates = Boolean(s.stage.plannedStart && s.stage.plannedFinish)
              const leftPct = hasDates ? ((dayMs(s.stage.plannedStart!) - minMs) / spanMs) * 100 : 0
              const widthPct = hasDates ? Math.max(4, ((dayMs(s.stage.plannedFinish!) - dayMs(s.stage.plannedStart!)) / spanMs) * 100) : 0
              const days = hasDates ? Math.max(1, Math.round((dayMs(s.stage.plannedFinish!) - dayMs(s.stage.plannedStart!)) / 86_400_000)) : null
              return (
                <div key={s.id} className="grid grid-cols-[240px_1fr] items-center gap-3 text-xs">
                  <div className="flex items-center justify-between gap-2 truncate">
                    <div className="truncate">
                      <div className="truncate font-medium" title={s.stage.name}>
                        {s.stage.name}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {phaseLabel ?? 'Unlinked phase'} · {plural(ids.length, 'element')}
                      </div>
                    </div>
                    {ids.length > 0 && (
                      <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" onClick={() => onShowInModel(ids)}>
                        3D
                      </Button>
                    )}
                  </div>
                  <div className="relative h-7 rounded bg-muted/50">
                    {hasDates ? (
                      <div
                        className="absolute top-1 bottom-1 flex items-center justify-between overflow-hidden rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground"
                        style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                        title={`${s.stage.name}: ${s.stage.plannedStart} → ${s.stage.plannedFinish} (${days}d)`}
                      >
                        <span className="truncate">
                          {s.stage.plannedStart?.slice(5)} → {s.stage.plannedFinish?.slice(5)} ({days}d)
                        </span>
                      </div>
                    ) : (
                      <span className="flex h-full items-center px-2 text-[11px] text-muted-foreground">No planned dates</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Stage sequence & phase linkage table */}
      <div className="flex flex-col gap-3 rounded-lg border p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Construction Stages</h2>
          {!canEdit && <span className="text-xs text-muted-foreground">{blockedReason}</span>}
        </div>
        {stageError && <p className="text-xs text-destructive">{stageError}</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              <TableHead>Stage Name</TableHead>
              <TableHead>Parent Design Phase</TableHead>
              <TableHead>Planned Window</TableHead>
              <TableHead className="text-right">Elements</TableHead>
              <TableHead className="text-right">Order</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {stages.map((s, i) => {
              const ids = [...(members?.byStage.get(s.id) ?? [])]
              return (
                <TableRow key={s.id}>
                  <TableCell className="text-xs text-muted-foreground">{i + 1}</TableCell>
                  <TableCell>
                    <Input
                      key={`${s.id}:${s.stage.name}`}
                      defaultValue={s.stage.name}
                      disabled={!canEdit}
                      className="h-8 text-xs"
                      onBlur={(e) => {
                        const name = e.target.value.trim()
                        if (name && name !== s.stage.name) setStageError(submit({ type: 'edit_construction_stage', stageId: s.id, name }, `rename stage ${s.stage.name}`))
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <Select
                      value={s.stage.phaseId ?? NO_PHASE}
                      disabled={!canEdit}
                      onValueChange={(v) =>
                        setStageError(
                          submit(
                            { type: 'edit_construction_stage', stageId: s.id, phaseId: v === NO_PHASE ? null : v },
                            `link ${s.stage.name} to phase`,
                          ),
                        )
                      }
                    >
                      <SelectTrigger size="sm" className="h-8 w-52 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_PHASE}>No linked phase</SelectItem>
                        {(org?.phases ?? []).map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.entry.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {s.stage.plannedStart ?? '—'} → {s.stage.plannedFinish ?? '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <Badge variant="secondary">{ids.length}</Badge>
                      {selectedIds.length > 0 && canEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            setStageError(submit({ type: 'set_construction_stage', elementIds: [...selectedIds], stageId: s.id }, `assign selected to ${s.stage.name}`))
                          }
                        >
                          Assign {selectedIds.length}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-0.5">
                      <Button size="icon-sm" variant="ghost" disabled={!canEdit || i === 0} onClick={() => move(i, i - 1)} aria-label="Move earlier">
                        <ArrowUp />
                      </Button>
                      <Button size="icon-sm" variant="ghost" disabled={!canEdit || i === stages.length - 1} onClick={() => move(i, i + 1)} aria-label="Move later">
                        <ArrowDown />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        <form
          className="flex items-center gap-2 pt-2"
          onSubmit={(e) => {
            e.preventDefault()
            const name = newStageName.trim()
            if (!name || !model) return
            const err = submit({ type: 'add_construction_stage', stageId: newId('stage'), name }, `add stage ${name}`)
            setStageError(err)
            if (!err) setNewStageName('')
          }}
        >
          <Input
            value={newStageName}
            onChange={(e) => setNewStageName(e.target.value)}
            placeholder="Add a construction stage (e.g. Phase 3 Commissioning)…"
            disabled={!canEdit}
            className="max-w-md text-xs"
          />
          <Button type="submit" size="sm" disabled={!canEdit || !newStageName.trim()}>
            <Plus className="size-3.5" data-icon="inline-start" />
            Add Stage
          </Button>
        </form>
      </div>
    </section>
  )
}

function CoordinationHubSection({
  questions,
  submittals,
  divergences,
  g902,
  onShowInModel,
  onOpenSheet,
  onOpenDialog,
}: {
  readonly questions: readonly Question[]
  readonly submittals: readonly SubmittalRecord[]
  readonly divergences: readonly DivergenceRecord[]
  readonly g902: string | null
  readonly onShowInModel: (ids: readonly string[]) => void
  readonly onOpenSheet: (sheetId: string) => void
  readonly onOpenDialog: (dialog: HubDialogRequest) => void
}) {
  return (
    <section className="flex flex-col gap-6" data-testid="hub-section-coordination">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div>
          <h1 className="text-lg font-semibold">RFIs, Submittals, Divergences &amp; Coordination</h1>
          <p className="text-xs text-muted-foreground">
            Construction administration records anchored directly to live 3D model elements and specification sections.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => onOpenDialog('coordination')}>
            <ShieldCheck className="size-3.5" data-icon="inline-start" />
            Open Clashes &amp; Checklist
          </Button>
          {g902 && (
            <Button size="sm" variant="outline" onClick={() => onOpenSheet(g902)}>
              <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
              Open Sheet G-902 (BEP)
            </Button>
          )}
        </div>
      </div>

      {/* RFIs & Questions */}
      <div className="rounded-lg border p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">RFIs &amp; Model Questions</h2>
          <Badge variant="secondary">{questions.length}</Badge>
        </div>
        {questions.length === 0 ? (
          <p className="text-xs text-muted-foreground">No open questions or RFIs recorded on this model.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Question / RFI</TableHead>
                <TableHead>Asked Of</TableHead>
                <TableHead>Due / Status</TableHead>
                <TableHead className="text-right">Model</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {questions.map((q) => {
                const ids = q.anchor.elementIds ?? []
                return (
                  <TableRow key={q.id}>
                    <TableCell className="font-medium">
                      <div>{q.number}</div>
                      {q.blocksIssue && <Badge variant="destructive" className="mt-1 text-[10px]">Blocks issue</Badge>}
                    </TableCell>
                    <TableCell className="max-w-lg text-xs">{q.text}</TableCell>
                    <TableCell className="text-xs">{q.askOf}</TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="secondary">{q.status}</Badge>
                      {q.closeBy && <div className="mt-0.5 text-[11px] text-muted-foreground">Due {q.closeBy}</div>}
                    </TableCell>
                    <TableCell className="text-right">
                      {ids.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => onShowInModel(ids)}>
                          Show {ids.length} in 3D
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Submittals */}
      <div className="rounded-lg border p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Vendor Submittals</h2>
          <Badge variant="secondary">{submittals.length}</Badge>
        </div>
        {submittals.length === 0 ? (
          <p className="text-xs text-muted-foreground">No submittals recorded yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Submittal</TableHead>
                <TableHead>Spec Refs</TableHead>
                <TableHead>Review State</TableHead>
                <TableHead className="text-right">Model</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {submittals.map((sub) => (
                <TableRow key={sub.id}>
                  <TableCell className="font-medium">
                    <div>
                      {sub.title} {sub.revision ? <span className="text-xs text-muted-foreground">({sub.revision})</span> : null}
                    </div>
                    {sub.notes && <div className="mt-0.5 text-xs font-normal text-muted-foreground">{sub.notes}</div>}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{sub.requirementRefs.join(', ') || '—'}</TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="gap-1">
                      <CheckCircle2 className="size-3" aria-hidden />
                      {(sub.state ?? 'submitted').replace(/_/g, ' ')}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {sub.elementIds.length > 0 && (
                      <Button size="sm" variant="outline" onClick={() => onShowInModel(sub.elementIds)}>
                        Show {sub.elementIds.length} in 3D
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Cut-Sheet Divergences */}
      <div className="rounded-lg border p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Approved Product / Cut-Sheet Divergences</h2>
          <Badge variant={divergences.length > 0 ? 'destructive' : 'secondary'}>{divergences.length}</Badge>
        </div>
        {divergences.length === 0 ? (
          <p className="text-xs text-muted-foreground">No cut-sheet divergences from basis of design recorded.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {divergences.map((div) => (
              <div key={div.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border bg-muted/20 p-3">
                <div className="flex max-w-2xl flex-col gap-1">
                  <div className="text-sm font-semibold">{div.approvedLabel}</div>
                  <p className="text-xs text-muted-foreground">{div.notes}</p>
                  {div.responsibleParty && (
                    <div className="text-xs">
                      <strong>Responsible party:</strong> {div.responsibleParty}
                      {div.responsibilityNote ? ` — ${div.responsibilityNote}` : ''}
                    </div>
                  )}
                </div>
                {div.elementIds.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => onShowInModel(div.elementIds)}>
                    Inspect {div.elementIds.length} in 3D
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
