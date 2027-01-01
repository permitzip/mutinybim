'use client'

import { newElementId } from '../placement'
import type { WalkEdit } from './use-wall-pull'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { Button, Input, NativeSelect, Textarea } from '@permitzip/bim-ui'
import { blockTextTable, elementsOfKind, opaqueName, STORYBOOK_CHANGE_NOTE_KEY, walkDeck, type ModelState, type WalkSlide } from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import type { MeetingSlide } from '@permitzip/bim-sync/meetings'
import type { MeetRoom } from '../meet/room'
import { triggerBlobDownload } from '../download'

export interface PinnedSlide extends MeetingSlide {
  id: string
  incomplete: boolean
}

export function compareText(before: string, after: string) {
  const a = before.split('\n')
  const b = after.split('\n')
  const lines: string[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue
    if (a[i] !== undefined) lines.push('− ' + a[i])
    if (b[i] !== undefined) lines.push('+ ' + b[i])
  }
  return lines.join('\n') || 'No change in displayed values.'
}

export function DeckFeedback({ room, page }: { room: MeetRoom; page: MeetingSlide }) {
  const state = useSyncExternalStore(room.subscribe, room.snapshot, () => null)
  // Titles and positions repeat across filtered decks and parts of a long report.
  // Use only fields already shared with every attendee, never private model IDs.
  const tag = useMemo(() => {
    const id = opaqueName(JSON.stringify([page.title, page.source, page.text]))
    return '[Deck · r' + page.revision + ' · ' + page.number + ' · ' + Array.from(page.title).slice(0, 72).join('') + ' · ' + id + ']'
  }, [page.title, page.source, page.text, page.revision, page.number])
  const [drafts, setDrafts] = useState<Record<string, { action: string; text: string }>>({})
  const { action, text } = drafts[tag] ?? { action: 'Comment', text: '' }
  function changeDraft(action: string, text: string) {
    setDrafts(previous => ({ ...previous, [tag]: { action, text } }))
  }
  const notes = state?.chat.filter(entry => entry.text.startsWith('[Deck · ')) ?? []
  const here = notes.filter(entry => entry.text.startsWith(tag + ' '))
  return (
    <details className="space-y-2 text-sm">
      <summary className="cursor-pointer font-medium">Discuss in Meet · {here.length} notes</summary>
      <p className="text-xs">On {page.title} · Shared chat only. Decisions here do not change the model or issue an approval.</p>
      <NativeSelect aria-label="Response" value={action} onChange={e => changeDraft(e.target.value, text)}>
        {['Comment', 'Agree', 'Request revision', 'Action', 'Decision'].map(label => <option key={label}>{label}</option>)}
      </NativeSelect>
      <Input aria-label="Meeting note" maxLength={250} value={text} placeholder="Add a note or name an assignee" onChange={e => changeDraft(action, e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!text.trim()} onClick={() => {
          if (room.say(tag + ' ' + action + ' · ' + text.trim())) changeDraft('Comment', '')
        }}>Send to meeting</Button>
        <Button variant="outline" size="sm" disabled={!notes.length} onClick={() => {
          const minutes = notes.map(entry => entry.name + ' — ' + entry.text).join('\n\n')
          triggerBlobDownload(new Blob(['Deck discussion · from recent meeting chat\n\n' + minutes], { type: 'text/plain' }), 'deck-minutes.txt')
        }}>Save recent minutes</Button>
      </div>
      {here.map(entry => <p key={entry.id} className="break-words">{entry.name} · {entry.text.slice(tag.length)}</p>)}
    </details>
  )
}

export function WhatIf({ model, slide }: { model: ModelState; slide: WalkSlide }) {
  const [space, setSpace] = useState('')
  const [count, setCount] = useState('')
  const [result, setResult] = useState('')
  const [open, setOpen] = useState(false)
  const selected = model.elements[space]
  if (model.elements[slide.id]?.kind !== 'drawing_item') return null
  return (
    <details onToggle={e => setOpen(e.currentTarget.open)} className="space-y-2 text-sm">
      <summary className="cursor-pointer font-medium">What if occupancy changes?</summary>
      <p>Recalculate this sheet block on an unsaved copy. Only reports that use this room’s headcount may change.</p>
      {open && <NativeSelect aria-label="Room" value={space} onChange={e => { setSpace(e.target.value); setResult('') }}>
        <option value="">Choose a room</option>
        {elementsOfKind(model.elements, 'space').map(room =>
          <option key={room.id} value={room.id}>{room.number} · {room.name}</option>)}
      </NativeSelect>}
      {selected?.kind === 'space' && <p>Current headcount · {selected.occupants ?? 'From room use'}</p>}
      <div className="flex gap-2">
        <Input type="number" min={0} placeholder="People" aria-label="Proposed headcount" value={count} onChange={e => { setCount(e.target.value); setResult('') }} />
        <Button size="sm" disabled={!space || count === ''} onClick={() => {
          try {
            const preview = withModelStatePacks(model, () => walkDeck(model, {
              ids: [slide.id], search: slide.id, section: 'reports', occupancy: { spaceId: space, people: Number(count) },
            }))
            const next = preview.slide
            if (!next || next.id !== slide.id) setResult('No result for this preview.')
            else {
              const warning = next.incomplete || slide.incomplete ? 'Incomplete report · Check the source before using these values.\n' : ''
              setResult(warning + compareText(slide.text, next.text))
            }
          } catch (error) {
            setResult(error instanceof Error ? error.message : 'Unable to preview this report.')
          }
        }}>Compare</Button>
      </div>
      {result && <p role="status" className="whitespace-pre-wrap break-words">{result}</p>}
    </details>
  )
}

// Serialize a static, script-free print copy. Model and user text enter the DOM as text nodes only.
export function publishDeck(slides: readonly PinnedSlide[]) {
  const doc = document.implementation.createHTMLDocument('Design review')
  const meta = doc.createElement('meta')
  meta.setAttribute('charset', 'utf-8')
  doc.head.prepend(meta)
  const css = doc.createElement('style')
  css.textContent = `
    @page {size: landscape; margin: 14mm}
    body {font: 17px/1.5 system-ui, sans-serif; color: #192d3a; margin: 0}
    article {break-before: page; overflow-wrap: anywhere; border-top: 5px solid #08766d; padding: 1.4em 0}
    article:first-child {break-before: auto}
    header {font-size: .8em; letter-spacing: .08em; color: #08665e; font-weight: 650; text-transform: uppercase}
    h1 {font-size: 2.2em; line-height: 1.12; margin: .7em 0; break-after: avoid}
    p {white-space: pre-wrap; max-width: 70ch; font-size: 1.3em}
    footer {margin-top: 2em; padding-top: .8em; border-top: 1px solid #a2b4bb; color: #415867; font-size: .8em}
    table {border-collapse: collapse; width: 100%; font: 12px/1.35 system-ui, sans-serif; font-variant-numeric: tabular-nums}
    th, td {padding: .48em; border-bottom: 1px solid #b6c8cd; text-align: left; vertical-align: top}
    th {color: #08665e; border-width: 2px}
    tr {break-inside: avoid}
    table ~ p {font-size: .85em}
    @media screen {article {max-width: 1080px; margin: 3em auto; padding-inline: 1em; overflow-x: auto}}
  `
  doc.head.append(css)
  for (const [index, slide] of slides.entries()) {
    const article = doc.createElement('article')
    function append(tag: string, text: string) {
      const node = doc.createElement(tag)
      node.textContent = text
      article.append(node)
    }
    append('header', 'MutinyBIM · Design review · Snapshot ' + (index + 1) + ' / ' + slides.length + ' · Revision ' + slide.revision)
    append('h1', slide.title)
    const { lead, header, rows, notes } = blockTextTable(slide.text)
    if (header && rows.length) {
      if (lead.length) append('p', lead.join('\n'))
      const table = doc.createElement('table')
      const head = table.createTHead().insertRow()
      for (const label of header) {
        const cell = doc.createElement('th')
        cell.textContent = label
        head.append(cell)
      }
      const body = table.createTBody()
      for (const row of rows) {
        const tr = body.insertRow()
        for (const value of row) tr.insertCell().textContent = value
      }
      article.append(table)
      if (notes.length) append('p', notes.join('\n'))
    } else append('p', slide.text)
    append('footer', slide.source + ' · ' + slide.id)
    doc.body.append(article)
  }
  triggerBlobDownload(new Blob(['<!doctype html>', doc.documentElement.outerHTML], { type: 'text/html' }), 'design-review.html')
}

/** Use the same project transaction and public Storybook record as a script. */
export function DesignNote({ edit, author, subjectId, onSaved }: {
  edit: Pick<WalkEdit, 'submit'>; author: string; subjectId?: string | undefined; onSaved: (id: string) => void
}) {
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  function save() {
    const id = newElementId('walk-note')
    setPending(true)
    setError('')
    const settled = (reason: string | null) => {
      setPending(false)
      if (reason) setError(reason)
      else {
        setTitle('')
        setNote('')
        onSaved(id)
      }
    }
    const refused = edit.submit({
      type: 'record_determination', determinationId: id, key: STORYBOOK_CHANGE_NOTE_KEY,
      subject: subjectId ? { kind: 'element', id: subjectId } : { kind: 'model' },
      title: title.trim(), value: title.trim(), reasoning: note.trim(), publicNote: note.trim(),
      decidedBy: author, confidence: 'medium', status: 'recorded',
    }, 'Record Deck design note', settled)
    if (refused) settled(refused)
  }
  return (
    <details className="space-y-2 text-sm">
      <summary className="cursor-pointer font-medium">Add design intent</summary>
      <p className="break-words">Public Storybook note for {subjectId ?? 'the project'}. Keep private details out.</p>
      <Input placeholder="Slide title" aria-label="Slide title" disabled={pending} maxLength={120} value={title} onChange={e => setTitle(e.target.value)} />
      <Textarea placeholder="Explain the decision or assumption" aria-label="Public design note" disabled={pending} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} />
      <Button size="sm" disabled={pending || !title.trim() || !note.trim()} onClick={save}>Save public note</Button>
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
