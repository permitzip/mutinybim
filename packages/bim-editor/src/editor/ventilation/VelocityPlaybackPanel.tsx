'use client'
// SPDX-License-Identifier: Apache-2.0
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSampleClock } from '../use-sample-clock'
import { elementsOfKind, fineLengthText, isLiveElement, unitSystemOf, type ModelState } from '@permitzip/bim-kernel'
import { airflowTemperatureSeries, readVelocityPlayback, velocityGlyphs, type VelocityPlayback } from '@permitzip/bim-pack-thermal'
import type { VectorSymbol } from '@permitzip/bim-viewer-3d'
import type { RailSectionProps } from '../contributions/types'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'

type PlaybackProps = Pick<RailSectionProps, 'vectorViewer' | 'onOpenModel3d'> & { model: ModelState }

/** Playback never dispatches model commands. Unmount on close, room change, revision or stale data. */
export function VelocityPlaybackPanel({ model, initialPlanId, ...viewer }: PlaybackProps & { initialPlanId?: string }) {
  const plans = useMemo(() => elementsOfKind(model.elements, 'view')
    .filter(v => isLiveElement(v) && v.props?.velocityPlayback), [model.elements])
  const [choice, setChoice] = useState(initialPlanId ?? '')
  const [open, setOpen] = useState(!!initialPlanId)
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const button = toggle.current
    if (!initialPlanId || !button) return
    button.focus()
    // A folded browser keeps children mounted while its rail expands.
    if (document.activeElement === button || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (!button.getClientRects().length) return
      observer.disconnect()
      button.focus()
    })
    observer.observe(button)
    return () => observer.disconnect()
  }, [initialPlanId])
  const view = choice ? plans.find(v => v.id === choice) : plans[0]
  const series = useMemo(() => view && open ? readVelocityPlayback(model, view) : null, [model, view, open])
  if (!plans.length) return choice ? <p role="status">This velocity plan is no longer available.</p> : null
  return (
    <section aria-label="Velocity playback" className="grid min-w-0 grid-cols-1 gap-2 text-xs [overflow-wrap:anywhere] [&>*]:min-w-0">
      <Button ref={toggle} type="button" variant="outline" size="sm" aria-expanded={open} onClick={() => {
        // Remember the default case too. A change to the plan list must never switch a running player.
        if (!open && view) setChoice(view.id)
        setOpen(!open)
      }}>
        {open ? 'Close airflow playback' : 'Airflow playback'}
      </Button>
      {open && <>
        {!view && <p role="status">This velocity plan is no longer available. Choose another plan.</p>}
        <Select value={view?.id ?? ''} onValueChange={setChoice}>
          <SelectTrigger size="sm" aria-label="Velocity plan" title={view?.name}
            className="h-auto min-h-7 whitespace-normal py-1 text-left [&>span]:line-clamp-3 [&>svg]:shrink-0">
            <SelectValue placeholder="Choose a velocity plan" />
          </SelectTrigger>
          <SelectContent>{plans.map(v => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent>
        </Select>
        {typeof series === 'string' ? <p role="status">{series}</p> : series && view &&
          <Player key={JSON.stringify([model.modelId, model.revision, view.id, series.runId, series.ranAt])} series={series} model={model} {...viewer} />}
      </>}
    </section>
  )
}

function Player({ series, model, vectorViewer, onOpenModel3d }: PlaybackProps & { series: VelocityPlayback }) {
  const { frames, grid, solver, runId, ranAt } = series
  const { index, frame, last, seconds, rate, setRate, playing, setPlaying, seek } = useSampleClock(frames, 1)
  const [layer, setLayer] = useState(series.printLayer)
  const stride = grid.nx * grid.ny
  const firstAvailable = () => Math.max(0, frames[index]?.vectors
    .slice(layer * stride, (layer + 1) * stride).findIndex(v => v !== null) ?? -1)
  // Pick a readable starting cell, then keep that location even as masks change.
  const [probe, setProbe] = useState(firstAvailable)
  const symbols = useMemo(() => velocityGlyphs(series, index, layer), [series, index, layer])
  const [show3d, setShow3d] = useState(false)
  const [sliceOnly, setSliceOnly] = useState(false)
  const visible = show3d && vectorViewer
  const volume = useMemo(() => airflowTemperatureSeries(series), [series])
  const [cloud, setCloud] = useState(true)
  const [opacity, setOpacity] = useState(1)
  const [unavailable, setUnavailable] = useState(false)
  const overlay = volume && visible && visible.setTemperatureCloud && cloud && !unavailable ? volume : undefined
  useLayoutEffect(() => {
    if (!visible || !overlay) return
    return () => { visible.setTemperatureCloud?.(null) }
  }, [visible, overlay])
  useLayoutEffect(() => {
    return visible ? () => visible.setVectorField(null) : undefined
  }, [visible])
  useLayoutEffect(() => {
    if (!visible || !frame) return
    const lengthMm = 0.74 * Math.min(grid.dxMm, grid.dyMm)
    const field: VectorSymbol[] = []
    const cells: number[] = []
    grid.zMm.forEach((z, i) => {
      if (sliceOnly && layer !== i) return
      // Same sample centres, masks, signs and colour semantics as the printed plan.
      for (const g of i === layer ? symbols : velocityGlyphs(series, index, i)) {
        cells.push(g.cell)
        field.push({ centerMm: [g.x, g.y, z], direction: g.v,
          lengthMm: overlay ? lengthMm * 0.58 : lengthMm, color: overlay ? '#542181' : g.color })
      }
    })
    if (!overlay) {
      visible.setVectorField(field)
      return
    }
    const next = series.frames[index + 1]
    let ticket = 0
    const draw = () => {
      const time = seconds()
      if (!visible.setTemperatureCloud?.(overlay, time, opacity)) {
        setUnavailable(true)
        return
      }
      const weight = next ? (time - frame.seconds) / (next.seconds - frame.seconds) : 0
      visible.setVectorField(field.map<VectorSymbol>((symbol, i) => {
        const to = next?.vectors[cells[i] ?? -1]
        if (!to || weight <= 0) return symbol
        const [x,y,z] = symbol.direction
        return { ...symbol, direction: [x+(to[0]-x)*weight, y+(to[1]-y)*weight, z+(to[2]-z)*weight] }
      }))
      if (playing) ticket = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(ticket)
  }, [visible, grid, index, layer, sliceOnly, series, symbols, overlay, opacity, frame, playing, seconds])
  if (!frame) return null
  const units = unitSystemOf(model)
  const z = (i: number) => fineLengthText(grid.zMm[i] ?? 0, units)
  const { x0Mm, y0Mm, dxMm, dyMm, nx, ny } = grid
  const width = dxMm * nx, height = dyMm * ny
  const x = x0Mm + (probe % nx) * dxMm, y = y0Mm + Math.floor(probe / nx) * dyMm
  const cell = layer * stride + probe
  const temperatureK = volume?.probeK(index, x, y, grid.zMm[layer] ?? NaN)
  const v = frame.vectors[cell]
  const previous = frames[index - 1]
  const before = previous?.vectors[cell]
  const speed = v ? Math.hypot(...v) : null
  const change = speed !== null && before ? speed - Math.hypot(...before) : null
  const next = frames[index + 1]
  const step = next ? next.seconds - frame.seconds : null
  const room = model.elements[series.spaceId]
  return <>
    <p className="break-words">{room?.kind === 'space' ? room.name : series.spaceId} · {solver} · {runId} · {ranAt.slice(0, 10)}</p>
    {(vectorViewer || onOpenModel3d) && <div className="flex flex-wrap gap-1">
      <Button type="button" size="sm" variant="outline" aria-pressed={!!visible} onClick={() => {
        if (!vectorViewer) onOpenModel3d?.()
        setShow3d(!visible)
      }}>{visible ? 'Hide in 3D' : 'Show in 3D'}</Button>
      {visible && <>
        <Button type="button" size="sm" variant="outline" disabled={sliceOnly && !symbols.length}
          onClick={() => { void visible.frameVectorField() }}>Frame arrows</Button>
        {grid.zMm.length > 1 && <Button type="button" size="sm" variant="outline"
          onClick={() => setSliceOnly(!sliceOnly)}>{sliceOnly ? 'All heights' : 'Selected height only'}</Button>}
      </>}
    </div>}
    {visible && volume && <>
      {visible.setTemperatureCloud && !unavailable
        ? <Button type="button" size="sm" variant="outline" aria-pressed={cloud}
            onClick={() => setCloud(!cloud)}>Temperature cloud</Button>
        : <p role="status">3D temperature display unavailable. Use the probe for recorded temperatures.</p>}
      {overlay && <>
        <p>Purple arrows show airflow. The cloud shows air temperature at all heights.</p>
        <div className="h-1.5 rounded bg-[linear-gradient(to_right,#1f4ff7,#05c2ff,#1ae8b8,#ffc42b,#fa291a)]" />
        <div className="flex justify-between tabular-nums">
          <span>{(overlay.lowK - 273.15).toFixed(1)} °C</span>
          <span>{(overlay.highK - 273.15).toFixed(1)} °C</span>
        </div>
        <label>Cloud opacity
          <Input type="range" min={0.1} max={4} step={0.1} value={opacity}
            onChange={event => setOpacity(Number(event.target.value))} />
        </label>
        <p>3D blends between recorded samples. Probes show the selected frame.</p>
      </>}
    </>}
    {visible && <p>Orbit in 3D. Arrows show direction through walls at {sliceOnly ? 'the selected height' : 'all sampled heights'}. Dots mean zero speed. Probe for speed.</p>}
    <Select value={String(layer)} onValueChange={value => setLayer(Number(value))}>
      <SelectTrigger size="sm" aria-label="Absolute elevation"><SelectValue /></SelectTrigger>
      <SelectContent>{grid.zMm.map((level, i) => <SelectItem key={level} value={String(i)}>Z = {z(i)} absolute</SelectItem>)}</SelectContent>
    </Select>
    <svg role="img" aria-label="Sampled horizontal airflow, positive Y up" className="h-48 w-full rounded border bg-background"
      viewBox={`${x0Mm - dxMm / 2} ${-y0Mm - height + dyMm / 2} ${width} ${height}`}>
      {symbols.map(s => <polygon key={`${s.x},${s.y}`} fill={s.color} points={s.points.map(p => `${p.x},${-p.y}`).join(' ')}>
        <title>XYZ {s.v.join(', ')} m/s</title>
      </polygon>)}
      <rect x={x - dxMm / 2} y={-y - dyMm / 2} width={dxMm} height={dyMm} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" />
    </svg>
    {!symbols.length && <p role="status">All cells masked at this elevation and time.</p>}
    <p>Slice · +Y up. Arrows show horizontal direction only. Blue rises, orange falls, grey stays level. A diamond has no horizontal flow. Blank cells are masked.</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" onClick={() => { if (index === last) seek(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => { setPlaying(false); seek(0) }}>Stop</Button>
      <Select value={String(rate)} onValueChange={value => setRate(Number(value))}>
        <SelectTrigger size="sm" aria-label="Playback speed" className="min-w-16 flex-1"><SelectValue /></SelectTrigger>
        <SelectContent>{[1, 5, 30, 60].map(n => <SelectItem key={n} value={String(n)}>{n}×</SelectItem>)}</SelectContent>
      </Select>
    </div>
    <div className="tabular-nums">
      Time {frame.seconds} s · Frame {index + 1} / {frames.length}
      <p>{step === null ? 'Final sample' :
        `Next step · ${Number(step.toPrecision(6))} s simulated · ${Number((step / rate).toPrecision(3))} s at ${rate}×`}</p>
    </div>
    <Input type="range" min={0} max={last} step={1} value={index} aria-label="Velocity frame" aria-valuetext={`${frame.seconds} seconds`}
      onChange={event => { setPlaying(false); seek(Number(event.target.value)) }} />
    <p>Arrows stay at fixed points. Read speed at the probe.</p>
    <label>Probe · X {fineLengthText(x, units)}, Y {fineLengthText(y, units)}
      <Input type="range" min={0} max={nx * ny - 1} step={1} value={probe} aria-label="Probe cell"
        onChange={event => setProbe(Number(event.target.value))} />
    </label>
    {volume && <p className="tabular-nums">{temperatureK == null ? 'No air temperature here'
      : 'Air temperature ' + (temperatureK - 273.15).toFixed(2) + ' °C'}</p>}
    {v && speed !== null ? <div className="tabular-nums">
      <p>Speed {speed.toPrecision(3)} m/s</p>
      {previous && <p>{change === null ? 'Previous sample masked' :
        `Speed change ${change > 0 ? '+' : ''}${change === 0 ? '0' : change.toPrecision(3)} m/s since ${previous.seconds} s`}</p>}
      <p className="text-muted-foreground">XYZ ({v.map(c => c.toPrecision(3)).join(', ')}) m/s</p>
    </div> : <>
      <p>Masked cell</p>
      {symbols.length > 0 && <Button type="button" size="sm" variant="outline" className="h-auto whitespace-normal"
        onClick={() => setProbe(firstAvailable())}>Select available probe</Button>}
    </>}
    <p className="text-muted-foreground">Printed at {frames[series.printFrame]?.seconds} s, Z = {z(series.printLayer)}. Playback leaves the sheet unchanged.</p>
  </>
}
