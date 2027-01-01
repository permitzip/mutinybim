'use client'

import { useEffect, useRef, useState } from 'react'
import { readScanCloud, SCAN_UNITS, type ScanCloud, type ScanUnit } from '@permitzip/bim-kernel'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Checkbox } from '../ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { LayoutSection } from './layout/LayoutSection'

// The viewer decodes on the browser thread. Bound the input before allocating the file or hashing it.
const MAX_LOCAL_BYTES = 8 * 1024 * 1024
const unitsLabel: Record<ScanUnit, string> = { mm: 'Millimeters', m: 'Meters', ft: 'Feet', us_ft: 'US survey feet' }
const coordinates = ['X (mm)', 'Y (mm)', 'Z (mm)', 'Turn (°)']
const origin = ['0', '0', '0', '0']
type ScanViewer = Pick<ModelViewer3D, 'setScanOverlay'>

function isPlacement(values: number[]): values is [number, number, number, number] {
  return values.length === 4 && values.every(Number.isFinite)
}

export async function readLocalScan(file: File, units: ScanUnit, placement: readonly string[]): Promise<ScanCloud> {
  if (file.size > MAX_LOCAL_BYTES) throw new Error('Choose a smaller LAS file. The local viewer accepts up to 8 MiB.')
  if (!SCAN_UNITS.includes(units)) throw new Error('Choose the coordinate unit in the file.')
  const values = placement.map(value => value.trim() ? Number(value) : NaN)
  if (!isPlacement(values)) throw new Error('Enter three offsets and a rotation.')
  const [x, y, z, rotationDeg] = values
  const bytes = await file.arrayBuffer()
  const hash = await crypto.subtle.digest('SHA-384', bytes)
  const digest = 'sha384:' + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
  return readScanCloud(new Uint8Array(bytes), {
    id: 'local', label: file.name, digest, format: 'las', units,
    basis: { kind: 'stated', translationMm: { x, y, z }, rotationDeg },
  })
}

/** Mounted across tab changes. The parent keys this by account, model and branch. */
export function ScanReference({ viewer, surface }: { viewer: ScanViewer | null; surface: string }) {
  const [file, setFile] = useState<File | null>(null)
  const [units, setUnits] = useState<ScanUnit | ''>('')
  const [placement, setPlacement] = useState(origin)
  const [cloud, setCloud] = useState<ScanCloud | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [shown, setShown] = useState(true)
  const [xray, setXray] = useState(false)
  const [sizePx, setSize] = useState(4)
  const [opacity, setOpacity] = useState(85)
  const seq = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => () => { seq.current++ }, [])
  useEffect(() => {
    if (!viewer || !cloud || !shown) return
    viewer.setScanOverlay({ pointsMm: cloud.points, sizePx, opacity: opacity / 100, xray })
  }, [viewer, cloud, shown, sizePx, opacity, xray])
  const visible = !!cloud && shown
  useEffect(() => {
    if (!viewer || !visible) return
    return () => viewer.setScanOverlay(null)
  }, [viewer, visible])

  function reset(next: File | null) {
    seq.current++
    setPending(false)
    setFile(next)
    setCloud(null)
    setError('')
    setShown(true)
    setUnits('')
    setPlacement(origin)
    if (!next && input.current) input.current.value = ''
  }

  async function load() {
    if (!file || !units) return
    const request = ++seq.current
    setPending(true)
    setError('')
    try {
      const scan = await readLocalScan(file, units, placement)
      if (request === seq.current) {
        setCloud(scan)
        setShown(true)
      }
    } catch (err) {
      if (request === seq.current) setError(err instanceof Error ? err.message : 'Cannot read this scan.')
    } finally {
      if (request === seq.current) setPending(false)
    }
  }
  return <LayoutSection surface={surface} id="scan-reference" title="Point cloud" defaultCollapsed meta={cloud ? visible && viewer ? 'Visible' : 'Hidden' : undefined}>
    <div className="flex min-w-0 flex-col gap-2 text-xs">
      <p className="text-muted-foreground">Local to this tab. Choose an uncompressed LAS file up to 8 MiB. Nothing is uploaded or saved.</p>
      <Input ref={input} aria-label="Local LAS file" type="file" accept=".las" className="w-full min-w-0 text-xs" onChange={e => reset(e.target.files?.[0] ?? null)} />
      {!viewer && <p>Open a live 3D view outside Walk to see the points.</p>}
      {file && <>
        <Select disabled={pending} value={units} onValueChange={value => {
          setUnits(SCAN_UNITS.find(u => u === value) ?? '')
          setCloud(null)
        }}>
          <SelectTrigger aria-label="LAS units" size="sm" className="w-full"><SelectValue placeholder="Choose file units" /></SelectTrigger>
          <SelectContent>{SCAN_UNITS.map(u => <SelectItem key={u} value={u}>{unitsLabel[u]}</SelectItem>)}</SelectContent>
        </Select>
        <p className="text-muted-foreground">Turn about Z, then offset from the model origin. Use zeros for aligned points.</p>
        <div className="grid grid-cols-2 gap-2">
          {coordinates.map((key, i) => <label key={key}>{key}
            <Input disabled={pending} type="number" step="any" value={placement[i]} onChange={e => {
              const value = e.target.value
              setPlacement(p => p.map((v, j) => i === j ? value : v))
              setCloud(null)
            }} />
          </label>)}
        </div>
        <div className="flex flex-wrap gap-1">
          {!cloud && <Button type="button" size="sm" disabled={!units || pending} onClick={() => void load()}>{pending ? 'Reading…' : 'Load points'}</Button>}
          {cloud && <Button type="button" size="sm" onClick={() => setShown(!shown)}>{shown ? 'Hide points' : 'Show points'}</Button>}
          <Button type="button" size="sm" variant="outline" onClick={() => reset(null)}>Remove scan</Button>
        </div>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {cloud && <>
          <p role="status">{cloud.points.length / 3} of {cloud.pointCount} points · {cloud.voxelMm} mm sample grid</p>
          <label>Point size · {sizePx} px
            <Input type="range" min={1} max={12} value={sizePx} onChange={e => setSize(Number(e.target.value))} />
          </label>
          <label>Opacity · {opacity}%
            <Input type="range" min={5} max={100} step={5} value={opacity} onChange={e => setOpacity(Number(e.target.value))} />
          </label>
          <label className="flex items-center gap-2"><Checkbox checked={xray} onCheckedChange={v => setXray(v === true)} />See through surfaces</label>
        </>}
      </>}
    </div>
  </LayoutSection>
}
