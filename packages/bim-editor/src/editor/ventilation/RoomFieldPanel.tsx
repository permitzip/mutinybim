'use client'
// SPDX-License-Identifier: Apache-2.0
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import { roomFieldBinding } from '@permitzip/bim-pack-mechanical'
import { ROOM_FIELD_FILE_LIMIT, readRoomField, roomFieldGrid, type RoomField } from '@permitzip/bim-pack-thermal'
import { useSampleClock } from '../use-sample-clock'
import type { RailSectionProps } from '../contributions/types'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'

type Props = Pick<RailSectionProps, 'vectorViewer' | 'onOpenModel3d'> & { model: ModelState }

// Only one owner of the viewer's temporary vector field. A different model or
// revision unmounts both the player and any pending local file read.
export function RoomFieldPanel(props: Props & { children: ReactNode }) {
  return <LocalFile key={JSON.stringify([props.model.modelId, props.model.revision])} {...props} />
}

function LocalFile({ children, ...props }: Props & { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [field, setField] = useState<RoomField>()
  const request = useRef(0)
  async function load(file: File) {
    const id = ++request.current
    setField(undefined)
    setMessage('Checking the run against this room…')
    try {
      if (file.size > ROOM_FIELD_FILE_LIMIT) throw Error('File too large')
      const text = await file.text()
      if (request.current !== id) return
      const data = readRoomField(JSON.parse(text), f => roomFieldBinding(props.model, f))
      setField(data)
      setMessage('')
    } catch {
      if (request.current === id) setMessage('Choose a valid 3D field file for this model, room and revision, up to 64 MB.')
    }
  }
  return <>
    <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => {
      request.current++
      setField(undefined)
      setMessage('')
      setOpen(!open)
    }}>{open ? 'Close room CFD' : 'Room CFD in 3D'}</Button>
    {open ? <section aria-label="Room CFD" className="grid min-w-0 grid-cols-1 gap-2 text-xs [overflow-wrap:anywhere] [&>*]:min-w-0">
      <p>Use a trusted operator’s JSON export from room-review --viewer. This local copy cannot verify its source or later revocation.</p>
      <Input type="file" accept=".json,application/json" aria-label="Room CFD file" onChange={e => {
        const file = e.currentTarget.files?.[0]
        e.currentTarget.value = ''
        if (file) void load(file)
      }} />
      {message && <p role="status">{message}</p>}
      {field && <Review key={request.current} {...props} field={field} />}
    </section> : children}
  </>
}

function Review({ model, field, vectorViewer, onOpenModel3d }: Props & { field: RoomField }) {
  const room = model.elements[field.spaceId]
  const [show, setShow] = useState(false)
  const [particles, setParticles] = useState(false)
  const [unsupported, setUnsupported] = useState(false)
  const [temperature, setTemperature] = useState(false)
  const [point, setPoint] = useState(0)
  const grid = useMemo(() => roomFieldGrid(field), [field])
  const times = useMemo(() => field.frames.map(f => ({ seconds: f.endS })), [field])
  const { index, seconds, seek, playing, setPlaying, rate, setRate, last } = useSampleClock(times, 1)
  const frame = field.frames[index]
  const viewer = show ? vectorViewer : undefined
  const animated = particles && viewer?.setFlowParticles ? viewer : undefined
  const glyphs = animated ? undefined : viewer
  useLayoutEffect(() => {
    return glyphs ? () => glyphs.setVectorField(null) : undefined
  }, [glyphs])
  useLayoutEffect(() => {
    if (glyphs && frame) glyphs.setVectorField(grid.arrows(frame, temperature))
  }, [glyphs, frame, grid, temperature])
  useLayoutEffect(() => {
    return animated ? () => { animated.setFlowParticles?.(null) } : undefined
  }, [animated])
  useEffect(() => {
    if (!animated) return undefined
    let request = 0
    const draw = () => {
      if (!animated.setFlowParticles?.(field, seconds())) {
        setParticles(false)
        setUnsupported(true)
        return
      }
      if (playing) request = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(request)
  }, [animated, field, seconds, playing])
  if (!frame) return null
  const probe = grid.probes[point]
  const velocity = probe && frame.velocitiesMps[probe.cell]
  const t = probe && frame.temperaturesK[probe.cell]
  return <>
    <p className="font-medium">{room?.kind === 'space' ? room.name : field.spaceId} · {field.caseId} · Revision {field.revision}</p>
    <p>Check this case and branch with the operator before displaying the results.</p>
    <div className="flex flex-wrap gap-1">
      <Button type="button" size="sm" aria-pressed={!!viewer} onClick={() => {
        if (!vectorViewer) onOpenModel3d?.()
        setShow(!viewer)
      }}>{viewer ? 'Hide in 3D' : 'Show in 3D'}</Button>
      {viewer && <Button type="button" variant="outline" size="sm" onClick={() => { void (animated ? animated.frameFlowParticles?.() : viewer.frameVectorField()) }}>Frame room</Button>}
      {viewer?.setFlowParticles && <Button type="button" variant="outline" size="sm" aria-pressed={particles}
        onClick={() => { setParticles(!particles); setUnsupported(false) }}>
        {particles ? 'Show arrows' : 'Show particles'}
      </Button>}
    </div>
    {unsupported && <p role="status">Particle rendering is unavailable. Use the direction arrows on this device.</p>}
    <p className="tabular-nums">Solved · {frame.endS} s · {index+1} of {last+1}</p>
    <input type="range" min={0} max={last} value={index} aria-label="Solved frame" onChange={e => {
      setPlaying(false)
      seek(Number(e.target.value))
    }} />
    <div className="flex flex-wrap gap-1">
      <Button type="button" size="sm" variant="outline" onClick={() => {
        if (index === last) seek(0)
        setPlaying(!playing)
      }}>{playing ? 'Pause' : index === last ? 'Replay' : 'Play'}</Button>
      <Select value={String(rate)} onValueChange={v => setRate(Number(v))}>
        <SelectTrigger aria-label="Playback speed" size="sm"><SelectValue /></SelectTrigger>
        <SelectContent>{[1,4,10,30].map(r => <SelectItem value={String(r)} key={r}>{r}×</SelectItem>)}</SelectContent>
      </Select>
      {!animated && <Button type="button" variant="outline" size="sm" aria-pressed={temperature}
        onClick={() => setTemperature(!temperature)}>{temperature ? 'Color by speed' : 'Color by temperature'}</Button>}
    </div>
    {animated ? <p className="text-muted-foreground">Markers interpolate between solved frames and restart. Blue is slower and red is faster within this run. Probes show the selected solved frame. Marker paths cannot identify outdoor air.</p> : <>
    <p>{temperature ? 'Air temperature' : 'Air speed'} · blue to red</p>
    <div className="h-1.5 rounded bg-[linear-gradient(to_right,#1260df,#12dacf,#2bd91b,#dfdd12,#df2112)]" />
    <div className="flex justify-between tabular-nums"><span>{temperature ? (grid.low-273.15).toFixed(2)+' °C' : '0 m/s'}</span>
      <span>{temperature ? (grid.high-273.15).toFixed(2)+' °C' : grid.peak.toFixed(3)+' m/s'}</span></div>
    <p className="text-muted-foreground">Sampled arrows show direction through walls. Dots show still air. Probes use the full grid.</p>
    </>}
    {probe && velocity && t !== undefined && <>
      <Select value={String(point)} onValueChange={v => setPoint(Number(v))}>
        <SelectTrigger aria-label="Occupied probe" size="sm"><SelectValue /></SelectTrigger>
        <SelectContent>{grid.probes.map((p,i) => <SelectItem key={i} value={String(i)}>{p.id}</SelectItem>)}</SelectContent>
      </Select>
      <p className="tabular-nums">{(t-273.15).toFixed(2)} °C · {Math.hypot(...velocity).toFixed(3)} m/s</p>
      <p>XYZ · {probe.positionM.map(n => n.toFixed(3)).join(', ')} m</p>
    </>}
    {frame.outdoorFlowKgS !== undefined && <p>Outdoor air · {frame.outdoorFlowKgS.toPrecision(3)} kg/s in supply</p>}
    {!!frame.terminals?.length && <details>
      <summary>Boundary flows ({frame.terminals.length})</summary>
      {frame.terminals.map(p => <p key={p.id}>{p.openingId ? [p.openingId, p.band].join(' ') : p.id} · {p.flowM3s ? p.kind : 'idle'} · {(p.flowM3s*1000).toFixed(2)} L/s
        {p.fraction !== undefined && ' · '+(p.fraction*100).toFixed(1)+'% open'}</p>)}
    </details>}
  </>
}
