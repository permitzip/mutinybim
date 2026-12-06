'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  compareModelSnapshots,
  findImpactedSheets,
  type BimElement,
  type BranchRef,
  type ImpactedSheet,
  type ModelDiffSummary,
  type ModelState,
} from '@permitzip/bim-kernel'
import { STATE_AT_MAX_IDS } from '@permitzip/bim-sync/branch-limits'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { Eye, FileText, Focus, GitCompare, X } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/empty'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Spinner } from '../../ui/spinner'
import { applyElementOverrides, buildDiffSolids } from './diff-solids'
import { SheetDiffViewer, type SheetDiffMode } from './SheetDiffViewer'
import { ask, type BranchChannel } from './useBranches'

export type VisualCompareViewer = Pick<
  ModelViewer3D,
  'setRedlineComparison' | 'setRedlineComparisonSide' | 'setHighlight' | 'setFocusIsolation' | 'frameElements'
>

type CompareTarget =
  | { readonly kind: 'main'; readonly label: string }
  | { readonly kind: 'branch'; readonly branchId: string; readonly label: string }

type CompareLoadState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | {
      readonly status: 'ready'
      readonly targetRevision: number
      readonly diff: ModelDiffSummary
      readonly beforeElements: Readonly<Record<string, BimElement | null>>
      readonly afterElements: Readonly<Record<string, BimElement | null>>
      readonly truncated: boolean
    }

const MAIN_VALUE = '__main__'
const SIDES = [
  { side: 'both', label: 'Both' },
  { side: 'before', label: 'Base' },
  { side: 'after', label: 'Target' },
] as const

export interface VisualBranchDiffProps {
  readonly channel: BranchChannel | null
  readonly connected: boolean
  readonly model: ModelState | null
  readonly currentBranch: BranchRef | null
  readonly branches: readonly BranchRef[]
  readonly viewer: VisualCompareViewer | null
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenSheet?: (sheetId: string) => void
}

export function VisualBranchDiff({
  channel,
  connected,
  model,
  currentBranch,
  branches,
  viewer,
  open,
  onOpenChange,
  onShowInModel,
  onOpenSheet,
}: VisualBranchDiffProps) {
  const options = useMemo<readonly { readonly value: string; readonly target: CompareTarget }[]>(() => {
    const list: { value: string; target: CompareTarget }[] = []
    if (currentBranch) {
      list.push({ value: MAIN_VALUE, target: { kind: 'main', label: 'Main' } })
    }
    const openBranches = branches.filter((b) => b.state === 'open' && (!currentBranch || b.branchId !== currentBranch.branchId))
    // Put branches with actual edits (headRevision > baseRevision) first so opening Compare shows a real diff immediately.
    openBranches.sort((a, b) => {
      const aHead = (a as { headRevision?: number }).headRevision
      const bHead = (b as { headRevision?: number }).headRevision
      const aChanged = typeof aHead === 'number' ? aHead > a.baseRevision : false
      const bChanged = typeof bHead === 'number' ? bHead > b.baseRevision : false
      if (aChanged !== bChanged) return aChanged ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const b of openBranches) {
      list.push({ value: b.branchId, target: { kind: 'branch', branchId: b.branchId, label: b.name } })
    }
    return list
  }, [branches, currentBranch])

  const [pickedValue, setPickedValue] = useState<string>('')
  const userPickedRef = useRef(false)
  const autoProbedRef = useRef(false)
  const activeOption = useMemo(
    () => options.find((o) => o.value === pickedValue) ?? options[0] ?? null,
    [options, pickedValue],
  )
  const [side, setSide] = useState<(typeof SIDES)[number]['side']>('both')
  const [sheetMode, setSheetMode] = useState<SheetDiffMode>('overlay')
  const [isolate, setIsolate] = useState(true)
  const [nonce, setNonce] = useState(0)
  const [load, setLoad] = useState<CompareLoadState>({ status: 'idle' })
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<{ readonly elementId: string; readonly nonce: number } | null>(null)

  const retry = useCallback(() => setNonce((n) => n + 1), [])

  const handleSelectOption = useCallback((value: string) => {
    userPickedRef.current = true
    setPickedValue(value)
    setActiveSheetId(null)
    setFocusRequest(null)
  }, [])

  // Reset auto-probe whenever drawer closes
  useEffect(() => {
    if (!open) {
      userPickedRef.current = false
      autoProbedRef.current = false
      setActiveSheetId(null)
      setFocusRequest(null)
    }
  }, [open])

  useEffect(() => {
    if (!open || !connected || !channel || !model || !activeOption) {
      setLoad({ status: 'idle' })
      return
    }
    let live = true
    setLoad({ status: 'loading' })
    const target = activeOption.target
    const fromMsg =
      target.kind === 'main'
        ? ({ model: 'main' as const, revision: 'head' as const })
        : ({ branchId: target.branchId, revision: 'head' as const })
    const stateModel =
      target.kind === 'main' ? ('main' as const) : ({ branchId: target.branchId })

    ask(channel, { type: 'changed_between', from: fromMsg, to: 'head' }, 'changed_between_result')
      .then(async (changed) => {
        if (!live) return
        const ids = changed.ids.slice(0, STATE_AT_MAX_IDS)
        const truncated = changed.ids.length > STATE_AT_MAX_IDS
        if (ids.length === 0) {
          // If the user hasn't explicitly chosen a branch yet and this default copy has 0 diffs, try the next copy that has diffs.
          if (!userPickedRef.current && !autoProbedRef.current && options.length > 1) {
            autoProbedRef.current = true
            for (const candidate of options) {
              if (candidate.value === activeOption.value) continue
              const cFrom =
                candidate.target.kind === 'main'
                  ? ({ model: 'main' as const, revision: 'head' as const })
                  : ({ branchId: candidate.target.branchId, revision: 'head' as const })
              try {
                const probe = await ask(channel, { type: 'changed_between', from: cFrom, to: 'head' }, 'changed_between_result')
                if (!live) return
                if (probe.ids.length > 0) {
                  setPickedValue(candidate.value)
                  return
                }
              } catch {
                // ignore individual branch probe errors
              }
            }
          }
          setLoad({
            status: 'ready',
            targetRevision: model.revision,
            diff: { added: [], modified: [], removed: [], counts: { added: 0, modified: 0, removed: 0, total: 0 }, changedIds: [] },
            beforeElements: {},
            afterElements: {},
            truncated: false,
          })
          return
        }
        const other = await ask(channel, { type: 'state_at', model: stateModel, revision: 'head', ids }, 'state_at_result')
        if (!live) return
        const currentSlice: Record<string, BimElement | null> = {}
        for (const id of ids) currentSlice[id] = model.elements[id] ?? null
        const beforeElements = currentBranch ? other.elements : currentSlice
        const afterElements = currentBranch ? currentSlice : other.elements
        const diff = compareModelSnapshots(beforeElements, afterElements, ids)
        setLoad({ status: 'ready', targetRevision: other.revision, diff, beforeElements, afterElements, truncated })
      })
      .catch((err: unknown) => {
        if (!live) return
        setLoad({ status: 'error', message: err instanceof Error ? err.message : 'Could not compare branches.' })
      })
    return () => {
      live = false
    }
  }, [open, connected, channel, model, activeOption, currentBranch, nonce, options])

  const { beforeModel, afterModel, impactedSheets } = useMemo<{
    readonly beforeModel: ModelState | null
    readonly afterModel: ModelState | null
    readonly impactedSheets: readonly ImpactedSheet[]
  }>(() => {
    if (!open || !model || load.status !== 'ready' || load.diff.changedIds.length === 0) {
      return { beforeModel: null, afterModel: null, impactedSheets: [] }
    }
    const bModel = applyElementOverrides(model, load.beforeElements, load.diff.changedIds)
    const aModel = applyElementOverrides(model, load.afterElements, load.diff.changedIds)
    return {
      beforeModel: bModel,
      afterModel: aModel,
      impactedSheets: findImpactedSheets(bModel, aModel, load.diff),
    }
  }, [open, model, load])

  const activeSheet = useMemo(
    () => (activeSheetId ? impactedSheets.find((s) => s.sheetId === activeSheetId) ?? null : null),
    [activeSheetId, impactedSheets],
  )

  const solids = useMemo(() => {
    if (!open || !model || load.status !== 'ready' || load.diff.changedIds.length === 0) return null
    return buildDiffSolids(model, load.beforeElements, load.afterElements, load.diff.changedIds)
  }, [open, model, load])

  useLayoutEffect(() => {
    if (!viewer) return
    if (!open || load.status !== 'ready' || load.diff.changedIds.length === 0) {
      viewer.setRedlineComparison(null)
      viewer.setHighlight(null)
      if (isolate) viewer.setFocusIsolation(null)
      return
    }
    const idSet = new Set(load.diff.changedIds)
    viewer.setRedlineComparison(solids && solids.geometricCount > 0 ? { before: solids.before, after: solids.after } : null)
    // Do not paint blue hover highlight over the crimson Base / emerald Target diff overlays.
    viewer.setHighlight(null)
    if (isolate) viewer.setFocusIsolation(idSet)
    else viewer.setFocusIsolation(null)
    return () => {
      viewer.setRedlineComparison(null)
      viewer.setHighlight(null)
      viewer.setFocusIsolation(null)
    }
  }, [viewer, open, load, solids, isolate])

  useLayoutEffect(() => {
    if (!viewer || !open) return
    viewer.setRedlineComparisonSide(side)
  }, [viewer, open, side])

  const frameAllChanges = useCallback(() => {
    if (load.status !== 'ready' || load.diff.changedIds.length === 0) return
    setActiveSheetId(null)
    onShowInModel(load.diff.changedIds, `Branch diff (${load.diff.counts.total})`)
    if (viewer) void viewer.frameElements(load.diff.changedIds, true)
  }, [load, onShowInModel, viewer])

  if (!open) return null

  const baseLabel = currentBranch ? (activeOption?.target.label ?? 'Main') : 'Main'
  const targetLabel = currentBranch ? currentBranch.name : (activeOption?.target.label ?? 'Branch')
  const allRows = load.status === 'ready' ? [...load.diff.added, ...load.diff.modified, ...load.diff.removed] : []

  return (
    <>
      {activeSheet && beforeModel && afterModel ? (
        <SheetDiffViewer
          sheet={activeSheet}
          beforeModel={beforeModel}
          afterModel={afterModel}
          baseLabel={baseLabel}
          targetLabel={targetLabel}
          mode={sheetMode}
          onModeChange={(m) => {
            setSheetMode(m)
            if (m === 'overlay') setSide('both')
            else if (m === 'before') setSide('before')
            else if (m === 'after') setSide('after')
          }}
          focusRequest={focusRequest}
          onClose={() => {
            setActiveSheetId(null)
            setFocusRequest(null)
          }}
          {...(onOpenSheet
            ? {
                onOpenSheet: (sheetId: string) => {
                  setActiveSheetId(null)
                  onOpenSheet(sheetId)
                },
              }
            : {})}
        />
      ) : null}

      <aside
        aria-label="Visual branch comparison"
        data-testid="visual-branch-diff-drawer"
        className="pointer-events-auto absolute right-3 top-3 z-30 flex max-h-[82vh] w-96 flex-col rounded-md border border-border bg-background text-foreground shadow-md"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <GitCompare className="size-4 text-muted-foreground" aria-hidden />
            <span>Compare branches</span>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)} aria-label="Close branch comparison">
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex flex-col gap-2 border-b border-border px-3 py-2 text-xs">
          {options.length === 0 ? (
            <p className="text-muted-foreground">No other open working copies to compare yet. Create a branch to compare changes.</p>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-muted-foreground">Compare with</span>
                <Select value={activeOption?.value ?? ''} onValueChange={handleSelectOption}>
                  <SelectTrigger className="h-7 flex-1 text-xs" data-testid="visual-branch-diff-select">
                    <SelectValue placeholder="Choose branch" />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.target.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                <span className="truncate">
                  {baseLabel} → <strong className="font-medium text-foreground">{targetLabel}</strong>
                </span>
                {load.status === 'ready' ? <span>Rev {load.targetRevision}</span> : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex items-center gap-1" role="group" aria-label="Comparison outlines">
                  {SIDES.map(({ side: value, label }) => (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant={side === value ? 'secondary' : 'outline'}
                      className="h-6 px-2 text-xs"
                      aria-pressed={side === value}
                      onClick={() => {
                        setSide(value)
                        if (activeSheetId) {
                          setSheetMode(value === 'both' ? 'overlay' : value)
                        }
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-xs"
                    disabled={load.status !== 'ready' || load.diff.changedIds.length === 0}
                    onClick={frameAllChanges}
                    data-testid="visual-branch-diff-frame"
                  >
                    <Focus className="mr-1 size-3" aria-hidden />
                    Frame
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={isolate ? 'secondary' : 'outline'}
                    className="h-6 px-2 text-xs"
                    aria-pressed={isolate}
                    onClick={() => {
                      const next = !isolate
                      setIsolate(next)
                      if (next && load.status === 'ready' && load.diff.changedIds.length > 0) {
                        setActiveSheetId(null)
                        if (viewer) void viewer.frameElements(load.diff.changedIds, true)
                      }
                    }}
                    data-testid="visual-branch-diff-isolate"
                  >
                    <Eye className="mr-1 size-3" aria-hidden />
                    {isolate ? 'Showing changed' : 'Isolate'}
                  </Button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block size-2 rounded-xs bg-red-600" /> Base
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block size-2 rounded-xs bg-green-600" /> Target
                </span>
                <span className="ml-auto text-[10px]">3D overlays · Click a sheet below for sheet diff</span>
              </div>
            </>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="flex w-full min-w-0 flex-col gap-3 p-3 text-xs">
            {load.status === 'loading' ? (
              <div className="flex items-center gap-2 py-4 text-muted-foreground">
                <Spinner />
                <span>Comparing model records…</span>
              </div>
            ) : load.status === 'error' ? (
              <Alert variant="destructive">
                <AlertTitle>Comparison unavailable</AlertTitle>
                <AlertDescription>{load.message}</AlertDescription>
                <AlertAction>
                  <Button type="button" size="sm" variant="outline" onClick={retry}>
                    Retry
                  </Button>
                </AlertAction>
              </Alert>
            ) : load.status === 'ready' && load.diff.counts.total === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>No differences</EmptyTitle>
                  <EmptyDescription>Both copies currently match on every compared element.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : load.status === 'ready' ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5" data-testid="visual-branch-diff-counts">
                  <Badge variant="secondary">+{load.diff.counts.added} added</Badge>
                  <Badge variant="outline">~{load.diff.counts.modified} modified</Badge>
                  <Badge variant="destructive">-{load.diff.counts.removed} removed</Badge>
                </div>

                {/* Impacted Sheets — engineering legal documents affected by this diff */}
                <div className="flex flex-col gap-1.5" data-testid="visual-branch-diff-impacted-sheets">
                  <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="size-3.5" aria-hidden />
                      Impacted sheets ({impactedSheets.length})
                    </span>
                    {activeSheet ? (
                      <Button type="button" size="sm" variant="ghost" className="h-5 px-1.5 text-[11px]" onClick={() => setActiveSheetId(null)}>
                        Exit sheet diff
                      </Button>
                    ) : null}
                  </div>
                  {impactedSheets.length === 0 ? (
                    <p className="rounded-md border border-dashed border-border px-2 py-1.5 text-[11px] text-muted-foreground">
                      No placed sheets reference these changed elements.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {impactedSheets.map((s) => {
                        const isOpenSheet = activeSheetId === s.sheetId
                        return (
                          <Button
                            key={s.sheetId}
                            type="button"
                            variant={isOpenSheet ? 'secondary' : 'outline'}
                            size="sm"
                            className="h-auto w-full min-w-0 flex-col items-start gap-0.5 overflow-hidden whitespace-normal px-2 py-1.5 text-left"
                            onClick={() => {
                              setActiveSheetId(isOpenSheet ? null : s.sheetId)
                              setFocusRequest(null)
                            }}
                            data-testid={`impacted-sheet-${s.number}`}
                          >
                            <div className="flex w-full min-w-0 items-center justify-between gap-2">
                              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                                <span className="font-mono">{s.number}</span> · {s.name}
                              </span>
                              <Badge variant={isOpenSheet ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                                {isOpenSheet ? 'Viewing diff' : 'Sheet diff'}
                              </Badge>
                            </div>
                            <span className="w-full truncate text-[11px] font-normal text-muted-foreground">
                              {s.reasons[0] ?? `${s.changedElementIds.length} changed element(s)`}
                            </span>
                          </Button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {load.truncated ? (
                  <p className="text-[11px] text-muted-foreground">Showing the first {STATE_AT_MAX_IDS.toLocaleString('en-US')} changed records.</p>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Changed records ({allRows.length})
                  </div>
                  {allRows.map((row) => (
                    <div key={row.id} className="rounded-md border border-border p-2" data-testid="visual-branch-diff-row">
                      <div className="flex items-center justify-between gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-auto justify-start px-1 py-0.5 text-left text-xs font-medium"
                          onClick={() => {
                            if (activeSheetId) {
                              setFocusRequest((prev) => ({ elementId: row.id, nonce: (prev?.nonce ?? 0) + 1 }))
                            } else {
                              onShowInModel([row.id], `${row.label} (${row.status})`)
                            }
                          }}
                        >
                          <span className="truncate">{row.label}</span>
                        </Button>
                        <Badge variant={row.status === 'removed' ? 'destructive' : row.status === 'added' ? 'secondary' : 'outline'}>
                          {row.status}
                        </Badge>
                      </div>
                      <div className="px-1 text-[11px] text-muted-foreground">
                        {row.kind} · <code>{row.id}</code>
                      </div>
                      {row.fields.length > 0 ? (
                        <ul className="mt-1.5 space-y-1 border-t border-border pt-1.5 px-1 text-[11px]">
                          {row.fields.slice(0, 5).map((f) => (
                            <li key={f.path} className="break-words">
                              <span className="font-medium text-foreground">{f.path}</span>:{' '}
                              <span className="text-muted-foreground line-through">{f.before}</span> →{' '}
                              <span className="text-foreground">{f.after}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </aside>
    </>
  )
}
