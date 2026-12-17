'use client'

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  localBounds, materialOf, resolveConnectors, resolveGeometry,
  type Dim, type PartTypeDefinition as Definition,
} from '@permitzip/bim-kernel'

type Selection = { kind: 'port' | 'solid'; index: number }
type Position = [number, number, number]
type Patch = Partial<Definition>
type Axis = 0 | 1 | 2
// Same bases as partViewProjector. The right elevation looks from negative Y.
const axes = { plan: [0, 1, 2], front: [1, 2, 0], side: [0, 2, 1] } as const
interface Props {
  def: Definition
  view: keyof typeof axes
  selection: Selection | null
  onSelect: (kind: Selection['kind'], index: number) => void
  update: (patch: Patch) => void
  onAdd: (item: string, position: Position) => void
}

const round = (v: number) => +v.toFixed(3)
const axisName = ['x', 'y', 'z'] as const

// Moving a linked face adds an offset. Future changes to the driver still propagate.
function shifted(d: Dim, by: number): Dim {
  if (!by) return d
  if (typeof d === 'number') return round(d + by)
  if ('param' in d) return { ...d, add: round((d.add ?? 0) + by) }
  return { formula: '(' + d.formula + ')' + (by > 0 ? ' + ' : ' - ') + round(Math.abs(by)) }
}

function translate(point: [Dim, Dim, Dim], delta: Position): [Dim, Dim, Dim] {
  return [shifted(point[0], delta[0]), shifted(point[1], delta[1]), shifted(point[2], delta[2])]
}

function change(def: Definition, target: Selection, delta: Position, resize: boolean, depth: Axis): Patch {
  const { index } = target
  if (target.kind === 'port') {
    const connectors = def.connectors.slice()
    const c = connectors[index]!
    connectors[index] = { ...c, position: translate(c.position, delta) }
    return { connectors }
  }
  const geometry = def.geometry.slice()
  const g = geometry[index]!
  if (g.kind === 'extrusion') {
    geometry[index] = {
      ...g, z: shifted(g.z, delta[2]),
      profile: g.profile.map(([x, y]) => [shifted(x, delta[0]), shifted(y, delta[1])]),
    }
  } else if (!resize) {
    geometry[index] = { ...g, center: translate(g.center, delta) }
  } else {
    // Keep the opposite corner fixed and prevent a drag through zero.
    const bounds = localBounds([resolveGeometry(def)[index]!])
    const growth: Position = [0, 0, 0]
    for (const i of [0, 1, 2] as const) {
      if (i !== depth && delta[i]) growth[i] = Math.max(delta[i], 0.1 - (bounds.max[i] - bounds.min[i]))
    }
    const center = () => translate(g.center, [growth[0] / 2, growth[1] / 2, growth[2] / 2])
    if (g.kind === 'box') {
      geometry[index] = { ...g, size: translate(g.size, growth), center: center() }
    } else {
      const along = axisName.indexOf(g.axis) as Axis
      const radial = ([0, 1, 2] as const).filter(i => i !== along && i !== depth)
      const diameterChange = radial.map(i => growth[i]).sort((a, b) => Math.abs(b) - Math.abs(a))[0]!
      for (const i of radial) growth[i] = diameterChange
      geometry[index] = { ...g, center: center(), radius: shifted(g.radius, diameterChange / 2), height: shifted(g.height, growth[along]) }
    }
  }
  return { geometry }
}

function resolve(def: Definition) {
  try {
    const body = resolveGeometry(def)
    const ports = resolveConnectors(def)
    const { min, max } = localBounds(body)
    if (![...min, ...max, ...ports.flatMap(c => c.position)].every(Number.isFinite)) return null
    return { min, max, ports, solids: body.map((g, index) => ({ ...localBounds([g]), index, g })) }
  } catch {
    // The inspector may temporarily hold an incomplete expression.
    return null
  }
}

interface Gesture {
  target: Selection
  resize: boolean
  x: number
  y: number
  id: number
  start: Definition
  view: Props['view']
}

export function PartElevation({ def, view, selection, onSelect, update, onAdd }: Props) {
  const grid = useId()
  const svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ width: 640, height: 440 })
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const [delta, setDelta] = useState<Position>([0, 0, 0])
  const [hover, setHover] = useState<Position | null>(null)
  const [camera, setCamera] = useState<{ view: Props['view']; u: number; v: number; w: number; h: number } | null>(null)
  useEffect(() => {
    if (!svg.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width && entry.contentRect.height) setSize(entry.contentRect)
    })
    observer.observe(svg.current)
    return () => observer.disconnect()
  }, [])
  const [u, v, depth] = axes[view]
  const active = gesture?.start === def && gesture.view === view ? gesture : null
  const scene = useMemo(() => resolve(def), [def])
  if (!scene) return <p className="m-auto text-sm text-muted-foreground">Check the dimensions to restore this view.</p>
  // Fit the original part until release, so the moving target cannot change the drag scale.
  const lo = (i: Axis) => Math.min(scene.min[i], ...scene.ports.map(c => c.position[i]))
  const hi = (i: Axis) => Math.max(scene.max[i], ...scene.ports.map(c => c.position[i]))
  const { width, height } = size
  // Keep small moves visible even on single-body parts. Refit if a new size leaves the frame.
  const fit = { view, u: (hi(u) + lo(u)) / 2, v: (hi(v) + lo(v)) / 2, w: Math.max(1, hi(u) - lo(u)), h: Math.max(1, hi(v) - lo(v)) }
  const frame = camera?.view === view && Math.abs(camera.u - fit.u) + fit.w / 2 <= camera.w * 0.61
    && Math.abs(camera.v - fit.v) + fit.h / 2 <= camera.h * 0.61 ? camera : fit
  const scale = Math.min(width * 0.73 / frame.w, height * 0.70 / frame.h)
  const ox = width / 2 - scale * frame.u
  const oy = height / 2 + scale * frame.v
  const x = (mm: number) => ox + mm * scale
  const y = (mm: number) => oy - mm * scale
  const picture = active && delta.some(Boolean)
    ? resolve({ ...def, ...change(def, active.target, delta, active.resize, depth) }) ?? scene : scene
  const near = view === 'side' ? 'min' : 'max'
  const sign = view === 'side' ? -1 : 1
  const solids = [...picture.solids].sort((a, b) => sign * (a[near][depth] - b[near][depth]))
  const selected = selection?.kind === 'solid' ? picture.solids[selection.index] : null
  const selectedPort = selection?.kind === 'port' ? picture.ports[selection.index] : null
  const dim = selected ?? picture
  const left = x(dim.min[u]), right = x(dim.max[u]), top = y(dim.max[v]), bottom = y(dim.min[v])
  const step = 10 ** Math.floor(Math.log10(44 / scale))
  const pitch = step * scale < 12 ? step * 5 : step
  const snap = (value: number, fine: boolean) => {
    const spacing = fine ? 0.1 : Math.max(0.1, pitch / 10)
    return round(Math.round(value / spacing) * spacing)
  }
  function start(e: PointerEvent, target: Selection, resize = false) {
    if (e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    e.stopPropagation()
    svg.current?.setPointerCapture(e.pointerId)
    setGesture({ target, x: e.clientX, y: e.clientY, id: e.pointerId, start: def, resize, view })
    setDelta([0, 0, 0])
    onSelect(target.kind, target.index)
  }
  function motion(e: PointerEvent, g: Gesture) {
    const move: Position = [0, 0, 0]
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 3) return move
    move[u] = snap((e.clientX - g.x) / scale, e.altKey)
    move[v] = snap((g.y - e.clientY) / scale, e.altKey)
    return move
  }
  const location = (e: React.DragEvent<SVGSVGElement>, port: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const p: Position = [0, 0, 0]
    p[u] = snap((e.clientX - rect.left - ox) / scale, e.altKey)
    p[v] = snap((oy - e.clientY + rect.top) / scale, e.altKey)
    const hit = (e.target as Element).closest('[data-solid]')
    const surface = hit && picture.solids[Number(hit.getAttribute('data-solid'))]
    p[depth] = port ? (surface || picture)[near][depth] : (picture.min[depth] + picture.max[depth]) / 2
    return p
  }
  const line = 'var(--mutiny-text)', accent = 'var(--mutiny-selection)', panel = 'var(--mutiny-panel)'
  const muted = 'var(--mutiny-muted)'
  const label = (i: Axis) => round(dim.max[i] - dim.min[i]) + ' mm'
  const info = hover ?? selectedPort?.position ?? (active && !active.resize ? delta : null)
  return (
    <svg ref={svg} data-testid="part-elevation" aria-label={view + ' view of ' + def.typeName}
      className="block size-full touch-none select-none" viewBox={`0 0 ${width} ${height}`}
      onPointerMove={e => { if (active?.id === e.pointerId) setDelta(motion(e, active)) }}
      onPointerUp={e => {
        if (active?.id !== e.pointerId) return
        const move = motion(e, active)
        setGesture(null)
        if (move.some(Boolean)) {
          setCamera(frame)
          update(change(def, active.target, move, active.resize, depth))
        }
      }}
      onDoubleClick={() => setCamera(null)}
      onPointerCancel={() => setGesture(null)} onLostPointerCapture={() => setGesture(null)}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('text/plain')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setHover(location(e, false))
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null) }}
      onDrop={e => {
        setHover(null)
        const match = /^part:(box|cylinder|duct|pipe|electrical)$/.exec(e.dataTransfer.getData('text/plain'))
        if (!match) return
        e.preventDefault()
        const item = match[1]!
        onAdd(item, location(e, item !== 'box' && item !== 'cylinder'))
      }}>
      <defs>
        <pattern id={grid} x={ox} y={oy} width={pitch * scale} height={pitch * scale} patternUnits="userSpaceOnUse">
          <circle cx={1} cy={1} r={0.9} fill={muted} opacity={0.4} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${grid})`} />
      <path d={`M0 ${oy}H${width} M${ox} 0V${height}`} stroke={muted} strokeDasharray="5 6" opacity={0.36} />
      {solids.map(({ g, index, min, max }) => {
        const fill = materialOf(g.material ?? String(def.typeValues.material_id ?? ''))?.color ?? muted
        const current = selected?.index === index
        return <g key={index} data-testid={'solid-' + index} data-solid={index}
          onPointerDown={e => start(e, { kind: 'solid', index })}
          className="cursor-move hover:brightness-110 hover:stroke-[var(--mutiny-selection)]"
          stroke={current ? accent : line} strokeWidth={current ? 2 : 1} fill={fill} fillOpacity={0.88}>
          <title>{g.kind} {index + 1} · Drag to move</title>
          {g.kind === 'cylinder' && g.axis === axisName[depth]
            ? <circle cx={x(g.center[u])} cy={y(g.center[v])} r={Math.max(0, g.radius * scale)} />
            : g.kind === 'extrusion' && view === 'plan'
              ? <polygon points={g.profile.map(p => x(p.x) + ',' + y(p.y)).join(' ')} />
              : <rect x={x(min[u])} y={y(max[v])} width={Math.max(0, (max[u] - min[u]) * scale)} height={Math.max(0, (max[v] - min[v]) * scale)} />}
        </g>
      })}
      <g pointerEvents="none" fontSize="12" fill={line} textAnchor="middle" className="font-mono">
        <path d={`M${left} ${top - 8}v-10H${right}v10 M${left - 8} ${top}h-10V${bottom}h10`} stroke={muted} fill="none" />
        <text x={(left + right) / 2} y={top - 24} stroke={panel} strokeWidth={4} paintOrder="stroke">{label(u)}</text>
        <text transform={`translate(${left - 24} ${(bottom + top) / 2}) rotate(-90)`} stroke={panel} strokeWidth={4} paintOrder="stroke">{label(v)}</text>
        {selected && <rect x={left} y={top} width={right - left} height={bottom - top} stroke={accent} strokeWidth={2} strokeDasharray="5 3" fill={accent} fillOpacity={0.12} />}
      </g>
      {picture.ports.map((port, index) => {
        const px = x(port.position[u]), py = y(port.position[v])
        const current = selectedPort === port
        return <g key={port.id} data-testid={'port-' + index} className="cursor-move" transform={`translate(${px} ${py})`}
          onPointerDown={e => start(e, { kind: 'port', index })}>
          <title>{port.label} · Drag to move connection</title>
          <circle r={11} fill="transparent" />
          <path d={`M0 0L${port.direction[u] * 17} ${-port.direction[v] * 17}`} stroke={line} strokeWidth={2} />
          <circle r={current ? 8 : 6} stroke={panel} strokeWidth={2} fill={current ? accent : line} />
          <circle r={2} fill={panel} />
        </g>
      })}
      {selected && selected.g.kind !== 'extrusion' && (
        <g data-testid="resize-solid" className="cursor-nesw-resize" transform={`translate(${right} ${top})`}
          onPointerDown={e => start(e, { kind: 'solid', index: selected.index }, true)}>
          <title>Drag to resize</title>
          <rect x={-11} y={-11} width={22} height={22} fill="transparent" />
          <rect x={-6} y={-6} width={12} height={12} rx={2} fill={panel} stroke={accent} strokeWidth={3} />
        </g>
      )}
      {hover && <path pointerEvents="none" d={`M0 ${y(hover[v])}H${width} M${x(hover[u])} 0V${height}`} stroke={accent} strokeDasharray="6 4" />}
      <text pointerEvents="none" x={width / 2} y={height - 12} textAnchor="middle" fontSize={12} fill={line} stroke={panel} paintOrder="stroke" strokeWidth={5}>
        {info ? [u,v].map(i => axisName[i].toUpperCase() + ' ' + round(info[i]) + ' mm').join('  ·  ') : 'Grid ' + round(pitch) + ' mm'}
      </text>
    </svg>
  )
}
