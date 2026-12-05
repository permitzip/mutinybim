import { canonicalJson, carryRevision, draftElements, drawView, frameForViewport, freezeElements, lineJoinsOf, resolveViewElement, sheetViewports, viewCropAndWindow, type BimElement, type DrawingItem, type ModelState, type Primitive, type SheetScene, type Vec2 } from '@permitzip/bim-kernel'

export function appliedRevision(item: DrawingItem | null, revision: number): number | undefined {
  const spec = item?.markup
  const at = spec?.revision?.appliedAtRevision
  return spec?.status === 'addressed' && spec.revisionStatus === 'accepted' && at !== undefined && at > 0 && at <= revision ? at : undefined
}

export interface RedlineReviewRequest {
  readonly modelId: string
  readonly sheetId: string
  readonly itemId: string
  readonly at: number
  readonly ids: readonly string[]
}

/** Freeze the selected stroke's accepted target identity, not a mutable live revision proposal. */
export function redlineReviewRequest(model: ModelState, sheetId: string, item: DrawingItem): RedlineReviewRequest | null {
  const at = appliedRevision(item, model.revision)
  const ids = item.markup?.revision?.targetElementIds
  if (at === undefined || !ids?.length || item.deleted || item.shape !== 'markup' || item.ownerId !== sheetId) return null
  return { modelId: model.modelId, sheetId, itemId: item.id, at, ids: [...new Set(ids)] }
}

export function selectedRedlineForRequest(model: ModelState, request: RedlineReviewRequest): DrawingItem | null {
  if (model.modelId !== request.modelId) return null
  const item = model.elements[request.itemId]
  if (item?.kind !== 'drawing_item') return null
  const current = redlineReviewRequest(model, request.sheetId, item)
  return current?.at === request.at && current.ids.length === request.ids.length && current.ids.every((id, i) => id === request.ids[i]) ? item : null
}

/** Only the live sheet fades accepted ink. Print/check-set and agent renders keep their own ink settings. */
export function fadeAppliedMarkups(scene: SheetScene, markups: readonly DrawingItem[]): SheetScene {
  const ids = new Set<string>(markups.filter((item) => appliedRevision(item, scene.revision) !== undefined).map((item) => item.id))
  if (ids.size === 0) return scene
  return {
    ...scene,
    primitives: scene.primitives.map((p) => p.kind === 'stroke' && p.markupId && ids.has(p.markupId)
      ? { ...p, opacity: (p.opacity ?? 1) * 0.5 }
      : p),
  }
}

export type RecordsAt = Readonly<Record<string, BimElement | null>>

export interface RedlineHistory {
  readonly at: number
  /** All records touched from immediately before acceptance through the displayed revision. */
  readonly before: RecordsAt
  /** The named targets as of the application revision, plus context rows when requested by 3D review. */
  readonly after: RecordsAt
  readonly changed: readonly string[]
  readonly verifiedThrough: number
}
type Outline = Extract<Primitive, { kind: 'line' | 'circle' | 'rect' }>
export type RedlineLinework = { readonly before: readonly Outline[]; readonly after: readonly Outline[] }
export const NO_REVIEW_LINES: RedlineLinework = { before: [], after: [] }

const SUPPORTED_TARGETS = new Set(['wall', 'opening', 'space', 'slab', 'ceiling', 'beam', 'column', 'footing', 'part', 'run_segment', 'run_fitting'])
const SUPPORTED_VIEWS = new Set(['floor_plan', 'ceiling_plan', 'section', 'elevation'])

export function liveRecord(record: BimElement | null | undefined): BimElement | null {
  return record && !('deleted' in record && record.deleted) ? record : null
}

function pointKey(p: Vec2): string {
  // Match the precision at which the sheet SVG draws linework.
  return `${p.x.toFixed(2)},${p.y.toFixed(2)}`
}

function outlines(prims: readonly Primitive[]): Map<string, Outline> {
  const map = new Map<string, Outline>()
  for (const p of prims) {
    if (p.noteId) continue
    if (p.kind === 'line') {
      const a = pointKey(p.a)
      const b = pointKey(p.b)
      if (a !== b) map.set(`l:${a < b ? `${a}:${b}` : `${b}:${a}`}`, p)
    } else if (p.kind === 'circle') map.set(`c:${pointKey(p.at)}:${p.r.toFixed(3)}`, p)
    else if (p.kind === 'rect') map.set(`r:${pointKey(p.at)}:${pointKey(p.size)}`, p)
  }
  return map
}

/** Restore just the supplied records, carrying the live drawing indexes across those writes. */
export function restoreRedlineRows(model: ModelState, rows: ReadonlyMap<string, BimElement | null>): ModelState {
  const draft = draftElements(model.elements)
  for (const [id, row] of rows) {
    if (row) draft[id] = row
    else delete draft[id]
  }
  const elements = freezeElements(draft)
  carryRevision(model.elements, elements, rows.keys())
  return { ...model, elements }
}

/** The changed, supported targets must still match exactly what was saved at application. */
export function redlineTargetRows(model: ModelState, sheetId: string, ids: readonly string[], history: RedlineHistory): Map<string, BimElement | null> | null {
  const { before, after, verifiedThrough, at } = history
  const sheet = model.elements[sheetId]
  if (sheet?.kind !== 'sheet' || sheet.deleted || verifiedThrough !== model.revision || at > verifiedThrough) return null
  const targetRows = new Map<string, BimElement | null>()
  for (const id of ids) {
    if (!Object.hasOwn(before, id) || !Object.hasOwn(after, id)) return null
    const a = before[id]
    const b = after[id]
    if (!a && !b) continue
    const kind = a?.kind ?? b?.kind ?? ''
    if (!SUPPORTED_TARGETS.has(kind) || (a && a.id !== id) || (b && b.id !== id) || (a && b && a.kind !== b.kind)) continue
    if (canonicalJson(liveRecord(model.elements[id])) !== canonicalJson(liveRecord(b))) return null
    if (canonicalJson(a ?? null) !== canonicalJson(b ?? null)) targetRows.set(id, a ?? null)
  }
  return targetRows
}

/** Restore historical geometry dependencies too, excluding markup-only writes. */
export function redlineContextRows(model: ModelState, changed: readonly string[], records: RecordsAt, targets?: ReadonlyMap<string, BimElement | null>): Map<string, BimElement | null> | null {
  const earlierRows = new Map(targets)
  for (const id of changed) {
    if (earlierRows.has(id)) continue
    if (!Object.hasOwn(records, id)) return null
    const row = records[id] ?? null
    if (row && row.id !== id) return null
    const now = model.elements[id] ?? null
    // Sheet ink is outside the viewport projection, so acceptance/backcheck itself is not a dependency.
    const markupOrAbsent = (el: BimElement | null) => el === null || (el.kind === 'drawing_item' && el.shape === 'markup')
    if (markupOrAbsent(row) && markupOrAbsent(now)) continue
    if (canonicalJson(row) !== canonicalJson(now)) earlierRows.set(id, row)
  }
  return earlierRows
}

/**
 * Propose the redline by rewinding only its named targets. Then verify that every proposed old line
 * actually appears in a projection with the rest of the changed records restored too. A join that
 * moved a neighbour, for example, cannot pass this check with a fictional free end cap.
 */
export function projectRedlineChange(model: ModelState, sheetId: string, ids: readonly string[], history: RedlineHistory): RedlineLinework {
  const sheet = model.elements[sheetId]
  if (sheet?.kind !== 'sheet') return NO_REVIEW_LINES
  const targetRows = redlineTargetRows(model, sheetId, ids, history)
  if (!targetRows?.size) return NO_REVIEW_LINES
  const earlierRows = redlineContextRows(model, history.changed, history.before, targetRows)
  if (!earlierRows) return NO_REVIEW_LINES
  const viewports = sheetViewports(model, sheet).filter(({ view }) => SUPPORTED_VIEWS.has(view.viewType))
  if (viewports.length === 0) return NO_REVIEW_LINES
  // The live sheet usually warmed this index already. A removed wall can be absent from today's
  // drawing, so ensure there is a source index to carry even when no live viewport drew a join.
  const [first] = targetRows.keys()
  if (first) lineJoinsOf(model.elements, first)
  const prior = restoreRedlineRows(model, targetRows)
  const earlier = earlierRows.size === targetRows.size ? prior : restoreRedlineRows(model, earlierRows)
  const oldLines: Outline[] = []
  const currentLines: Outline[] = []
  const projected = (inModel: ModelState, view: (typeof viewports)[number]['view'], frame: ReturnType<typeof frameForViewport>) => {
    const primitives: Primitive[] = []
    drawView(primitives, [], inModel, view, frame)
    return outlines(primitives)
  }
  for (const { viewport, view } of viewports) {
    const frame = frameForViewport(model, viewport, view)
    if (earlier !== prior) {
      const earlierView = earlier.elements[view.id]
      const earlierViewport = earlier.elements[viewport.id]
      // A moved viewport or changed view/template/derived frame cannot identify an element-only change.
      if (earlierView?.kind !== 'view' || earlierViewport?.kind !== 'viewport' || earlierView.deleted || earlierViewport.deleted
        || canonicalJson(resolveViewElement(earlier.elements, earlierView)) !== canonicalJson(resolveViewElement(model.elements, view))
        || canonicalJson(frameForViewport(earlier, earlierViewport, earlierView)) !== canonicalJson(frame)) continue
    }
    // Auto-fit can reframe everything on a view. Don't present the crop's unrelated changes as an edit.
    const crop = canonicalJson(viewCropAndWindow(model, view).crop)
    if (canonicalJson(viewCropAndWindow(prior, view).crop) !== crop) continue
    const previous = projected(prior, view, frame)
    const live = projected(model, view, frame)
    const removed = [...previous].filter(([key]) => !live.has(key))
    const added = [...live].filter(([key]) => !previous.has(key))
    if (removed.length === 0 && added.length === 0) continue
    if (earlier !== prior) {
      if (canonicalJson(viewCropAndWindow(earlier, view).crop) !== crop) continue
      const actual = projected(earlier, view, frame)
      if (removed.some(([key]) => !actual.has(key)) || added.some(([key]) => actual.has(key))) continue
    }
    for (const [, line] of removed) oldLines.push(line)
    for (const [, line] of added) currentLines.push(line)
  }
  return oldLines.length || currentLines.length ? { before: oldLines, after: currentLines } : NO_REVIEW_LINES
}

export function outlinePath(p: Outline): string {
  if (p.kind === 'line') return `M${p.a.x},${p.a.y}L${p.b.x},${p.b.y}`
  if (p.kind === 'rect') return `M${p.at.x},${p.at.y}h${p.size.x}v${p.size.y}h${-p.size.x}Z`
  return `M${p.at.x - p.r},${p.at.y}a${p.r},${p.r} 0 1 0 ${2 * p.r},0a${p.r},${p.r} 0 1 0 ${-2 * p.r},0`
}
