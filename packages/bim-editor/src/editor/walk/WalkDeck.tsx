'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Presentation, X } from 'lucide-react'
import { blockTextTable, walkDeck, type ModelState, type WalkDeckOptions } from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import { Badge, Button, Input, NativeSelect } from '@permitzip/bim-ui'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { meetingSlide, type MeetingSlide } from '@permitzip/bim-sync/meetings'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import type { WalkEdit } from './use-wall-pull'
import { compareText, DesignNote, DeckFeedback, publishDeck, WhatIf, type PinnedSlide } from './DeckReview'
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

function SlideBody({ text }: { text: string }) {
  const table = useMemo(() => blockTextTable(text), [text])
  if (!table.header || !table.rows.length) return <div className="whitespace-pre-wrap text-base leading-relaxed">{text}</div>
  return (
    <div className="space-y-2 text-sm">
      {table.lead.length > 0 && <p className="whitespace-pre-wrap">{table.lead.join('\n')}</p>}
      <Table className="w-max min-w-full text-left tabular-nums">
        <TableHeader><TableRow>{table.header.map((label, i) =>
          <TableHead key={i} className="max-w-48 bg-muted px-2 py-2">{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{table.rows.map((row, i) =>
          <TableRow key={i}>{row.map((value, j) =>
            <TableCell key={j} className="max-w-48 px-2 py-2 align-top">{value}</TableCell>)}</TableRow>)}</TableBody>
      </Table>
      {table.notes.length > 0 && <p className="whitespace-pre-wrap">{table.notes.join('\n')}</p>}
    </div>
  )
}

function SlideSize({ wide, toggle }: { wide: boolean; toggle: () => void }) {
  const label = wide ? 'Shrink slide' : 'Expand slide'
  return <Button variant="outline" size="icon-sm" aria-label={label} title={label} onClick={toggle}>
    {wide ? <Minimize2 /> : <Maximize2 />}
  </Button>
}

function Slide({ page, wide }: { page: MeetingSlide; wide: boolean }) {
  return (
    <article aria-live="polite" className={wide
      ? 'mx-auto max-w-5xl space-y-6 px-[3%] py-4 [overflow-wrap:anywhere] [&>h2]:text-4xl [&>.text-base]:text-xl'
      : 'space-y-3 [overflow-wrap:anywhere]'}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-medium">{page.source}</span>
        <span className="tabular-nums">Rev {page.revision} · {page.number} / {page.total}</span>
      </div>
      <h2 className="text-2xl font-semibold leading-tight tracking-tight">{page.title}</h2>
      <SlideBody text={page.text} />
    </article>
  )
}

export function PresentedSlide({ room }: { room: MeetRoom }) {
  const state = useSyncExternalStore(room.subscribe, room.snapshot, () => null)
  const [wide, setWide] = useState(false)
  const [hidden, setHidden] = useState(false)
  if (!state?.slide) return null
  if (state.you === state.host) return (
    <Button className="pointer-events-auto" size="sm" onClick={() => room.act({ kind: 'deck', slide: null })}>Stop presenting slide {state.slide.number}</Button>
  )
  return (
    <div className={`pointer-events-auto max-w-full shrink-0 space-y-3 overflow-auto rounded-xl border bg-background p-4 text-foreground shadow-lg ${wide && !hidden ? 'absolute inset-3 z-50' : 'max-h-[50dvh] w-96'}`}>
      <div className="flex items-center justify-between gap-3">
        <Badge variant="secondary">Host presentation</Badge>
        {!hidden && <SlideSize wide={wide} toggle={() => setWide(!wide)} />}
        <Button size="sm" variant="ghost" onClick={() => setHidden(!hidden)}>{hidden ? 'Follow slides' : 'Explore 3D'}</Button>
      </div>
      {!hidden && <><Slide wide={wide} page={state.slide} /><DeckFeedback key={state.slide.title + state.slide.number} room={room} page={state.slide} /></>}
    </div>
  )
}

/** Split at lines when possible. Keep the whole report available in order. */
export function meetingPages(text: string) {
  const pages: string[] = []
  let start = 0
  while (text.length - start > 3200) {
    const line = text.lastIndexOf('\n', start + 3199)
    let end = line >= start ? line + 1 : start + 3200
    if (text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--
    pages.push(text.slice(start, end))
    start = end
  }
  pages.push(text.slice(start))
  return pages
}

function Share({ room, page, next, advance }: {
  room: MeetRoom; page: MeetingSlide; next: MeetingSlide | undefined; advance: () => void
}) {
  const state = useSyncExternalStore(room.subscribe, room.snapshot, () => null)
  const pages = useMemo(() => meetingPages(page.text), [page.text])
  const [part, setPart] = useState(0)
  if (!state || state.you !== state.host) return null
  const at = Math.min(part, pages.length - 1)
  const excerpt = pages.length === 1 ? page : {
    ...page, source: page.source + ' · Part ' + (at + 1) + ' of ' + pages.length, text: pages[at],
  }
  const parsed = meetingSlide.safeParse(excerpt)
  const upcoming = meetingSlide.safeParse(next)
  const presenting = state.slide && state.slide.number === page.number && state.slide.revision === page.revision
    && state.slide.title === page.title && state.slide.source === excerpt.source && state.slide.text === excerpt.text
  return (
    <div className="space-y-1 border-t pt-2">
      <p className="text-xs text-muted-foreground">This slide will be visible to everyone in Meet, including guests who join later. Share again to change slides.</p>
      {state.slide && <DeckFeedback key={state.slide.title + state.slide.number} room={room} page={state.slide} />}
      {pages.length > 1 && <NativeSelect aria-label="Report part to present" value={at} onChange={e => setPart(Number(e.target.value))}>
        {pages.map((text, i) => <option key={i} value={i}>Part {i + 1} of {pages.length} · {text.slice(0, 36)}</option>)}
      </NativeSelect>}
      {presenting && at === pages.length - 1 && upcoming.success
        ? <Button size="sm" onClick={() => { if (room.act({ kind: 'deck', slide: upcoming.data })) advance() }}>Present next snapshot</Button>
        : parsed.success
          ? <Button size="sm" disabled={!!presenting} onClick={() => room.act({ kind: 'deck', slide: parsed.data })}>{presenting ? 'Presenting this slide' : 'Present this slide'}</Button>
          : <p role="status">This slide exceeds the meeting size limit. Use the print copy for the full report.</p>}
    </div>
  )
}

type Props = { writer?: { edit: WalkEdit; author: string } | undefined; viewer: Viewer; source: DeckSource; room: MeetRoom | null }
const sections = { decisions: 'Design intent', parts: 'Selected parts', reports: 'Sheet reports' }

export function WalkDeckButton({ viewer, source, room, writer }: Props) {
  const [wide, setWide] = useState(false)
  const [pinned, setPinned] = useState<PinnedSlide[]>([])
  const [snapshot, setSnapshot] = useState<number | null>(null)
  const [audience, setAudience] = useState('Team')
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
    if (!model || snapshot !== null) return null
    const ids = scope === 'selection' ? source.selection : scope === 'view' ? view : undefined
    const options = { ...(ids && { ids }), discipline, search, ...(section && { section }) }
    return withModelStatePacks(model, () => {
      const deck = walkDeck(model, { ...options, index })
      return !deck.slide && deck.total ? walkDeck(model, options) : deck
    })
  }, [model, scope, view, source.selection, discipline, section, search, index, snapshot])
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
    if (open) viewer.setWalkSelectedElement(snapshot === null ? slide?.subjectId ?? null : null)
  }, [open, slide?.subjectId, viewer, snapshot])

  function start() {
    if (viewer.walkNavigationPaused()) return
    if (!exploring) {
      setView(sampleView(viewer))
      setIndex(0)
    }
    setExploring(false)
    setOpen(true)
  }
  const live = slide && result && {
    title: slide.title, source: slide.source, text: slide.text, revision: result.revision, number: current + 1, total,
  }
  const held = snapshot === null ? undefined : pinned[snapshot]
  function frozen(at: number) {
    const item = pinned[at]
    if (!item) return undefined
    const { title, text, source, revision } = item
    return { title, text, source, revision, number: at + 1, total: pinned.length }
  }
  const page = snapshot !== null ? frozen(snapshot) : live
  const earlier = slide && pinned.find(item => item.id === slide.id)
  const disabled = held?.incomplete ?? slide?.incomplete
  function advance(step: number) {
    if (held && snapshot !== null) setSnapshot(snapshot + step)
    else setIndex(current + step)
  }
  return (
    <>
      <Button size="sm" variant="outline" aria-expanded={open} onClick={e => { e.currentTarget.blur(); if (open) setOpen(false); else start() }}>
        <Presentation />{exploring ? 'Return to Deck' : 'Deck'}
      </Button>
      {open && <aside data-deck-open="" aria-label="Walk deck" className={`pointer-events-auto absolute inset-y-3 right-3 z-50 flex max-w-[calc(100%-1.5rem)] flex-col gap-3 overflow-auto rounded-xl border bg-background p-4 text-left text-foreground shadow-xl ${wide ? 'left-3' : 'w-[29rem]'}`}
        onKeyDown={e => e.stopPropagation()}>
        <header className="flex flex-wrap items-center justify-between gap-2">
          <strong className="flex items-center gap-2 text-base"><Presentation className="size-5" />Design review</strong>
          <Button size="sm" variant="outline" onClick={() => { setExploring(true); setOpen(false) }}>Explore 3D</Button>
          <SlideSize wide={wide} toggle={() => setWide(!wide)} />
          <Button size="icon-sm" variant="outline" aria-label="Close deck" onClick={() => setOpen(false)}><X /></Button>
        </header>
        {!held && <div className="grid grid-cols-2 gap-2" onChange={() => setIndex(0)}>
          <NativeSelect aria-label="Deck scope" value={scope} onChange={e => setScope(e.target.value)}>
            <option value="view">Current view</option>
            <option value="project">Project</option>
            <option value="selection" disabled={!source.selection.length}>Selection</option>
          </NativeSelect>
          <NativeSelect aria-label="Discipline" value={discipline} onChange={e => setDiscipline(e.target.value)}>
            <option value="">All disciplines</option>
            {[...new Set([...(result?.disciplines ?? []), discipline])].filter(Boolean).map(d => <option key={d} value={d}>{d}</option>)}
          </NativeSelect>
          <NativeSelect aria-label="Deck section" value={section ?? ''} onChange={e => { setAudience('Team'); setSection(e.target.value === 'reports' ? 'reports' : e.target.value === 'parts' ? 'parts' : e.target.value === 'decisions' ? 'decisions' : undefined) }}>
            <option value="">All sections</option>
            {Object.entries(sections).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </NativeSelect>
          <Input className="placeholder:text-muted-foreground" type="search" aria-label="Find slide" placeholder="Title, sheet or ID" value={search} onChange={e => setSearch(e.target.value)} />
          <NativeSelect aria-label="Audience" value={audience} onChange={e => {
            const choice = e.target.value
            setAudience(choice)
            setSection(choice === 'Owner' ? 'decisions' : choice === 'Engineering' ? 'reports' : choice === 'Construction' ? 'parts' : undefined)
            setScope('project')
            setSearch('')
          }}>
            <option value="Team">Full team</option>
            <option value="Owner">Owner · intent</option>
            <option value="Engineering">Engineer · reports</option>
            <option value="Construction">Builder · parts</option>
          </NativeSelect>
          <Button size="sm" className="h-9" variant="outline" disabled={!page || !slide || disabled || pinned.length >= 50} onClick={() => {
            if (page && slide) setPinned([...pinned, { ...page, id: slide.id, incomplete: slide.incomplete }])
          }}>Pin slide · {pinned.length}/50</Button>
        </div>}
        {!!pinned.length && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => { setWide(!held); setSnapshot(held ? null : 0) }}>{held ? 'Back to live' : 'Play snapshots'}</Button>
          <Button size="sm" variant="outline" onClick={() => publishDeck(pinned)}>Save print copy</Button>
          {held && <Button size="sm" variant="outline" onClick={() => {
            setPinned(pinned.filter((_, i) => i !== snapshot))
            setSnapshot(null)
          }}>Unpin</Button>}
        </div>}
        {!held && writer && <DesignNote key={slide?.subjectId} {...writer} subjectId={slide?.subjectId} onSaved={id => {
          setScope('project')
          setAudience('Team')
          setSection('decisions')
          setDiscipline('')
          setIndex(0)
          setSearch(id)
        }} />}
        {!held && scope === 'view' && <p className="text-xs text-muted-foreground">Linked records for {view.length} elements sampled across the view when Deck opened.</p>}
        {page ? <>
          <div key={held ? 'snapshot-' + snapshot : slide?.id} className="min-h-32 flex-1 space-y-3 overflow-y-auto border-y py-4">
            <Badge variant="secondary">{held ? 'Snapshot' : slide && sections[slide.section] + ' · ' + slide.discipline}</Badge>
            {disabled && <p role="status">Some source values are unavailable. Check the original record.</p>}
            <Slide wide={wide} page={page} />
            <p className="break-all text-xs text-muted-foreground">Source ID · {held?.id ?? slide?.id}</p>
            {!held && earlier && earlier.revision !== page.revision && <details>
              <summary className="cursor-pointer">Compare with revision {earlier.revision}</summary>
              <p className="whitespace-pre-wrap break-words text-sm">{compareText(earlier.text, page.text)}</p>
            </details>}
            {!held && model && slide && <WhatIf key={model.revision} model={model} slide={slide} />}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button size="sm" variant="outline" disabled={page.number <= 1} onClick={() => advance(-1)}><ChevronLeft />Previous</Button>
            <Button size="sm" disabled={page.number >= page.total} onClick={() => advance(1)}>Next<ChevronRight /></Button>
          </div>
          {room && !disabled && <Share key={[page.revision, page.number, page.title, page.source].join('/')} room={room} page={page} next={snapshot === null ? undefined : frozen(snapshot + 1)} advance={() => advance(1)} />}
        </> : <div className="space-y-3 border-t pt-5">
          <h2 className="text-xl font-semibold">No matching slides</h2>
          <p>Try the full project or add a public Storybook note, a marked part or a live sheet block.</p>
          <Button size="sm" onClick={() => { setScope('project'); setAudience('Team'); setSection(undefined); setSearch(''); setDiscipline(''); setIndex(0) }}>Show project deck</Button>
        </div>}
      </aside>}
    </>
  )
}
const idle = () => () => {}
const empty = () => null
