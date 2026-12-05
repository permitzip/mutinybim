/** @jest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState } from '@permitzip/bim-kernel'
import { exportTo, type ExportedArtifact } from '@permitzip/bim-kernel/formats'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { initPartGeometry } from '../src/contracts/bim/part-geometry'
import { Export3dDialog } from '../src/editor/export-3d/Export3dDialog'

jest.mock('../src/contracts/bim/part-geometry', () => ({ initPartGeometry: jest.fn(async () => undefined) }))
jest.mock('@permitzip/bim-kernel/formats', () => {
  const actual = jest.requireActual<typeof import('@permitzip/bim-kernel/formats')>('@permitzip/bim-kernel/formats')
  return { ...actual, exportTo: jest.fn(actual.exportTo) }
})

const createUrl = jest.fn((_blob: Blob) => 'blob:prepared-mesh')
const revokeUrl = jest.fn()
Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl })
Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl })

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
})

beforeEach(() => {
  jest.mocked(exportTo).mockClear()
  jest.mocked(initPartGeometry).mockClear()
  createUrl.mockClear()
})

function fixture(): ModelState {
  let model: ModelState = { modelId: 'mesh-review', revision: asRevision(12), settings: DEFAULT_SETTINGS, elements: {}, connections: [] }
  const add = (command: Command) => {
    const made = withUpgradePolicy(() => true, () => executeCommand(model, command))
    if (!made.ok) throw new Error(made.error.message)
    model = made.model
  }
  add({ type: 'create_level', levelId: 'L1', name: 'Ground', elevationMm: 0 })
  add({ type: 'create_level', levelId: 'L2', name: 'Upstairs', elevationMm: 4000 })
  for (const [levelId, wallId] of [['L1', 'wall-a'], ['L2', 'wall-b']] as const) {
    add({
      type: 'add_architecture', levelId, openings: [], rooms: [], casework: [],
      walls: [{ wallId, start: { x: 1000, y: 2000 }, end: { x: 7000, y: 2000 }, thicknessMm: 200, heightMm: 3500, wallType: 'Exterior Wall' }],
    })
  }
  return model
}

function show(model: ModelState, ids: readonly string[], theme: 'light' | 'dark' = 'light') {
  return <MutinyThemeProvider colorScheme={theme} applyToDocument>
    <Export3dDialog model={model} projectName="Mesh proof" selectedIds={ids} onClose={() => undefined} />
  </MutinyThemeProvider>
}

async function prepare() {
  fireEvent.click(screen.getByRole('button', { name: 'Prepare export preview' }))
  return within(await screen.findByRole('region', { name: 'Prepared 3D export' }))
}

function artifact(): ExportedArtifact {
  const call = jest.mocked(exportTo).mock.results.at(-1)
  if (call?.type !== 'return') throw new Error('No artifact was prepared')
  return call.value
}

function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = reject
    reader.readAsArrayBuffer(blob)
  })
}

function chooseOption(testId: string, option: RegExp) {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
}

it.each(['light', 'dark'] as const)('downloads the exact reviewed GLB bytes once in %s', async (theme) => {
  const model = fixture()
  const before = JSON.stringify(model)
  const missing = Array.from({ length: 10 }, (_, i) => `missing-${i}`)
  render(show(model, ['wall-a', ...missing], theme))
  const dialog = screen.getByRole('dialog')
  expect(dialog.closest('[data-mutiny-scheme]')).toHaveAttribute('data-mutiny-scheme', theme)
  const review = await prepare()
  const prepared = artifact()
  const expected = new Uint8Array(prepared.bytes)
  expect(review.getByText('Selected elements (11) · working model revision 12')).toBeInTheDocument()
  expect(review.getByText(/m, Y-up, right handed.*Model coordinates.*\(0, 0, 0\) mm/)).toBeInTheDocument()
  expect(review.getByText('Included 1 object')).toBeInTheDocument()
  expect(review.getByText('wall-a')).toBeInTheDocument()
  expect(review.queryByText('wall-b')).not.toBeInTheDocument()
  expect(review.getByText(/Not found in this model \(10\)/)).toBeInTheDocument()
  expect(review.getByText('Showing 8 of 10 IDs.')).toBeInTheDocument()
  expect(review.getByText(`File digest ${prepared.row.digest}`)).toBeInTheDocument()
  expect(exportTo).toHaveBeenCalledTimes(1)
  expect(createUrl).not.toHaveBeenCalled()
  const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('Mesh-proof-11-selected.glb')
    expect(this.href).toBe('blob:prepared-mesh')
  })
  // The download is a snapshot, not another call or a later read of a mutable writer buffer.
  prepared.bytes[0] = 0
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and download GLB' }))
  expect(exportTo).toHaveBeenCalledTimes(1)
  expect(createUrl).toHaveBeenCalledTimes(1)
  expect(download).toHaveBeenCalledTimes(1)
  const blob = createUrl.mock.calls[0]![0]
  expect(blob.type).toBe('model/gltf-binary')
  const bytes = await blobBytes(blob)
  expect(bytes).toEqual(expected)
  const view = new DataView(bytes.buffer)
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))))
  expect(gltf.nodes.map((node: { extras: { mutinybimId: string } }) => node.extras.mutinybimId)).toEqual(['wall-a'])
  expect(JSON.stringify(model)).toBe(before)
  expect(screen.queryByRole('button', { name: 'Confirm and download GLB' })).not.toBeInTheDocument()
})

it.each([
  { choice: /Wavefront OBJ/, format: 'OBJ', mediaType: 'model/obj' },
  { choice: /Binary STL/, format: 'STL', mediaType: 'model/stl' },
])('downloads the exact reviewed $format bytes without running the writer again', async ({ choice, format, mediaType }) => {
  render(show(fixture(), ['wall-a']))
  chooseOption('export-3d-format', choice)
  const review = await prepare()
  const prepared = artifact()
  const expected = new Uint8Array(prepared.bytes)
  expect(review.getByText(`File digest ${prepared.row.digest}`)).toBeVisible()
  expect(review.getByText('wall-a')).toBeVisible()
  expect(expected.byteLength).toBeGreaterThan(0)
  expect(createUrl).not.toHaveBeenCalled()

  const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe(`wall-a.${format.toLowerCase()}`)
  })
  // Change the returned writer buffer after review. Confirmation must use its copy.
  prepared.bytes[0] = prepared.bytes[0]! ^ 0xff
  fireEvent.click(screen.getByRole('button', { name: `Confirm and download ${format}` }))
  expect(exportTo).toHaveBeenCalledTimes(1)
  expect(download).toHaveBeenCalledTimes(1)
  expect(createUrl).toHaveBeenCalledTimes(1)
  const blob = createUrl.mock.calls[0]![0]
  expect(blob.type).toBe(mediaType)
  expect(await blobBytes(blob)).toEqual(expected)
  expect(screen.queryByRole('button', { name: /Confirm and download/ })).not.toBeInTheDocument()
})


it('drops a prepared file when selection, model revision, working snapshot, or centering changes', async () => {
  const model = fixture()
  const { rerender } = render(show(model, ['wall-a']))
  let review = await prepare()
  expect(review.getByText(/Recentered.*\(4000, 2000, 0\) mm/)).toBeInTheDocument()
  function noDownload() {
    expect(screen.queryByRole('button', { name: /Confirm and download/ })).not.toBeInTheDocument()
    expect(createUrl).not.toHaveBeenCalled()
  }
  rerender(show(model, ['wall-b']))
  noDownload()
  expect(screen.getByText('The model or selection changed. Prepare another export preview.')).toBeInTheDocument()
  review = await prepare()
  expect(review.getByText('wall-b')).toBeInTheDocument()
  const next = { ...model, revision: asRevision(13) }
  rerender(show(next, ['wall-b']))
  noDownload()
  await prepare()
  const edited = { ...next, elements: { ...next.elements } }
  rerender(show(edited, ['wall-b']))
  noDownload()
  await prepare()
  fireEvent.click(screen.getByRole('checkbox', { name: /Center at origin/ }))
  noDownload()
  rerender(show(edited, []))
  expect(screen.getByText(/selection is now empty/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Prepare export preview' })).toBeDisabled()
  expect(exportTo).toHaveBeenCalledTimes(4)
})

it('expires settings and uses the exact level scope and effective OBJ coordinates after preparing again', async () => {
  render(show(fixture(), ['wall-a']))
  await prepare()
  chooseOption('export-3d-format', /Wavefront OBJ/)
  expect(screen.queryByRole('region', { name: 'Prepared 3D export' })).not.toBeInTheDocument()
  await prepare()
  chooseOption('export-3d-unit', /Feet/)
  expect(screen.queryByRole('button', { name: /Confirm and download/ })).not.toBeInTheDocument()
  await prepare()
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Up axis' }), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: /Z-up/ }), { key: 'Enter' })
  expect(screen.queryByRole('button', { name: /Confirm and download/ })).not.toBeInTheDocument()
  chooseOption('export-3d-scope', /Level: Upstairs/)
  const review = await prepare()
  expect(review.getByText('Level: Upstairs (L2) · working model revision 12')).toBeInTheDocument()
  expect(review.getByText(/ft, Z-up, right handed.*Preserved/)).toBeInTheDocument()
  expect(review.getByText('wall-b')).toBeInTheDocument()
  expect(artifact().row.scope).toEqual({ kind: 'level', levelId: 'L2' })
  expect(createUrl).not.toHaveBeenCalled()
})

it('keeps the actual empty-scope exclusions visible without offering a download', async () => {
  render(show(fixture(), ['not-present']))
  const review = await prepare()
  expect(screen.getByText(/No 3D geometry matched/)).toBeInTheDocument()
  expect(review.getByText('Included 0 objects')).toBeInTheDocument()
  expect(review.getByText('not-present')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Confirm and download/ })).not.toBeInTheDocument()
  expect(createUrl).not.toHaveBeenCalled()
})

it('discards an in-flight preparation before it can call the writer if the inputs change', async () => {
  let finish!: () => void
  jest.mocked(initPartGeometry).mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
  const model = fixture()
  const { rerender } = render(show(model, ['wall-a']))
  fireEvent.click(screen.getByRole('button', { name: 'Prepare export preview' }))
  expect(screen.getByRole('button', { name: 'Preparing file…' })).toBeDisabled()
  rerender(show(model, ['wall-b']))
  await act(async () => { finish() })
  expect(exportTo).not.toHaveBeenCalled()
  expect(createUrl).not.toHaveBeenCalled()
  expect((await prepare()).getByText('wall-b')).toBeInTheDocument()
  expect(exportTo).toHaveBeenCalledTimes(1)
})
