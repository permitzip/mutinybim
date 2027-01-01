'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight, Presentation, X } from 'lucide-react'
import { walkDeck, type ModelState, type WalkDeckOptions } from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import { Badge, Button, Input, NativeSelect } from '@permitzip/bim-ui'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { meetingSlide, type MeetingSlide } from '@permitzip/bim-sync/meetings'
import type { MeetRoom } from '../meet/room'

export interface DeckSource {
  model(): ModelState | null
  subscribe(listener: () => void): () => void
  selection: readonly string[]
}
type Viewer = Pick<ModelViewer3D, 'walkCanvasElement' | 'pickNativeInWalk' | 'setWalkNavigationPaused' | 'setWalkSelectedElement' | 'walkNavigationPaused'>

export function sampleView(viewer: Viewer) {
  const box = viewer.walkCanvasElement()?.getBoundingClientRect()
  const ids = new Set<string>()
  if (box?.width && box.height) {
    for (const x of [.5, .2, .8]) for (const y of [.5, .2, .8]) {
      const id = viewer.pickNativeInWalk(box.left + x * box.width, box.top + y * box.height)
      if (id) ids.add(id)
    }
  }
  return [...ids]
}

function Slide({ page }: { page: MeetingSlide }) {
  return (
    <article aria-live="polite" className="space-y-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-medium">{page.source}</span>
        <span className="tabular-nums">Rev {page.revision} · {page.number} / {page.total}</span>
      </div>
      <h2 className="text-2xl font-semibold leading-tight tracking-tight">{page.title}</h2>
      <div className="whitespace-pre-wrap text-base leading-relaxed">{page.text}</div>
    </article>
  )
}

export function PresentedSlide({ room }: { room: MeetRoom }) {
  const state = useSyncExternalStore(room.subscribe, room.snapshot, () => null)
  const [hidden, setHidden] = useState(false)
  if (!state?.slide) return null
  if (state.you === state.host) return (
    <Button className="pointer-events-auto" size="sm" onClick={() => room.act({ kind: 'deck', slide: null })}>Stop presenting slide {state.slide.number}</Button>
  )
  return (
    <div className="pointer-events-auto max-h-[50dvh] w-96 max-w-full shrink-0 space-y-3 overflow-auto rounded-xl border bg-background p-4 text-foreground shadow-lg">
      <div className="flex items-center justify-between gap-3">
        <Badge variant="secondary">Host presentation</Badge>
        <Button size="sm" variant="ghost" onClick={() => setHidden(!hidden)}>{hidden ? 'Follow slides' : 'Explore 3D'}</Button>
      </div>
      {!hidden && <Slide page={state.slide} />}
    </div>
  )
}

function Share({ room, page }: { room: MeetRoom; page: MeetingSlide }) {
  const state = useSyncExternalStore(room.subscribe, room.snapshot, () => null)
  if (!state || state.you !== state.host) return null
  const parsed = meetingSlide.safeParse(page)
  return (
    <div className="space-y-1 border-t pt-2">
      <p className="text-xs text-muted-foreground">This slide will be visible to everyone in Meet, including guests who join later. Share again to change slides.</p>
      {parsed.success
        ? <Button size="sm" onClick={() => room.act({ kind: 'deck', slide: parsed.data })}>Present this slide</Button>
        : <p role="status">This slide is too long to present. Choose a shorter excerpt.</p>}
    </div>
  )
}

type Props = { viewer: Viewer; source: DeckSource; room: MeetRoom | null }
const sections = { decisions: 'Design intent', parts: 'Selected parts', reports: 'Sheet reports' }

export function WalkDeckButton({ viewer, source, room }: Props) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<string[]>([])
  const [scope, setScope] = useState('view')
  const [discipline, setDiscipline] = useState('')
  const [section, setSection] = useState<WalkDeckOptions['section']>()
  const [search, setSearch] = useState('')
  const [index, setIndex] = useState(0)
  const [exploring, setExploring] = useState(false)
  const model = useSyncExternalStore(open ? source.subscribe : idle, open ? source.model : empty, empty)
  const result = useMemo(() => {
    if (!model) return null
    const ids = scope === 'selection' ? source.selection : scope === 'view' ? view : undefined
    const options = { ...(ids && { ids }), discipline, search, ...(section && { section }) }
    return withModelStatePacks(model, () => {
      const deck = walkDeck(model, { ...options, index })
      return !deck.slide && deck.total ? walkDeck(model, options) : deck
    })
  }, [model, scope, view, source.selection, discipline, section, search, index])
  const slide = result?.slide
  const current = result?.index ?? 0
  const total = result?.total ?? 0

  useEffect(() => {
    if (!open) return
    viewer.setWalkNavigationPaused(true)
    const close = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopImmediatePropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', close, true)
    return () => {
      window.removeEventListener('keydown', close, true)
      viewer.setWalkSelectedElement(null)
      viewer.setWalkNavigationPaused(false)
    }
  }, [open, viewer])
  useEffect(() => {
    if (open) viewer.setWalkSelectedElement(slide?.subjectId ?? null)
  }, [open, slide?.subjectId, viewer])

  function start() {
    if (viewer.walkNavigationPaused()) return
    if (!exploring) {
      setView(sampleView(viewer))
      setIndex(0)
    }
    setExploring(false)
    setOpen(true)
  }
  const page = slide && result && {
    title: slide.title, source: slide.source, text: slide.text, revision: result.revision, number: current + 1, total,
  }
  return (
    <>
      <Button size="sm" variant="outline" aria-expanded={open} onClick={e => { e.currentTarget.blur(); if (open) setOpen(false); else start() }}>
        <Presentation />{exploring ? 'Return to Deck' : 'Deck'}
      </Button>
      {open && <aside data-deck-open="" aria-label="Walk deck" className="pointer-events-auto absolute inset-y-3 right-3 z-50 flex w-[29rem] max-w-[calc(100%-1.5rem)] flex-col gap-3 overflow-auto rounded-xl border bg-background p-4 text-left text-foreground shadow-xl"
        onKeyDown={e => e.stopPropagation()}>
        <header className="flex items-center justify-between gap-2">
          <strong className="flex items-center gap-2 text-base"><Presentation className="size-5" />Design review</strong>
          <Button size="sm" variant="outline" onClick={() => { setExploring(true); setOpen(false) }}>Explore 3D</Button>
          <Button size="icon-sm" variant="outline" aria-label="Close deck" onClick={() => setOpen(false)}><X /></Button>
        </header>
        <div className="grid grid-cols-2 gap-2" onChange={() => setIndex(0)}>
          <NativeSelect aria-label="Deck scope" value={scope} onChange={e => setScope(e.target.value)}>
            <option value="view">Current view</option>
            <option value="project">Project</option>
            <option value="selection" disabled={!source.selection.length}>Selection</option>
          </NativeSelect>
          <NativeSelect aria-label="Discipline" value={discipline} onChange={e => setDiscipline(e.target.value)}>
            <option value="">All disciplines</option>
            {[...new Set([...(result?.disciplines ?? []), discipline])].filter(Boolean).map(d => <option key={d} value={d}>{d}</option>)}
          </NativeSelect>
          <NativeSelect aria-label="Deck section" value={section ?? ''} onChange={e => setSection(e.target.value === 'reports' ? 'reports' : e.target.value === 'parts' ? 'parts' : e.target.value === 'decisions' ? 'decisions' : undefined)}>
            <option value="">All sections</option>
            {Object.entries(sections).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </NativeSelect>
          <Input className="placeholder:text-muted-foreground" type="search" aria-label="Find slide" placeholder="Title, sheet or ID" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {scope === 'view' && <p className="text-xs text-muted-foreground">Linked records for {view.length} elements sampled across the view when Deck opened.</p>}
        {page && slide ? <>
          <div key={slide.id} className="min-h-32 flex-1 space-y-3 overflow-y-auto border-y py-4">
            <Badge variant="secondary">{sections[slide.section]} · {slide.discipline}</Badge>
            {slide.incomplete && <p role="status">Some source values are unavailable. Check the original record.</p>}
            <Slide page={page} />
            <p className="break-all text-xs text-muted-foreground">Source ID · {slide.id}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button size="sm" variant="outline" disabled={!current} onClick={() => setIndex(current - 1)}><ChevronLeft />Previous</Button>
            <Button size="sm" disabled={current + 1 >= total} onClick={() => setIndex(current + 1)}>Next<ChevronRight /></Button>
          </div>
          {room && !slide.incomplete && <Share room={room} page={page} />}
        </> : <div className="space-y-3 border-t pt-5">
          <h2 className="text-xl font-semibold">No matching slides</h2>
          <p>Try the full project or add a public Storybook note, a marked part or a live sheet block.</p>
          <Button size="sm" onClick={() => { setScope('project'); setSection(undefined); setSearch(''); setDiscipline(''); setIndex(0) }}>Show project deck</Button>
        </div>}
      </aside>}
    </>
  )
}
const idle = () => () => {}
const empty = () => null
