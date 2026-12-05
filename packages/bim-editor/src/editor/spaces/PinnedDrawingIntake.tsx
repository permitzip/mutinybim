'use client'

import { useRef, useState, type FormEvent } from 'react'
import type { DrawingCoordinateReview, DrawingIntakeReceipt } from '@permitzip/bim-kernel'
import type { EditorDataAnswer, EditorUnderlaysPort } from '@permitzip/bim-editor-host'
import { Alert, Button, Input, Textarea } from '@permitzip/bim-ui'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'

type Port = NonNullable<EditorUnderlaysPort['pinnedDrawings']>
interface Review {
  readonly reviewId: string | null
  readonly details: readonly {
    readonly receiptId: string
    readonly source: DrawingIntakeReceipt['source']
    readonly layers: readonly string[]
    readonly references?: DrawingIntakeReceipt['references']
    readonly warnings: readonly string[]
    readonly alignment: DrawingCoordinateReview
  }[]
}
type SavedPins = readonly { readonly format: string; readonly receiptId: string; readonly coordinateSetupId: string }[]

async function response(answer: EditorDataAnswer): Promise<unknown> {
  const body: unknown = await answer.json()
  if (answer.ok) return body
  const error = body && typeof body === 'object' && 'error' in body ? body.error : null
  throw new Error(typeof error === 'string' ? error : 'The local drawing request did not complete.')
}

export function PinnedDrawingIntake({ port, modelId, levelId, done }: { readonly port: Port; readonly modelId: string; readonly levelId: string; readonly done: () => void }) {
  const [checked, setChecked] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<SavedPins | null>(null)
  const generation = useRef(0)
  const setDirty = () => { generation.current++; setChecked(null); setError(null); setSaved(null) }
  const review = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setDirty()
    const current = generation.current
    const body = new FormData(e.currentTarget)
    body.set('model', modelId)
    body.set('level', levelId)
    setBusy(true)
    try {
      const read = await response(await port.review(body)) as Review
      if (current === generation.current) setChecked(read)
    } catch (failure) {
      if (current === generation.current) setError(failure instanceof Error ? failure.message : String(failure))
    } finally { setBusy(false) }
  }
  const approve = async (place: boolean) => {
    if (!checked?.reviewId || busy) return
    setBusy(true)
    setError(null)
    try {
      if (place) { await response(await port.approve(checked.reviewId)); done() }
      else if (port.save) setSaved((await response(await port.save(checked.reviewId)) as { readonly pins: SavedPins }).pins)
    }
    catch (failure) { setChecked(null); setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(false) }
  }
  const field = (name: string, label: string, props: { readonly type?: string; readonly defaultValue?: string; readonly accept?: string } = {}) => (
    <Field>
      <FieldLabel htmlFor={`pinned-${name.replace(/ /g, '-')}`}>{label}</FieldLabel>
      <Input id={`pinned-${name.replace(/ /g, '-')}`} name={name} required disabled={busy} {...props} />
    </Field>
  )
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => void review(e)} onChange={setDirty} data-testid="pinned-drawing-intake">
      <div className="grid grid-cols-2 gap-3">
        {field('dxf', 'Drawing DXF', { type: 'file', accept: '.dxf' })}
        {field('pdf', 'Matching PDF sheet', { type: 'file', accept: '.pdf' })}
        {field('document', 'Shared document ID')}
        {field('revision', 'Matching revision')}
        {field('discipline', 'Discipline')}
        {field('PDF page', 'PDF page', { defaultValue: '1' })}
        {field('PDF scale', 'Scale denominator (e.g. 100 for 1:100)')}
        {field('tolerance', 'Allowed control error (mm)', { defaultValue: '2' })}
      </div>
      {field('vertical datum', 'Vertical datum (used if the model has none)')}
      <Field>
        <FieldLabel htmlFor="pinned-xref">Referenced files (optional)</FieldLabel>
        <Input id="pinned-xref" name="xref" type="file" multiple disabled={busy} />
        <FieldLabel htmlFor="pinned-xref-paths">Declared DXF reference paths</FieldLabel>
        <Textarea id="pinned-xref-paths" name="xref paths" rows={2} disabled={busy} />
        <FieldDescription>One declared path per selected file, in file order. Leave blank to use their names. Only supplied bytes are pinned. Nested geometry is not included in the overlay.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="pinned-controls">Corresponding control points</FieldLabel>
        <Textarea id="pinned-controls" name="controls" required disabled={busy} rows={3} />
        <FieldDescription>One point per line, at least two. Enter eight comma-separated values: DXF x, y, z in drawing units, PDF x, y in page points from the lower left, then shared easting, northing, elevation in millimetres. Use the same physical point on both files.</FieldDescription>
      </Field>
      {error ? <Alert variant="destructive" data-testid="pinned-drawing-error">{error}</Alert> : null}
      {checked ? <div className="flex flex-col gap-2" data-testid="pinned-drawing-review" aria-live="polite">
        {checked.details.map((d) => <Alert key={d.receiptId} variant={d.alignment.ok ? 'default' : 'destructive'}>
          <div className="min-w-0 break-words">
            <p className="font-medium">{d.source.name} · {d.source.revision} · {d.source.byteLength} bytes</p>
            <p className="break-all font-mono text-xs">{d.source.digest}</p>
            <p>{d.alignment.message}</p>
            <ul className="list-inside list-disc text-xs">{d.alignment.controls.map((c) => <li key={c.id}>{c.id}: {c.horizontalMm.toFixed(2)} mm in plan, {c.verticalMm.toFixed(2)} mm vertically</li>)}</ul>
            {d.layers.length ? <p className="text-xs">Layers: {d.layers.join(', ')}</p> : null}
            {d.references?.length ? <ul className="list-inside list-disc text-xs">{d.references.map((reference) => <li key={`${reference.name}:${reference.path}`}>{reference.name}: {reference.state === 'pinned' ? 'original bytes pinned' : 'original bytes missing'}</li>)}</ul> : null}
            {d.warnings.map((w) => <p className="text-xs" key={w}>{w}</p>)}
          </div>
        </Alert>)}
        <p className="text-xs text-muted-foreground">Review does not edit the model. Confirm only if these are the two files and controls you meant to use.</p>
      </div> : null}
      {saved && <Alert data-testid="pinned-drawing-saved" role="status">
        <div className="min-w-0 break-all text-xs">
          <p>Saved accepted coordinates in the local drawing store. No model revision changed.</p>
          {saved.map((pin) => <p key={pin.receiptId}>{pin.format.toUpperCase()} · {pin.receiptId} · {pin.coordinateSetupId}</p>)}
        </div>
      </Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="submit" variant="outline" disabled={busy}>Review exact drawings</Button>
        {port.save && <Button type="button" variant="outline" disabled={!checked?.reviewId || busy || saved !== null} onClick={() => void approve(false)}>Save for revision review</Button>}
        <Button type="button" disabled={!checked?.reviewId || busy} onClick={() => void approve(true)}>Approve and place both</Button>
      </div>
    </form>
  )
}
