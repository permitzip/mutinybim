'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Focus,
  GitBranch,
  Layers3,
  Lock,
  Plus,
  ShieldCheck,
  Unlock,
  UserCheck,
} from 'lucide-react'
import {
  constructionStages,
  currentCodesFor,
  elementsOfKind,
  elementValues,
  organizationOf,
  sheetsShowingElements,
  stageMembersOf,
  type ModelState,
  type Question,
} from '@permitzip/bim-kernel'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { ProvenanceStorybook } from '../checklist/ProvenanceStorybook'
import { PriceWith } from '../schedules/PriceWith'
import type { ProjectHubSection, SubmitCommand } from '../views-sheets/types'
import { InteractiveGantt } from './InteractiveGantt'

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
  readonly focusRecordId?: string | null
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenSheet: (sheetId: string) => void
  readonly onOpenView: (viewId: string) => void
  readonly onOpenDialog: (dialog: HubDialogRequest) => void
}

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

function readSubmittalsAndDivergences(model: ModelState | null): {
  readonly submittals: readonly SubmittalRecord[]
  readonly divergences: readonly DivergenceRecord[]
} {
  if (!model) return { submittals: [], divergences: [] }
  const submittals: SubmittalRecord[] = []
  const divergences: DivergenceRecord[] = []
  for (const raw of elementValues(model.elements)) {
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
 * Full-width Procore-style Project Hub workspace tab.
 * Navigation lives in the main collapsible left rail (`SurfaceRail` › Project Hub) so there is never a double sidebar.
 */
export function ProjectHubSurface({
  projectId,
  model,
  section,
  canEdit,
  blockedReason,
  submit,
  selectedIds,
  focusRecordId = null,
  onShowInModel,
  onOpenSheet,
  onOpenView,
  onOpenDialog,
}: Props) {
  const host = useEditorHost()
  const stages = useMemo(() => (model ? constructionStages(model.elements) : []), [model])
  const members = useMemo(() => (model ? stageMembersOf(model.elements) : null), [model])
  const org = useMemo(() => (model ? organizationOf(model) : null), [model])
  const questions = useMemo(() => (model ? elementsOfKind(model.elements, 'question') : []), [model])
  const { submittals, divergences } = useMemo(() => readSubmittalsAndDivergences(model), [model])
  const sheets = useMemo(() => (model ? elementsOfKind(model.elements, 'sheet').filter((s) => !s.deleted) : []), [model])
  const views = useMemo(() => (model ? elementsOfKind(model.elements, 'view').filter((v) => !v.deleted) : []), [model])
  const codes = useMemo(() => (model ? currentCodesFor(model).codesOfRecord : []), [model])

  const elementIdsByStage = useMemo(() => {
    const m = new Map<string, readonly string[]>()
    if (!members) return m
    for (const [sid, set] of members.byStage.entries()) m.set(String(sid), [...set])
    return m
  }, [members])

  const phases = useMemo(() => (org?.phases ?? []).map((p) => ({ id: String(p.id), name: p.entry.name })), [org])

  const sheetByNumber = (num: string) => sheets.find((s) => s.number === num)?.id ?? null
  const qtoScheduleId = useMemo(
    () => views.find((v) => v.viewType === 'schedule' && v.props?.scheduleV2?.groups?.[0]?.path === 'qto.code')?.id ?? null,
    [views],
  )

  const [changeOrders, setChangeOrders] = useState<readonly LocalChangeOrderRow[]>([])
  const [responsibilities, setResponsibilities] = useState<readonly LocalResponsibilityRow[]>([])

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

  const g721 = sheetByNumber('G-721')
  const g901 = sheetByNumber('G-901')
  const g902 = sheetByNumber('G-902')

  return (
    <div className="h-full w-full min-w-0 overflow-y-auto bg-background p-6 text-foreground" data-testid="project-hub-surface">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-6">
        {section === 'schedule' && (
          <section className="flex flex-col gap-5" data-testid="hub-section-schedule">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
              <div>
                <h1 className="text-lg font-semibold">4D Schedule, CPM Gantt &amp; Project Phases</h1>
                <p className="text-xs text-muted-foreground">
                  Drag bars to reschedule, drag edges to resize, drag rows to reorder, or click any bar to edit FS/SS/FF/SF links, baseline, and recorded progress.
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

            <InteractiveGantt
              model={model}
              stages={stages}
              phases={phases}
              elementIdsByStage={elementIdsByStage}
              canEdit={canEdit}
              blockedReason={blockedReason}
              submit={submit}
              selectedIds={selectedIds}
              onShowInModel={onShowInModel}
            />
          </section>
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

        {section === 'storybook' && (
          <section className="flex flex-col gap-4" data-testid="hub-section-storybook">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
              <div>
                <h1 className="flex items-center gap-2 text-lg font-semibold">
                  <BookOpen className="size-4 text-primary" aria-hidden />
                  Storybook &amp; Engineering Decisions
                </h1>
                <p className="text-xs text-muted-foreground">
                  Chronological audit trail of locked determinations, basis-of-design rationale, requirement overrides, and script provenance — linked to 3D elements and sheets.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {g902 && (
                  <Button size="sm" variant="outline" onClick={() => onOpenSheet(g902)}>
                    <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
                    Open Sheet G-902 (BEP)
                  </Button>
                )}
              </div>
            </div>
            <ProvenanceStorybook
              model={model}
              onSelect={(ids) => onShowInModel(ids, 'Storybook decision')}
              onOpenSheet={onOpenSheet}
              focusRecordId={focusRecordId}
            />
          </section>
        )}

        {section === 'coordination' && (
          <CoordinationHubSection
            model={model}
            questions={questions}
            submittals={submittals}
            divergences={divergences}
            g902={g902}
            focusRecordId={focusRecordId}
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
    </div>
  )
}

function CoordinationHubSection({
  model,
  questions,
  submittals,
  divergences,
  g902,
  focusRecordId,
  onShowInModel,
  onOpenSheet,
  onOpenDialog,
}: {
  readonly model: ModelState | null
  readonly questions: readonly Question[]
  readonly submittals: readonly SubmittalRecord[]
  readonly divergences: readonly DivergenceRecord[]
  readonly g902: string | null
  readonly focusRecordId: string | null
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenSheet: (sheetId: string) => void
  readonly onOpenDialog: (dialog: HubDialogRequest) => void
}) {
  const splitIds = (ids: readonly string[]) => {
    const live: string[] = []
    const orphaned: string[] = []
    for (const id of ids) {
      const el = model?.elements[id]
      if (el && !(el as { deleted?: boolean }).deleted) live.push(id)
      else orphaned.push(id)
    }
    return { live, orphaned }
  }

  const renderSheetChips = (ids: readonly string[], recordId: string) => {
    if (!model || ids.length === 0) return null
    const matchedSheets = sheetsShowingElements(model, ids).slice(0, 5)
    if (matchedSheets.length === 0) return null
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <span className="text-[10px] font-medium text-muted-foreground">Sheets:</span>
        {matchedSheets.map((s) => (
          <Button
            key={s.sheetId}
            size="sm"
            variant="secondary"
            className="h-5 px-1.5 font-mono text-[10px]"
            title={`Open Sheet ${s.sheetNumber} — ${s.sheetTitle}`}
            onClick={() => onOpenSheet(s.sheetId)}
            data-testid={`hub-coord-sheet-${recordId}-${s.sheetId}`}
          >
            {s.sheetNumber}
          </Button>
        ))}
      </div>
    )
  }

  return (
    <section className="flex flex-col gap-6" data-testid="hub-section-coordination">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div>
          <h1 className="text-lg font-semibold">RFIs, Submittals, Divergences &amp; Coordination</h1>
          <p className="text-xs text-muted-foreground">
            Construction administration records anchored directly to live 3D model elements, sheets, and specification sections.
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
                <TableHead>Question / RFI &amp; Linked Sheets</TableHead>
                <TableHead>Asked Of</TableHead>
                <TableHead>Due / Status</TableHead>
                <TableHead className="text-right">3D Focus</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {questions.map((q) => {
                const ids = q.anchor.elementIds ?? []
                const { live, orphaned } = splitIds(ids)
                const focused = focusRecordId === q.id
                return (
                  <TableRow
                    key={q.id}
                    className={focused ? 'bg-primary/10 ring-1 ring-primary/40' : undefined}
                    data-testid={`hub-rfi-row-${q.id}`}
                  >
                    <TableCell className="font-medium">
                      <div>{q.number}</div>
                      {q.blocksIssue && <Badge variant="destructive" className="mt-1 text-[10px]">Blocks issue</Badge>}
                      {focused && <Badge variant="default" className="mt-1 text-[10px]">Linked from sheet</Badge>}
                    </TableCell>
                    <TableCell className="max-w-xl text-xs">
                      <div>{q.text}</div>
                      {orphaned.length > 0 && (
                        <Badge variant="destructive" className="mt-1 gap-1 text-[10px]">
                          <AlertTriangle className="size-2.5" aria-hidden />
                          {orphaned.length} orphaned anchor{orphaned.length === 1 ? '' : 's'} (deleted)
                        </Badge>
                      )}
                      {renderSheetChips(live, q.id)}
                    </TableCell>
                    <TableCell className="text-xs">{q.askOf}</TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="secondary">{q.status}</Badge>
                      {q.closeBy && <div className="mt-0.5 text-[11px] text-muted-foreground">Due {q.closeBy}</div>}
                    </TableCell>
                    <TableCell className="text-right">
                      {live.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => onShowInModel(live, q.number ?? q.id)}>
                          <Focus className="size-3.5" data-icon="inline-start" />
                          Focus {live.length} in 3D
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
                <TableHead>Submittal &amp; Linked Sheets</TableHead>
                <TableHead>Spec Refs</TableHead>
                <TableHead>Review State</TableHead>
                <TableHead className="text-right">3D Focus</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {submittals.map((sub) => {
                const { live, orphaned } = splitIds(sub.elementIds)
                const focused = focusRecordId === sub.id
                return (
                  <TableRow
                    key={sub.id}
                    className={focused ? 'bg-primary/10 ring-1 ring-primary/40' : undefined}
                    data-testid={`hub-submittal-row-${sub.id}`}
                  >
                    <TableCell className="font-medium">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>
                          {sub.title} {sub.revision ? <span className="text-xs text-muted-foreground">({sub.revision})</span> : null}
                        </span>
                        {focused && <Badge variant="default" className="text-[10px]">Linked from sheet</Badge>}
                      </div>
                      {sub.notes && <div className="mt-0.5 text-xs font-normal text-muted-foreground">{sub.notes}</div>}
                      {orphaned.length > 0 && (
                        <Badge variant="destructive" className="mt-1 gap-1 text-[10px]">
                          <AlertTriangle className="size-2.5" aria-hidden />
                          {orphaned.length} orphaned anchor{orphaned.length === 1 ? '' : 's'} (deleted)
                        </Badge>
                      )}
                      {renderSheetChips(live, sub.id)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{sub.requirementRefs.join(', ') || '—'}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 className="size-3" aria-hidden />
                        {(sub.state ?? 'submitted').replace(/_/g, ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {live.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => onShowInModel(live, sub.title)}>
                          <Focus className="size-3.5" data-icon="inline-start" />
                          Focus {live.length} in 3D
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
            {divergences.map((div) => {
              const { live, orphaned } = splitIds(div.elementIds)
              const focused = focusRecordId === div.id
              return (
                <div
                  key={div.id}
                  className={`flex flex-wrap items-start justify-between gap-3 rounded-md border p-3 ${focused ? 'border-primary bg-primary/10' : 'bg-muted/20'}`}
                  data-testid={`hub-divergence-row-${div.id}`}
                >
                  <div className="flex max-w-2xl flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      <span>{div.approvedLabel}</span>
                      {focused && <Badge variant="default" className="text-[10px]">Linked from sheet</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{div.notes}</p>
                    {div.responsibleParty && (
                      <div className="text-xs">
                        <strong>Responsible party:</strong> {div.responsibleParty}
                        {div.responsibilityNote ? ` — ${div.responsibilityNote}` : ''}
                      </div>
                    )}
                    {orphaned.length > 0 && (
                      <Badge variant="destructive" className="mt-1 w-fit gap-1 text-[10px]">
                        <AlertTriangle className="size-2.5" aria-hidden />
                        {orphaned.length} orphaned anchor{orphaned.length === 1 ? '' : 's'} (deleted)
                      </Badge>
                    )}
                    {renderSheetChips(live, div.id)}
                  </div>
                  {live.length > 0 && (
                    <Button size="sm" variant="outline" onClick={() => onShowInModel(live, div.approvedLabel)}>
                      <Focus className="size-3.5" data-icon="inline-start" />
                      Focus {live.length} in 3D
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
