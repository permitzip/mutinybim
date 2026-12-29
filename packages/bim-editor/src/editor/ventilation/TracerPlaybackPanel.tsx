'use client'
// SPDX-License-Identifier: Apache-2.0
import { useEffect, useMemo, useRef, useState } from 'react'
import { elementsOfKind, fineLengthText, isLiveElement, unitSystemOf, type ModelState } from '@permitzip/bim-kernel'
import { readTracerPlayback, TRACER_BANDS } from '@permitzip/bim-pack-thermal'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../../ui/dialog'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'

/** The printed grid stays on the plan. Playback is local to this viewer. */
export function TracerPlaybackPanel({ model }: { model: ModelState }) {
  const plans = useMemo(() => elementsOfKind(model.elements, 'view').filter(v => {
    const s = v.props?.velocitySlice
    return isLiveElement(v) && s?.unit === 'C/Cref' && s.playback
  }), [model.elements])
  const [choice, setChoice] = useState('')
  const [open, setOpen] = useState(false)
  const view = plans.find(v => v.id === choice) ?? plans[0]
  const series = useMemo(() => open && view ? readTracerPlayback(model, view) : null, [open, view, model])
  if (!view) return null
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline">Tracer playback</Button></DialogTrigger>
    <DialogContent className="max-h-[92dvh] max-w-3xl gap-3 overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Tracer playback</DialogTitle>
        <DialogDescription>Local concentration relative to a fixed reference. These samples cannot establish safe exposure.</DialogDescription>
      </DialogHeader>
      <Select value={view.id} onValueChange={setChoice}>
        <SelectTrigger aria-label="Tracer plan" className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{plans.map(v => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent>
      </Select>
      {typeof series === 'string' ? <p role="status">{series}</p> : series &&
        <Player key={JSON.stringify([model.modelId, model.revision, view.id, series.runId, series.ranAt])} model={model} series={series} />}
    </DialogContent>
  </Dialog>
}

type Series = Exclude<ReturnType<typeof readTracerPlayback>, string>

function Player({ model, series }: { model: ModelState; series: Series }) {
  const { frames, stopSeconds } = series.playback
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(120)
  const last = frames.length - 1
  const frame = frames[index]
  // Retain progress within an interval on pause or rate change. Seeking starts a new clock.
  const clock = useRef({ elapsed: 0 })
  const seek = (i: number) => {
    clock.current = { elapsed: 0 }
    setIndex(i)
  }
  useEffect(() => {
    const next = frames[index + 1]
    if (!playing || !frame || !next) return
    const interval = clock.current
    const start = performance.now()
    const remaining = 1000 * (next.seconds - frame.seconds) - interval.elapsed
    const timer = window.setTimeout(() => {
      if (clock.current !== interval) return
      seek(index + 1)
      if (index + 1 === last) setPlaying(false)
    }, Math.max(0, Math.ceil(remaining / rate)))
    return () => {
      window.clearTimeout(timer)
      interval.elapsed += (performance.now() - start) * rate
    }
  }, [playing, index, frame, frames, last, rate])
  if (!frame) return null
  const { dxMm: dx, dyMm: dy, sourceColumn, sourceRow } = series
  const width = dx * (frame.rows[0]?.length ?? 0), height = dy * frame.rows.length
  const elapsed = frame.seconds - stopSeconds
  const room = model.elements[series.spaceId]
  const length = (n: number) => fineLengthText(n, unitSystemOf(model))
  return <>
    <div className="flex flex-wrap justify-between gap-2 text-sm tabular-nums">
      <strong>{frame.seconds} s elapsed</strong>
      <span>{elapsed < 0 ? 'Release active' : elapsed === 0 ? 'Release stopped' : `${elapsed} s since shutoff`}</span>
      {frame.remainingFraction !== undefined &&
        <span><strong>{(frame.remainingFraction * 100).toFixed(2)}%</strong> of full release in room · all heights</span>}
    </div>
    {series.playback.outlets && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
      <span>Out through each outlet · cumulative % of full release</span>
      {series.playback.outlets.map(o => <span key={o.label}>
        {o.label} <strong>{(Number(o.removedFractions[index]) * 100).toFixed(2)}%</strong>
      </span>)}
    </div>}
    <svg role="img" aria-label="Local tracer concentration, positive Y up" className="h-[38dvh] min-h-44 w-full rounded border bg-muted"
      viewBox={`0 0 ${width} ${height}`} shapeRendering="crispEdges">
      {frame.rows.map((row, j) => row.map((v, i) => v === null ? null :
        <rect key={`${i},${j}`} x={i * dx} y={height - (j + 1) * dy} width={dx} height={dy}
          fill={TRACER_BANDS.findLast(([lower]) => v >= lower)?.[1]}>
          <title>X {length(series.x0Mm + i * dx)} · Y {length(series.y0Mm + j * dy)} · {v} C/Cref</title>
        </rect>))}
      <text x={(sourceColumn + 0.5) * dx} y={height - (sourceRow + 0.5) * dy} textAnchor="middle" dominantBaseline="central"
        fontSize={0.85 * Math.min(dx, dy)} fontWeight="bold" stroke="white" strokeWidth={0.08 * Math.min(dx, dy)}
        paintOrder="stroke" fill="black" pointerEvents="none">S</text>
    </svg>
    <div className="grid grid-cols-4 gap-1 text-center text-xs sm:grid-cols-7">
      {TRACER_BANDS.map(([level, color, , label]) =>
        <span key={level}><span className="mb-1 block h-2 rounded" style={{ backgroundColor: color }} />{label}</span>)}
    </div>
    <div className="text-xs">
      <p>Reference · {series.reference} · S = {series.source} · Blank = masked · +Y up</p>
      <p>{room?.kind === 'space' ? room.name : series.spaceId} · Z = {length(series.zMm)} absolute · {series.solver} · {series.runId} · {series.ranAt.slice(0, 10)}</p>
    </div>
    <Input type="range" min={0} max={last} step={1} value={index} aria-label="Tracer frame" aria-valuetext={`${frame.seconds} seconds`}
      onChange={e => { setPlaying(false); seek(Number(e.target.value)) }} />
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" onClick={() => { if (index === last) seek(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => { setPlaying(false); seek(0) }}>Stop</Button>
      <Select value={String(rate)} onValueChange={v => setRate(Number(v))}>
        <SelectTrigger size="sm" aria-label="Tracer speed"><SelectValue /></SelectTrigger>
        <SelectContent>{[1, 30, 60, 120, 300, 600].map(n => <SelectItem key={n} value={String(n)}>{n}×</SelectItem>)}</SelectContent>
      </Select>
      <span className="text-xs tabular-nums">Frame {index + 1} / {frames.length} · Printed at {stopSeconds + 60 * series.minutesAfterStop} s</span>
    </div>
  </>
}
