// SPDX-License-Identifier: Apache-2.0
'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { pdfjs } from 'react-pdf'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { Button, Input, NativeSelect, Textarea } from '@permitzip/bim-ui'
import { FIT_PAD_PX, useDrawingZoom } from '../views-sheets/drawing-zoom'
import { PdfPageTools, toolForKey, type PdfNavigation, type PdfTool } from './PdfPageTools'
import type { PdfMarkup, PdfMarkupStyle } from '@permitzip/bim-kernel'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '../../ui/alert-dialog'
import { Field, FieldLabel } from '../../ui/field'
import { selectElementsOfKinds, shallowArrayEqual } from '../model-store'
import { useModelSelector } from '../use-model-selector'
import { selectionLabel } from './question-rows'
import { OWN_KEYS } from '../input/shortcut-chords'
import { newId } from '../views-sheets/types'
import type { CutsheetProps } from './PdfCutsheetAction'
import { cutsheetEdit, sameMarkup, type Point } from './pdf-cutsheet'
import { PdfMarkupShape } from './PdfMarkupShape'
import { addArrowhead, drawShape, pageFrame, pointsOf, shapeOf, type PdfShape } from './pdf-shape'

type NewMarkup = {
  subject: string
  byId: boolean
  note: string
  style: PdfMarkupStyle
  shape: PdfShape | null
}

/** Held only by the authorized open tab. Never serialize notes with the tab ID. */
export interface PdfTabMemory {
  page?: number
  zoom?: number
  drafts?: { scope: string; pages: Map<number, NewMarkup> }
}

interface Props extends CutsheetProps, PdfNavigation {
  pdf: PDFDocumentProxy
  focusPage: boolean
  fromFiles: boolean
  memory?: PdfTabMemory
  draftScope: string
  assetRef: string
  digest: string
  marks: PdfMarkup[]
}

function locationOnPage(event: PointerEvent<SVGSVGElement>): Point {
  const box = event.currentTarget.getBoundingClientRect()
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  return { x: clamp((event.clientX - box.left) / box.width), y: clamp((event.clientY - box.top) / box.height) }
}

/** A press that moves less than this is a click, px. */
const CLICK_PX = 4

const HINTS: Record<PdfTool, string> = {
  pan: 'Choose a markup tool, then drag on the PDF.',
  highlight: 'Drag across what you want to highlight.',
  rect: 'Drag to draw a box. Hold Shift for a square.',
  cloud: 'Drag to draw a revision cloud.',
  arrow: 'Drag toward what you mean. Hold Shift for 45° steps.',
  leader: 'Drag from what you mean to a clear spot, then type the note. Shift-click to add an arrowhead.',
}

export function CutsheetPage({ pdf, page, assetRef, digest, marks, canEdit, submit, store, ids, focusPage, fromFiles, memory, draftScope, markedPages, onPage }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState('')
  const viewer = useRef<HTMLDivElement>(null)
  const paper = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ x: 1, y: 1 })
  const camera = useDrawingZoom(viewer, paper, size, undefined, 'element')
  const [pan, setPan] = useState(fromFiles)
  const [showRail, setShowRail] = useState(true)
  // Keep Page Up/Down working when the new page replaces the focused canvas.
  useEffect(() => {
    if (focusPage) viewer.current?.focus({ preventScroll: true })
  }, [focusPage])
  const [initialZoom] = useState(() => memory?.zoom)
  const { zoom, setZoom, fitWidthPx } = camera
  const restored = useRef(false)
  useEffect(() => {
    if (!ready || !fitWidthPx) return
    if (!restored.current) {
      restored.current = true
      if (initialZoom && initialZoom !== 1) {
        setZoom(initialZoom)
        return
      }
    }
    if (memory) memory.zoom = zoom
  }, [ready, fitWidthPx, setZoom, initialZoom, memory, zoom])

  function fitWidth() {
    const box = viewer.current?.getBoundingClientRect()
    if (!box || !fitWidthPx) return
    camera.fit()
    setZoom((box.width - 2 * FIT_PAD_PX) / fitWidthPx, { clientX: box.left + box.width / 2, clientY: box.top + FIT_PAD_PX })
  }
  // Only a new mark can resume. Existing questions always reopen from the
  // current model with a fresh version, never a saved edit or deletion.
  const parked = canEdit && memory?.drafts?.scope === draftScope ? memory.drafts.pages.get(page) : undefined
  const [subject, setSubject] = useState(parked?.subject ?? '')
  const [byId, setById] = useState(parked?.byId ?? false)
  const [editing, setEditing] = useState<PdfMarkup>()
  const [note, setNote] = useState(parked?.note ?? '')
  const [style, setStyle] = useState<PdfMarkupStyle>(parked?.style ?? 'highlight')
  const [shape, setShape] = useState<PdfShape | null>(parked?.shape ?? null)
  useEffect(() => {
    if (!memory || !canEdit || editing) return
    if (memory.drafts?.scope !== draftScope) delete memory.drafts
    if (!subject && !note && !shape) {
      memory.drafts?.pages.delete(page)
      if (!memory.drafts?.pages.size) delete memory.drafts
      return
    }
    memory.drafts ??= { scope: draftScope, pages: new Map() }
    memory.drafts.pages.set(page, { subject, byId, note, style, shape })
  }, [memory, draftScope, page, canEdit, editing, subject, byId, note, style, shape])
  const drag = useRef<{ id: number; start: Point; x: number; y: number } | null>(null)
  const [preview, setPreview] = useState<PdfShape | null>(null)
  const noteField = useRef<HTMLTextAreaElement>(null)
  const typeNote = useRef(false)
  // After the render, because a hidden rail has no note field until then.
  useEffect(() => {
    if (!typeNote.current || !noteField.current) return
    typeNote.current = false
    noteField.current.focus({ preventScroll: true })
  })
  const [error, setError] = useState('')
  const stale = editing && !marks.some(m => sameMarkup(m, editing))
  const subjects = editing?.elementIds ?? (ids.length ? ids : subject.trim() ? [subject.trim()] : [])
  const editable = canEdit && ready && !stale
  const draft = preview ?? shape
  const drawing = editable && !pan
  const tool = drawing ? style : 'pan'
  const frame = pageFrame(size)

  function choose(next: PdfTool) {
    setPan(next === 'pan')
    if (next !== 'pan') {
      setStyle(next)
      setShowRail(true)
    }
    viewer.current?.focus()
  }

  function drawn(event: PointerEvent<SVGSVGElement>) {
    const press = drag.current
    if (!press) return null
    const end = locationOnPage(event)
    const click = Math.hypot(event.clientX - press.x, event.clientY - press.y) < CLICK_PX
    if (style === 'leader' && shape) {
      if (event.shiftKey) return addArrowhead(shape, end)
      // A stray click must not throw away a leader and its arrowheads.
      if (click) return null
    }
    return drawShape(style, press.start, end, frame, { click, shift: event.shiftKey })
  }

  useEffect(() => {
    const target = canvas.current
    if (!target) return
    let current = true
    let render: RenderTask | undefined
    void pdf.getPage(page).then(async selected => {
      if (!current) return
      const full = selected.getViewport({ scale: 1 })
      // PDF.js accounts for page rotation and user units. Sheet zoom expects millimetres.
      setSize({ x: full.width * 25.4 / 72, y: full.height * 25.4 / 72 })
      const viewport = selected.getViewport({ scale: 2400 / Math.max(full.width, full.height) })
      target.width = Math.max(1, Math.round(viewport.width))
      target.height = Math.max(1, Math.round(viewport.height))
      render = selected.render({ canvas: target, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE })
      await render.promise
      if (current) setReady(true)
    }).catch(() => {
      if (current) setProblem('This page could not be rendered.')
    })
    return () => {
      current = false
      render?.cancel()
    }
  }, [pdf, page])

  function select(mark?: PdfMarkup) {
    setEditing(mark)
    setPan(!mark && fromFiles)
    if (mark) {
      const { left, top, right, bottom } = mark.evidence.locator.region
      camera.zoomToPaperBox({ min: { x: left * size.x, y: top * size.y }, max: { x: right * size.x, y: bottom * size.y } })
    }
    const resume = editing && !mark ? parked : undefined
    setSubject(resume?.subject ?? '')
    setById(resume?.byId ?? false)
    setNote(mark?.note ?? resume?.note ?? '')
    setStyle(mark?.style ?? resume?.style ?? 'highlight')
    setShape(mark ? shapeOf(mark) : resume?.shape ?? null)
    setError('')
  }

  function save(remove: boolean) {
    if (!editable || !shape || (remove && !editing)) return
    const points = pointsOf(shape, style)
    try {
      const command = cutsheetEdit(store.getSnapshot().model, editing?.id ?? newId('pdf-mark'), remove ? null : {
        note, style, elementIds: subjects,
        evidence: { assetRef, digest: editing?.evidence.digest ?? digest, reading: editing?.evidence.reading ?? 'direct', locator: { kind: 'pdf_page', page, region: shape.region } },
        ...(points ? { points } : {}),
      }, editing)
      const refusal = command && submit(command, command.label)
      if (refusal) setError(refusal)
      else {
        if (!editing) memory?.drafts?.pages.delete(page)
        select()
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save this markup.')
    }
  }

  return <>
    <PdfPageTools page={page} pages={pdf.numPages} onPage={onPage} markedPages={markedPages} camera={camera}
      fitWidth={fitWidth} tool={tool} editable={editable} canEdit={canEdit} choose={choose} count={marks.length} showRail={showRail} toggleRail={() => setShowRail(!showRail)} />
    <div className="flex min-h-0 flex-1 flex-col @[680px]:flex-row">
      <div ref={viewer} {...OWN_KEYS} tabIndex={0} role="region" aria-label="PDF canvas"
        aria-description="Drag to pan or draw with a markup tool. Hold Space to pan. Use plus or minus to zoom, F to fit, W for width and Page Up or Page Down to turn pages. Press H to pan, M to highlight, R for a box, C for a cloud, A for an arrow or N for a leader."
        className="relative min-h-0 min-w-0 flex-1 cursor-grab touch-none overflow-hidden overscroll-contain bg-(--mutiny-subtle) outline-offset-[-2px] select-none focus-visible:outline-2 focus-visible:outline-(--mutiny-focus-ring) data-[panning]:cursor-grabbing"
        onPointerDown={event => {
          event.currentTarget.focus({ preventScroll: true })
          if (!drag.current) camera.navigator?.pressEmpty(event.nativeEvent)
        }}
        onKeyDown={event => {
          if (event.ctrlKey || event.metaKey || event.altKey) return
          if (event.key === 'PageDown' || event.key === 'PageUp') {
            event.preventDefault()
            const n = page + (event.key === 'PageDown' ? 1 : -1)
            if (n >= 1 && n <= pdf.numPages) onPage(n)
          } else if (event.key.toLowerCase() === 'w') {
            event.preventDefault()
            fitWidth()
          } else if (event.key === 'Escape') {
            drag.current = null
            setPreview(null)
            setPan(true)
          } else {
            const next = toolForKey(event.key)
            if (!next || (next !== 'pan' && !editable)) return
            event.preventDefault()
            choose(next)
          }
        }}>
        {problem && <p className="p-4" role="alert">{problem}</p>}
        {!ready && !problem && <p className="p-4" role="status">Rendering page…</p>}
        <div ref={paper} style={camera.paperStyle} className="shadow-lg ring-1 ring-(--mutiny-border)" hidden={!ready}>
          <canvas className="absolute inset-0 h-full w-full" ref={canvas} aria-label={'PDF page ' + page} />
          {ready && <svg viewBox={`0 0 ${frame.x} ${frame.y}`} preserveAspectRatio="none" className={'absolute inset-0 h-full w-full overflow-visible ' + (drawing ? 'cursor-crosshair' : '')}
            aria-label="PDF markup regions" onMouseDown={e => {
              // A tap sends this after the release. Its default would take focus back from the note.
              if (drawing) e.preventDefault()
            }} onPointerDown={e => {
              if (!drawing || e.button !== 0 || drag.current) return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { id: e.pointerId, start: locationOnPage(e), x: e.clientX, y: e.clientY }
            }} onPointerMove={e => {
              if (drag.current?.id === e.pointerId) setPreview(drawn(e))
            }} onPointerUp={e => {
              if (drag.current?.id !== e.pointerId || !editable) return
              const next = drawn(e)
              if (!next) return
              setShape(next)
              // The words are part of a leader, so go straight to typing them.
              if (style === 'leader') {
                typeNote.current = true
                setShowRail(true)
              }
            }} onPointerCancel={() => { drag.current = null; setPreview(null) }} onLostPointerCapture={() => { drag.current = null; setPreview(null) }}>
            {marks.map(m => editing?.id === m.id && editable ? null : <PdfMarkupShape key={m.id} style={m.style} shape={shapeOf(m)} note={m.note} frame={frame} />)}
            {editable && draft && <PdfMarkupShape style={style} shape={draft} note={note} frame={frame} />}
          </svg>}
        </div>
      </div>
      {showRail && <aside aria-label="PDF markups" className="flex max-h-[48%] w-full shrink-0 flex-col gap-2 overflow-auto border-t border-(--mutiny-border) bg-(--mutiny-panel) p-3 text-sm @[680px]:max-h-none @[680px]:w-64 @[680px]:border-t-0 @[680px]:border-l @[1050px]:w-72">
        {canEdit && ready && <>
          {editing || ids.length
            ? <p className="wrap-anywhere text-xs text-(--mutiny-muted)">Linked to {selectionLabel(store.getSnapshot().model, editing?.elementIds ?? ids) || 'unavailable elements'}</p>
            : <MarkupSubject store={store} value={subject} onChange={setSubject} byId={byId} setById={setById} />}
          <Field>
            <FieldLabel htmlFor="cutsheet-note">{editing ? 'Edit markup' : 'New markup'}</FieldLabel>
            <Textarea ref={noteField} id="cutsheet-note" value={note} disabled={stale} onChange={event => setNote(event.target.value)} />
          </Field>
          <Button variant="outline" size="sm" disabled={!editable}
            onClick={() => { setPan(false); setStyle('rect'); setShape({ region: { left: 0, top: 0, right: 1, bottom: 1 } }) }}>Mark whole page</Button>
          <p className="text-xs text-muted-foreground">{HINTS[tool]}{drawing && ' Hold Space to pan.'} Saving links a review question.</p>
          {stale && <p role="alert">This markup changed. Select it again to review the latest version.</p>}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-1">
            <Button size="sm" disabled={!editable || !shape || !note.trim() || !subjects.length} onClick={() => save(false)}>{editing ? 'Save changes' : 'Link markup'}</Button>
            <Button size="sm" variant="outline" onClick={() => select()}>Clear</Button>
            {editing && <AlertDialog>
              <AlertDialogTrigger asChild><Button variant="destructive" size="sm" disabled={!editable}>Delete</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete markup and review thread?</AlertDialogTitle>
                  <AlertDialogDescription>This removes the markup from all {editing.elementIds.length} linked elements on this branch. The shared PDF stays in model files.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction disabled={!editable} onClick={() => save(true)}>Delete markup</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>}
          </div>
        </>}
        <h3 className="border-t pt-2 font-medium">Markups on page · {marks.length}</h3>
        {!marks.length && <p className="text-xs text-(--mutiny-muted)">No markups on this page.</p>}
        {marks.map(m => <Button key={m.id} variant={editing?.id === m.id ? 'default' : 'outline'}
          className="h-auto flex-col items-start py-2 text-left whitespace-normal" disabled={!ready}
          onClick={() => select(m)}>
          <span className="text-xs text-muted-foreground">{m.style} · {m.status} · {m.elementIds.length} linked</span>
          <span className="w-full wrap-anywhere">{m.note}</span>
        </Button>)}
      </aside>}
    </div>
  </>
}

/** Let a file reviewer choose a floor, or supply the exact id of another subject without scanning the model. */
function MarkupSubject({ store, value, onChange, byId, setById }: Pick<CutsheetProps, 'store'> & {
  value: string; onChange: (id: string) => void; byId: boolean; setById: (byId: boolean) => void
}) {
  const [selectLevels] = useState(() => selectElementsOfKinds(new Set(['level'])))
  const levels = useModelSelector(store, selectLevels, shallowArrayEqual)
  const exact = byId || !levels.length
  return <Field>
    <FieldLabel htmlFor="markup-subject">Link to {exact ? 'element ID' : 'level'}</FieldLabel>
    {exact
      ? <Input id="markup-subject" value={value} onChange={event => onChange(event.target.value)} />
      : <NativeSelect id="markup-subject" value={value} onChange={event => onChange(event.target.value)}>
        <option value="">Choose a level</option>
        {levels.map(level => level.kind === 'level' && <option key={level.id} value={level.id}>{level.name}</option>)}
      </NativeSelect>}
    {levels.length > 0 && <Button variant="outline" size="sm" onClick={() => { onChange(''); setById(!byId) }}>
      {byId ? 'Choose a level' : 'Use element ID'}
    </Button>}
  </Field>
}
