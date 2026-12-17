'use client'

import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, Box, Check, CirclePlus, PencilRuler, Search, X } from 'lucide-react'
import { partGroupName } from '@permitzip/bim-kernel'
import { MutinyIcon, useStudioAppearance } from '@permitzip/bim-ui'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { cn } from '../../ui/cn'
import type { CatalogEntry } from '../model-session'
import type { FirmLibraryStatus } from '../part-editor/use-firm-part-library'
import { PartPreview } from './PartPreview'
import { ProductInspector } from './ProductInspector'
import { groupParts, preferredEntries, productEntry } from './group-parts'
import { partEditBlockedReason } from './part-edit'

const sources = ['All', 'Products', 'Project', 'Starter', 'Firm'] as const
const sourceOf = (entry: CatalogEntry) => entry.inModel ? 'Project' : entry.library === 'firm' ? 'Firm' : 'Starter'

interface Props {
  entries: readonly CatalogEntry[]
  selectedId: string | null
  title: string
  canEdit: boolean
  usePlan: boolean
  firm: FirmLibraryStatus
  retry: () => void
  onClose: () => void
  onNew: () => void
  onEdit: (entry: CatalogEntry) => void
  onPlace: (entry: CatalogEntry) => void
}

export default function PartLibrary({ entries, selectedId, title, canEdit, usePlan, firm, retry, onClose, onNew, onEdit, onPlace }: Props) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [focus, setFocus] = useState<boolean>()
  const [details, setDetails] = useState(false)
  const [source, setSource] = useState<typeof sources[number]>('All')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState(selectedId)
  const [limit, setLimit] = useState(60)
  const grid = useRef<HTMLDivElement>(null)
  const studio = useStudioAppearance()
  const groups = useMemo(() => {
    const visible = source === 'All' ? preferredEntries(entries)
      : source === 'Products' ? entries.filter(productEntry)
      : entries.filter(e => sourceOf(e) === source && (source !== 'Starter' || !productEntry(e)))
    return groupParts(visible, search)
  }, [source, entries, search])
  const results = groups.filter(g => !category || category === g.category).flatMap(g => g.families.flatMap(f => f.types))
  const selection = results.find(e => e.typeId === picked) ?? results[0]
  const product = !!selection && productEntry(selection)
  const expanded = product && (focus ?? results.length === 1)
  const blocked = selection ? partEditBlockedReason(selection, canEdit) : null
  function reset() {
    setFocus(undefined)
    setLimit(60)
    if (grid.current) grid.current.scrollTop = 0
  }
  function clear() {
    setSearch('')
    setSource('All')
    setCategory('')
    reset()
  }
  const chooseCategory = (value: string) => {
    setCategory(value)
    reset()
  }
  const categoryButton = (id: string, label: string, count: number) => (
    <Button key={id} variant="ghost" size="sm" aria-pressed={id === category} className="w-full justify-start gap-2 px-2 text-xs aria-pressed:bg-(--mutiny-accent-subtle)" onClick={() => chooseCategory(id)}>
      <span className="min-w-0 truncate">{label}</span><span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{count}</span>
    </Button>
  )
  return (
    <section aria-label="Part library" data-testid="part-library" className="flex size-full min-h-0 flex-col bg-background" onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') details ? setDetails(false) : focus ? setFocus(false) : search ? setSearch('') : onClose()
    }}>
      <header className="dark flex h-12 shrink-0 items-center gap-3 border-b bg-(--mutiny-panel) px-3 text-(--mutiny-text)" style={studio?.headerVars}>
        <MutinyIcon className="size-6" />
        <Button variant="ghost" size="sm" className="min-w-0 shrink" onClick={onClose} aria-label="Return to project">
          <ArrowLeft /><span className="max-w-56 truncate max-sm:hidden">{title}</span>
        </Button>
        <h1 className="shrink-0 border-l pl-3 text-sm font-semibold">Part library</h1>
        <Button size="sm" className="ml-auto" disabled={!canEdit} onClick={onNew}><CirclePlus />New part</Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r p-3 md:flex">
          <h2 className="px-2 py-2 text-xs font-medium text-muted-foreground">Categories</h2>
          {categoryButton('', 'All categories', groups.reduce((n, g) => n + g.count, 0))}
          {groups.map(g => categoryButton(g.category, g.label, g.count))}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-3 border-b p-3">
            <div className="relative min-w-44 flex-1">
              <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input autoFocus aria-label="Search parts" placeholder="Search parts, models or connections" className="h-9 px-9" value={search} onChange={e => { setSearch(e.target.value); reset() }} />
              {search && <Button className="absolute top-0.5 right-1" variant="ghost" size="icon-sm" aria-label="Clear search" onClick={() => { setSearch(''); reset() }}><X /></Button>}
            </div>
            <div className="flex items-center rounded-lg bg-muted p-0.5">
              {sources.map(s => (s === 'Firm' && firm.state === 'none') || (s === 'Products' && !entries.some(productEntry)) ? null : (
                <Button key={s} variant="ghost" size="sm" className="px-2 text-xs aria-pressed:bg-background aria-pressed:shadow-sm" aria-pressed={s === source} onClick={() => { setSource(s); chooseCategory('') }}>{s}</Button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 px-4 py-2 text-xs">
            <strong>{results.length} {results.length === 1 ? 'part' : 'parts'}</strong>
            {category && <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => chooseCategory('')}>{entries.find(e => e.definition.category === category)?.categoryLabel}<X /></Button>}
            {firm.state === 'loading' && <span>Loading firm library…</span>}
            {firm.state === 'failed' && <Button size="sm" variant="ghost" onClick={retry}>Retry firm library</Button>}
            <select aria-label="Category" className="ml-auto max-w-36 bg-background md:hidden" value={category} onChange={e => chooseCategory(e.target.value)}>
              <option value="">All categories</option>
              {groups.map(g => <option key={g.category} value={g.category}>{g.label}</option>)}
            </select>
          </div>
          {expanded && <div ref={setStage} className="mx-3 mb-3 hidden min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-(--mutiny-panel) lg:flex" />}
          <div ref={grid} className={cn('min-h-0 flex-1 overflow-y-auto px-3 pb-4', expanded && 'lg:hidden')}>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,158px),1fr))] gap-2.5 max-sm:grid-cols-2">
              {results.slice(0, limit).map(entry => (
                <button key={entry.typeId} type="button" aria-pressed={selection === entry} data-testid={'library-part-'+entry.typeId}
                  className={cn('group flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border bg-background p-2 text-left transition-colors hover:border-(--mutiny-muted) focus-visible:outline-2', selection === entry && 'border-(--mutiny-selection) ring-1 ring-inset ring-(--mutiny-selection)')}
                  onClick={() => setPicked(entry.typeId)}>
                  <PartPreview definition={entry.definition} className="aspect-[1.5] w-full" />
                  <span className="mt-1 flex w-full items-center gap-1 text-[11px] text-muted-foreground">
                    <span className="truncate">{entry.categoryLabel}</span>{entry.inModel && <span className="ml-auto text-[10px] font-semibold">Project</span>}{selection === entry && <Check className="ml-auto size-3.5 shrink-0 text-(--mutiny-selection)" />}
                  </span>
                  <span className="line-clamp-2 text-xs font-semibold break-words">{partGroupName(entry.definition)}</span>
                  <span title={entry.definition.typeName} className="line-clamp-2 w-full text-xs text-muted-foreground">{entry.definition.typeName}</span>
                </button>
              ))}
            </div>
            {results.length > limit && <Button className="mt-4 w-full" variant="outline" onClick={() => setLimit(n => n + 60)}>Show more parts ({results.length - limit})</Button>}
            {!selection && <div className="flex h-full flex-col items-center justify-center gap-3 text-sm" role="status"><Search />No parts match these filters<Button variant="outline" onClick={clear}>Clear filters</Button></div>}
          </div>
          {selection && product && <Button size="sm" className="m-2 lg:hidden" onClick={() => setDetails(true)}><span className="truncate">Inspect {selection.definition.typeName}</span></Button>}
          {selection && !product && <div className="flex items-center gap-2 border-t p-2 lg:hidden">
            <span className="min-w-0 flex-1 truncate text-xs">{selection.definition.typeName}</span>
            <Button size="sm" variant="outline" disabled={!!blocked} title={blocked ?? undefined} onClick={() => onEdit(selection)}>Edit</Button>
            <Button size="sm" disabled={!canEdit} onClick={() => onPlace(selection)}>{usePlan ? 'Place in plan' : 'Place part'}</Button>
          </div>}
        </div>
        {selection && product && <aside aria-label="Selected product" className={cn('min-h-0 shrink-0 border-l lg:block lg:w-[300px] xl:w-[340px]', details ? 'max-lg:absolute max-lg:inset-0 max-lg:z-10' : 'hidden')}>
          <ProductInspector key={selection.typeId} entry={selection} stage={expanded ? stage : null} onExpand={() => setFocus(!expanded)} usePlan={usePlan} canEdit={canEdit} onPlace={onPlace} onClose={() => setDetails(false)} />
        </aside>}
        {selection && !product && <aside className="hidden w-[300px] shrink-0 flex-col gap-4 overflow-y-auto border-l p-4 lg:flex xl:w-[340px]" aria-label="Selected part">
          <PartPreview definition={selection.definition} className="aspect-[1.4] w-full" />
          <div className="space-y-1 break-words">
            <div className="text-xs text-muted-foreground">{selection.categoryLabel}</div>
            <h2 className="text-base leading-tight font-semibold">{partGroupName(selection.definition)}</h2>
            <p className="text-sm">{selection.definition.typeName}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Button disabled={!canEdit} onClick={() => onPlace(selection)}><Box />{usePlan ? 'Place in plan' : 'Place part'}</Button>
            <Button variant="outline" disabled={!!blocked} onClick={() => onEdit(selection)}><PencilRuler />Edit part</Button>
            {blocked && <p className="text-xs text-muted-foreground">{blocked}</p>}
          </div>
          <dl className="grid grid-cols-[1fr_auto] gap-3 border-t pt-4 text-xs">
            <dt>Library</dt><dd>{sourceOf(selection)}</dd>
            <dt>Connectors</dt><dd>{selection.definition.connectors.length}</dd>
            <dt>Parameters</dt><dd>{selection.definition.typeParams.length + selection.definition.instanceParams.length}</dd>
          </dl>
        </aside>}
      </div>
    </section>
  )
}
