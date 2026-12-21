/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  asRevision,
  commandSchema,
  detailAssemblyCommands,
  executeCommand,
  type Command,
  type DetailAssemblyDef,
  type DrawingItem,
  type ModelState,
  type Sheet,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { createLocalDataHost } from '../src/host/local-data'
import { SheetContentLibraryDialog } from '../src/editor/views-sheets/SheetContentLibraryDialog'
import { SaveDetailDialog } from '../src/editor/views-sheets/SaveDetailDialog'
import { loadDetailLibrary, saveReusableDetail, type DetailLibraryAccess } from '../src/editor/views-sheets/detail-library-client'

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') Object.defineProperty(globalThis, 'PointerEvent', { value: MouseEvent, configurable: true })
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
})

const DRAWING: DetailAssemblyDef = {
  id: 'drawn',
  name: 'Drawn',
  discipline: 'structure',
  category: 'Footings',
  widthMm: 1000,
  heightMm: 600,
  items: [
    { id: 'footing', kind: 'rect', points: [{ x: 0, y: 0 }, { x: 1000, y: 300 }], lineStyle: { weight: 'wide' } },
    { id: 'bars', kind: 'line', points: [{ x: 60, y: 60 }, { x: 940, y: 60 }], lineStyle: { weight: 'thin', pattern: 'dashed' } },
    { id: 'note', kind: 'text_note', at: { x: 700, y: 560 }, width: 80, text: '#5 EACH WAY', textSize: 3, leaders: [{ to: { x: 900, y: 60 }, arrow: 'dot' }] },
  ],
}

let counter = 0
const uid = (tag: string) => `${tag}-${Date.now()}-${++counter}`

function run(model: ModelState, command: Record<string, unknown> & { readonly type: string }): ModelState {
  const res = executeCommand(model, commandSchema.parse(command))
  if (!res.ok) throw new Error('error' in res ? res.error.message : 'command failed')
  return { ...res.model, revision: asRevision(model.revision + 1) }
}

function modelWithDrawnDetail(): { model: ModelState; view: ViewElement; sheet: Sheet } {
  let m: ModelState = { modelId: uid('model'), revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  m = run(m, { type: 'create_view', viewId: 'v1', name: 'Typical pad footing', viewType: 'detail', props: { scale: 20 } })
  m = run(m, { type: 'batch_edits', label: 'draw', commands: detailAssemblyCommands(DRAWING, { ownerId: 'v1', idPrefix: 'd', origin: { x: 4000, y: 2500 } }) })
  m = run(m, { type: 'create_sheet', sheetId: 'sheet-1', number: 'S-101', name: 'Details' })
  const view = m.elements.v1
  const sheet = m.elements['sheet-1']
  if (view?.kind !== 'view' || sheet?.kind !== 'sheet') throw new Error('setup')
  return { model: m, view, sheet }
}

const access = (projectId: string, host = createLocalDataHost()): DetailLibraryAccess => ({ port: host.firmLibrary, projectId })
const itemsOf = (m: ModelState, owner: string) => Object.values(m.elements).filter((e): e is DrawingItem => e.kind === 'drawing_item' && e.ownerId === owner && !e.deleted)

async function writable(a: DetailLibraryAccess, kind: 'firm' | 'project') {
  const loaded = await loadDetailLibrary(a)
  const scope = loaded.scopes.find((s) => s.kind === kind && s.canPublish)
  if (!scope) throw new Error(`no writable ${kind} scope`)
  return { scope, all: loaded.scopes }
}

describe('Save as reusable detail: save, find, place and reuse', () => {
  it('saves a drawn detail to the firm library and the Content Library finds it in another project, with where it came from', async () => {
    const { model, view, sheet } = modelWithDrawnDetail()
    const firstProject = access(uid('p'))
    const { scope, all } = await writable(firstProject, 'firm')
    const name = uid('Typical pad footing')
    const saved = await saveReusableDetail(firstProject, model, view.id, { name, discipline: 'structure', category: 'Footings', scope, defaultScale: 20 }, all)
    expect(saved.ok).toBe(true)
    if (!saved.ok) return

    // Another project, a fresh host over the same stored library, sees it.
    const submitted: Command[] = []
    render(
      <SheetContentLibraryDialog
        sheet={sheet}
        model={model}
        submit={(cmd) => {
          submitted.push(cmd)
          return null
        }}
        onClose={jest.fn()}
        onPlaced={jest.fn()}
        detailLibrary={access(uid('another-project'))}
      />,
    )
    const row = await screen.findByTestId(`sheet-content-row-${saved.itemId}`)
    expect(row).toHaveTextContent(name)
    expect(screen.getByTestId(`sheet-content-source-${saved.itemId}`)).toHaveTextContent('Firm')

    fireEvent.click(screen.getByTestId(`sheet-content-check-${saved.itemId}`))
    fireEvent.click(screen.getByTestId('sheet-content-library-place'))
    expect(submitted).toHaveLength(1)
    const batch = submitted[0]
    if (batch?.type !== 'batch_edits') throw new Error('expected one atomic batch (one undo step)')

    // Applying it draws the same content as the original, in a new detail view on the sheet.
    let after = model
    for (const c of batch.commands) after = run(after, { ...c })
    const created = batch.commands.find((c) => c.type === 'create_view')
    if (created?.type !== 'create_view') throw new Error('no detail view created')
    const copy = itemsOf(after, created.viewId)
    const original = itemsOf(model, 'v1')
    expect(copy).toHaveLength(original.length)
    expect(copy.map((i) => i.shape).sort()).toEqual(original.map((i) => i.shape).sort())
    expect(copy.some((i) => i.shape === 'text' && (i.note?.leader || (i.note?.leaders?.length ?? 0) > 0))).toBe(true)
  })

  it('keeps a project detail in its own project and does not claim it is shared', async () => {
    const { model, view } = modelWithDrawnDetail()
    const host = createLocalDataHost()
    const mine = access(uid('p-mine'), host)
    const { scope, all } = await writable(mine, 'project')
    const saved = await saveReusableDetail(mine, model, view.id, { name: uid('Project only'), discipline: 'structure', category: 'Footings', scope }, all)
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const here = await loadDetailLibrary(mine)
    expect(here.layers.flatMap((l) => l.items.map((i) => i.id))).toContain(saved.itemId)
    const elsewhere = await loadDetailLibrary(access(uid('p-other'), host))
    expect(elsewhere.layers.flatMap((l) => l.items.map((i) => i.id))).not.toContain(saved.itemId)
  })

  it('rechecks read and publish capabilities, even after a successful load', async () => {
    const { model, view } = modelWithDrawnDetail()
    const original = access(uid('private'))
    const { scope, all } = await writable(original, 'project')
    const form = { name: uid('Confidential'), discipline: 'structure', category: 'Footings', scope }
    const saved = await saveReusableDetail(original, model, view.id, form, all)
    if (!saved.ok || !original.port) throw new Error('setup')
    expect((await loadDetailLibrary(original)).layers.flatMap((l) => l.items.map((i) => i.id))).toContain(saved.itemId)
    const publish = jest.fn()
    const get = jest.fn().mockRejectedValue(new Error('permission revoked'))
    const changed = { ...original, port: { ...original.port, get, publish } }
    const again = await loadDetailLibrary(changed)
    expect(again.layers.flatMap((l) => l.items.map((i) => i.id))).not.toContain(saved.itemId)
    expect(get).toHaveBeenCalled()
    const elsewhere = { ...changed, projectId: uid('elsewhere') }
    expect((await saveReusableDetail(elsewhere, model, view.id, form, all)).ok).toBe(false)
    expect(publish).not.toHaveBeenCalled()
  })

  it('never reuses an id: saving the same name twice keeps both', async () => {
    const { model, view } = modelWithDrawnDetail()
    const a = access(uid('p'))
    const { scope, all } = await writable(a, 'firm')
    const name = uid('Same name')
    const one = await saveReusableDetail(a, model, view.id, { name, discipline: 'structure', category: 'Footings', scope }, all)
    const two = await saveReusableDetail(a, model, view.id, { name, discipline: 'structure', category: 'Footings', scope }, all)
    expect(one.ok && two.ok).toBe(true)
    if (!one.ok || !two.ok) return
    expect(two.itemId).not.toBe(one.itemId)
    const ids = (await loadDetailLibrary(a)).layers.flatMap((l) => l.items.map((i) => i.id))
    expect(ids).toEqual(expect.arrayContaining([one.itemId, two.itemId]))
  })

  it('refuses, naming the item, when the drawing holds a dimension, and saves nothing', async () => {
    const { model, view } = modelWithDrawnDetail()
    const withDim = run(model, { type: 'add_drawing_item', itemId: 'dim-1', ownerId: 'v1', shape: 'dimension', points: [{ x: 4000, y: 2500 }, { x: 5000, y: 2500 }] })
    const a = access(uid('p'))
    const { scope, all } = await writable(a, 'firm')
    const before = (await loadDetailLibrary(a)).layers.flatMap((l) => l.items).length
    const outcome = await saveReusableDetail(a, withDim, view.id, { name: uid('Has a dimension'), discipline: 'structure', category: 'Footings', scope }, all)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.message).toMatch(/Nothing was saved/)
    expect(outcome.unsupported?.map((u) => u.itemId)).toEqual(['dim-1'])
    expect((await loadDetailLibrary(a)).layers.flatMap((l) => l.items)).toHaveLength(before)
  })

  it('says there is nowhere to save when no library is connected', async () => {
    const { model, view } = modelWithDrawnDetail()
    const none: DetailLibraryAccess = { port: undefined, projectId: 'x' }
    const outcome = await saveReusableDetail(none, model, view.id, { name: 'x', discipline: 'structure', category: 'c', scope: { id: 's', kind: 'firm', name: 'F', canPublish: true } }, [])
    expect(outcome.ok).toBe(false)
    expect(await loadDetailLibrary(none)).toEqual({ layers: [], scopes: [], notes: [] })
  })

  it('the Save dialog saves from the form and the unsupported items are listed when it cannot', async () => {
    const { model, view } = modelWithDrawnDetail()
    const a = access(uid('p'))
    const onSaved = jest.fn()
    const { unmount } = render(<SaveDetailDialog model={model} view={view} library={a} onClose={jest.fn()} onSaved={onSaved} />)
    await waitFor(() => expect(screen.getByTestId('save-detail-submit')).not.toBeDisabled())
    fireEvent.change(screen.getByTestId('save-detail-name'), { target: { value: uid('From the dialog') } })
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-detail-submit'))
    })
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(onSaved.mock.calls[0]?.[0]).toMatch(/Saved/)
    unmount()

    const withDim = run(model, { type: 'add_drawing_item', itemId: 'dim-1', ownerId: 'v1', shape: 'dimension', points: [{ x: 4000, y: 2500 }, { x: 5000, y: 2500 }] })
    const onSaved2 = jest.fn()
    render(<SaveDetailDialog model={withDim} view={view} library={a} onClose={jest.fn()} onSaved={onSaved2} />)
    await waitFor(() => expect(screen.getByTestId('save-detail-submit')).not.toBeDisabled())
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-detail-submit'))
    })
    expect(await screen.findByTestId('save-detail-error')).toHaveTextContent(/Nothing was saved/)
    expect(screen.getByTestId('save-detail-unsupported')).toHaveTextContent(/dimension/i)
    expect(onSaved2).not.toHaveBeenCalled()
  })
})
