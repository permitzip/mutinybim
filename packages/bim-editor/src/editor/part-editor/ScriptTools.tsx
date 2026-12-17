'use client'

import { useMemo, useRef, useState } from 'react'
import { Check, CodeXml, Copy, Download, FolderOpen, RotateCcw } from 'lucide-react'
import type { PartTypeDefinition as Definition } from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { fileLimit, partScript, reviewPartScript, runnerTypeLabels, type Convert } from './part-script'

interface Props {
  def: Definition
  change?: (d: Definition) => void
  convert?: Convert
}

type Review = ReturnType<typeof reviewPartScript>

function summary(def: Definition) {
  const count = (n: number, name: string) => n + ' ' + name + (n === 1 ? '' : 's')
  return [
    count(def.model?.features.length ?? def.geometry.length, def.model ? 'feature' : 'shape'),
    count(def.typeParams.length + def.instanceParams.length, 'parameter'),
    count(def.connectors.length, 'connection'),
  ].join(' · ')
}

export function ScriptTools({ def, change, convert }: Props) {
  const script = useMemo(() => partScript(def), [def])
  const json = useMemo(() => JSON.stringify(def, null, 2), [def])
  const [format, setFormat] = useState<'Script' | 'JSON'>('Script')
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [types, setTypes] = useState<string[]>([])
  const [chosen, setChosen] = useState('')
  const [loading, setLoading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const editable = change && def.source.kind !== 'script'
  const base = format === 'Script' && script !== null ? script : json
  const text = draft?.text ?? base
  const stale = draft != null && draft.base !== json

  function reset() {
    setDraft(null)
    setReview(null)
    setTypes([])
    setChosen('')
    setNotice('')
    setError('')
  }
  function edit(value: string) {
    setDraft({ text: value, base: draft?.base ?? json })
    setReview(null)
    setTypes([])
    setChosen('')
    setNotice('')
    setError('')
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setNotice('Copied to clipboard.')
    } catch {
      editor.current?.select()
      setNotice('Text selected. Press Ctrl+C or ⌘C to copy.')
    }
  }
  function download() {
    const name = (def.familyName + '-' + def.typeName).replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 100)
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name + (text.trimStart().startsWith('{') ? '.json' : '.ts')
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function load(input: File) {
    setLoading(true)
    try {
      if (input.size > fileLimit) throw new Error('Choose a file under 4 MB.')
      edit(await input.text())
      setNotice(input.name + ' opened for review.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this file.')
    } finally {
      setLoading(false)
    }
  }
  function inspect(selection = '') {
    setReview(null)
    setChosen(selection)
    setNotice('')
    setError('')
    try {
      if (!selection) {
        const labels = runnerTypeLabels(text)
        setTypes(labels)
        if (labels.length > 1) return
      }
      setReview(reviewPartScript(text, def, convert, Number(selection)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check the part definition.')
    }
  }

  return <section aria-label="Part script" className="min-w-0 space-y-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-1.5 font-semibold"><CodeXml className="size-4" />Part script</h3>
      {editable && <>
        <input ref={file} type="file" className="hidden" accept=".ts,.json" aria-label="Import part file" onChange={e => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          if (picked) void load(picked)
        }} />
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => file.current?.click()}>
          <FolderOpen />Open file
        </Button>
      </>}
    </div>
    <p className="leading-relaxed text-muted-foreground">
      {script == null ? 'This part exceeds the script size limit. Export its full JSON definition.'
        : editable ? 'Edit the JSON or open a part definition or script result. Run custom code in the MutinyBIM script runner.'
          : 'Export this definition to run in the MutinyBIM script runner. Make a copy to edit it.'}
    </p>
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1">
        {draft ? <span className="px-1 text-muted-foreground">Draft</span> :
          (['Script', 'JSON'] as const).map(f => <Button type="button" size="xs" key={f} disabled={loading || (!script && f === 'Script')}
            variant={(script ? format : 'JSON') === f ? 'secondary' : 'ghost'} aria-pressed={(script ? format : 'JSON') === f} onClick={() => { setFormat(f); setNotice('') }}>{f}</Button>)}
        <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={copy}><Copy />Copy</Button>
        <Button type="button" variant="ghost" size="xs" onClick={download}><Download />Download</Button>
      </div>
      <textarea ref={editor} aria-label="Part script or JSON" value={text} onChange={e => edit(e.target.value)}
        spellCheck={false} autoCapitalize="off" autoCorrect="off" readOnly={!editable || loading} wrap="off"
        className="block h-56 min-h-32 w-full min-w-0 resize-y rounded-lg border bg-background p-2 font-mono text-xs leading-5 focus-visible:ring-1 focus-visible:ring-ring" />
    </div>
    {notice && <p role="status" className="break-words text-muted-foreground">{notice}</p>}
    {(stale || error) && <p role="alert" className="break-words text-destructive">
      {stale ? 'The part changed while this draft was open. Copy the draft before you reset.' : error}
    </p>}
    {editable && !stale && types.length > 1 && <label className="block space-y-1.5">
      <span>Choose a part to import</span>
      <select value={chosen} disabled={loading} onChange={e => inspect(e.target.value)}
        className="h-8 w-full rounded-md border bg-background px-1.5 text-xs">
        <option value="" disabled>{types.length} parts in this file</option>
        {types.map((name, i) => <option key={i} value={i}>{name}</option>)}
      </select>
    </label>}
    {review && !stale && <div className="space-y-1.5 rounded-lg border bg-muted/40 p-2 leading-relaxed" aria-live="polite">
      <strong className="block break-words">{review.next.familyName} · {review.next.typeName}</strong>
      <div>{summary(review.next)}</div>
      {review.copy && <p>Creates an independent copy. The original part stays unchanged.</p>}
      {review.converted && <p>Solid shapes become editable sketches.</p>}
      <p>You can undo this change. Save the part to keep it.</p>
    </div>}
    {editable && <div className="flex flex-wrap justify-end gap-2">
      {draft && <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={reset}><RotateCcw />Reset</Button>}
      {review && !stale
        ? <Button type="button" size="sm" disabled={loading} onClick={() => {
          change(review.next)
          reset()
          setNotice('Applied to this draft.')
        }}><Check />Apply changes</Button>
        : <Button type="button" variant="outline" size="sm" disabled={!draft || stale || !text.trim() || loading} onClick={() => inspect()}>Review changes</Button>}
    </div>}
  </section>
}
