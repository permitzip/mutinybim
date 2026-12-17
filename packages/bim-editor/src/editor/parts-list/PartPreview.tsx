'use client'

import { memo, useEffect, useRef, useState } from 'react'
import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Shape, type BufferGeometry } from 'three'
import { materialOf, partMesh, resolveGeometry, resolveConnectors, type PartTypeDefinition } from '@permitzip/bim-kernel'
import { initPartGeometry } from '../../contracts/bim/part-geometry'
import { CatalogGrips, type Projection } from './CatalogGrips'
import { cn } from '../../ui/cn'

type DrawTriangle = (a: number, b: number, c: number) => void

/** Read the same size-specific solids as the editor. Simple catalog types
 * use primitive geometry and do not require a solid engine. */
function triangles(def: PartTypeDefinition, emit: (xyz: ArrayLike<number>, visit: (draw: DrawTriangle) => void, material?: string) => void) {
  if (def.model) {
    const mesh = partMesh(def)
    emit(mesh.positions, draw => {
      for (let i = 0; i < mesh.indices.length; i += 3) draw(mesh.indices[i]!, mesh.indices[i + 1]!, mesh.indices[i + 2]!)
    })
    return
  }
  for (const p of resolveGeometry(def)) {
    let g: BufferGeometry
    if (p.kind === 'extrusion') {
      const profile = new Shape()
      p.profile.forEach(({ x, y }, i) => i ? profile.lineTo(x, y) : profile.moveTo(x, y))
      g = new ExtrudeGeometry(profile, { depth: p.height, bevelEnabled: false })
      g.translate(0, 0, p.z)
    } else {
      if (p.kind === 'box') g = new BoxGeometry(...p.size)
      else {
        g = new CylinderGeometry(p.radius, p.radius, p.height, 32)
        if (p.axis === 'z') g.rotateX(Math.PI / 2)
        if (p.axis === 'x') g.rotateZ(-Math.PI / 2)
      }
      g.translate(...p.center)
    }
    const pos = g.getAttribute('position')
    const idx = g.index
    emit(pos.array, draw => {
      for (let i = 0; i < (idx?.count ?? pos.count); i += 3) {
        if (idx) draw(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2))
        else draw(i, i + 1, i + 2)
      }
    }, p.material)
    g.dispose()
  }
}

// Orthographic thumbnails use a small depth buffer so overlapping solids
// occlude correctly without allocating a WebGL context per result.
type Point = [number, number, number]
type Preview = { project?: Projection; surface?: (x: number, y: number) => { position: Point; direction: Point } | null; url: string; pick?: Uint8Array; pins: { id: string; x: number; y: number }[] }
const CACHE = new WeakMap<PartTypeDefinition, Map<number, Preview>>()

function renderPartPreview(def: PartTypeDefinition, angle: number, large: boolean, selected?: number): Preview {
  const W = large ? 1080 : 432, H = W * 2 / 3
  const key = angle + (large ? 8 : 0)
  // Keep selection buffers transient. Grid thumbnails only cache the final image.
  const pick = selected === undefined ? undefined : new Uint8Array(W * H)
  const cached = pick ? undefined : CACHE.get(def)
  const hit = cached?.get(key)
  if (hit) return hit
  const yaw = Math.PI * (angle % 4) / 2 + (def.hosting === 'wall_face' ? Math.PI : 0) + 0.56
  const side = (def.hosting === 'ceiling' ? -1 : 1) * (angle >= 4 ? -1 : 1)
  const cos = Math.cos(yaw), sin = Math.sin(yaw)
  const screenX = (x: number, y: number) => cos * x + sin * y
  const screenY = (x: number, y: number, z: number) => 0.5 * (sin * x - cos * y) - side * 0.866 * z
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  const image = ctx.createImageData(W, H)
  const depth = new Float32Array(W * H).fill(-Infinity)
  const vertices: number[] = [], faces: number[] = []
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  let solid = 0
  triangles(def, (xyz, visit, material) => {
    const index = solid++
    const swatch = materialOf(material ?? String(def.typeValues.material_id ?? ''))
    const rgb = index === selected ? 0x509bff : swatch ? parseInt(swatch.color.slice(1), 16) : 0xa1b6bd
    const start = vertices.length / 3
    for (let i = 0; i < xyz.length; i += 3) {
      const x = xyz[i]!, y = xyz[i + 1]!, z = xyz[i + 2]!
      const u = screenX(x,y)
      const v = screenY(x,y,z)
      vertices.push(u, v, 0.866 * (sin * x - cos * y) + side * 0.5 * z)
      left = Math.min(left, u)
      right = Math.max(right, u)
      top = Math.min(top, v)
      bottom = Math.max(bottom, v)
    }
    visit((a, b, c) => faces.push(3 * (start + a), 3 * (start + b), 3 * (start + c), rgb, index))
  })
  const scale = Math.min((W - 24) / (right - left), (H - 24) / (bottom - top))
  if (!faces.length || !Number.isFinite(scale)) throw new Error('No solid geometry')
  for (let i = 0; i < vertices.length; i += 3) {
    vertices[i] = W / 2 + (vertices[i]! - (left + right) / 2) * scale
    vertices[i + 1] = H / 2 + (vertices[i + 1]! - (top + bottom) / 2) * scale
    vertices[i + 2] = vertices[i + 2]! * scale
  }
  for (let i = 0; i < faces.length; i += 5) {
    const a = faces[i]!, b = faces[i + 1]!, c = faces[i + 2]!
    const x = vertices[a]!, y = vertices[a + 1]!, z = vertices[a + 2]!
    const bx = vertices[b]! - x, by = vertices[b + 1]! - y, bz = vertices[b + 2]! - z
    const cx = vertices[c]! - x, cy = vertices[c + 1]! - y, cz = vertices[c + 2]! - z
    const det = bx * cy - by * cx
    if (Math.abs(det) < 1e-7) continue
    const dx = (by * cz - bz * cy) / det, dy = (bz * cx - bx * cz) / det
    const light = 0.60 + 0.50 * (-0.43 * dx - 0.82 * dy + 0.37) / Math.hypot(dx, dy, 1)
    const rgb = faces[i + 3]!
    const color = [(rgb >> 16) * light, ((rgb >> 8) & 255) * light, (rgb & 255) * light, 255]
    const endY = Math.max(y, y + by, y + cy), endX = Math.max(x, x + bx, x + cx)
    for (let row = Math.ceil(Math.min(y, y + by, y + cy)); row <= endY; row++) {
      for (let col = Math.ceil(Math.min(x, x + bx, x + cx)); col <= endX; col++) {
        const u = ((col - x) * cy - (row - y) * cx) / det
        const v = ((row - y) * bx - (col - x) * by) / det
        if (u < 0 || v < 0 || u + v > 1.00001) continue
        const k = row * W + col, d = z + bz * u + cz * v
        if (d < depth[k]!) continue
        depth[k] = d
        if (pick) pick[k] = faces[i + 4]! + 1
        image.data.set(color, k * 4)
      }
    }
  }
  for (let k = W; k < depth.length - W; k++) {
    if (depth[k]! > Math.min(depth[k - 1]!, depth[k + 1]!, depth[k - W]!, depth[k + W]!) + 4) {
      image.data.set([42, 60, 66, 255], k * 4)
    }
  }
  ctx.putImageData(image, 0, 0)
  const pins = def.typeValues.reference_type || large ? resolveConnectors(def).map(({ id, position: [x,y,z] }) => ({
    id,
    x: 50 + 100 * (screenX(x,y) - (left + right)/2) * scale / W,
    y: 50 + 100 * (screenY(x,y,z) - (top + bottom)/2) * scale / H,
  })) : []
  const result = { url: canvas.toDataURL(), pins }
  if (pick) {
    // Invert the orthographic projection at the visible surface. The depth buffer
    // already accounts for overlapping solids, rotation and the underside view.
    const unproject = (u: number, v: number, d: number): Point => {
      const t = (0.5 * v + 0.866 * d) / (0.25 + 0.866 ** 2)
      return [cos*u + sin*t, sin*u - cos*t, side * (0.5*d - 0.866*v) / (0.25 + 0.866 ** 2)]
    }
    const surface = (x: number, y: number) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return null
      const k = y*W + x
      if (!pick[k]) return null
      const d = depth[k]!
      const position = unproject((x-W/2)/scale + (left+right)/2, (y-H/2)/scale + (top+bottom)/2, d/scale)
      const slope = (step: number) => pick[k+step] === pick[k] ? depth[k+step]! - d : pick[k-step] === pick[k] ? d - depth[k-step]! : 0
      const normal = unproject(-slope(1), -slope(W), 1)
      const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)))
      const direction: Point = [0,0,0]
      direction[axis] = Math.sign(normal[axis]!)
      return { position, direction }
    }
    const project: Projection = ([x,y,z]) => [
      W/2 + (screenX(x,y) - (left+right)/2)*scale,
      H/2 + (screenY(x,y,z) - (top+bottom)/2)*scale,
    ]
    return { ...result, pick, surface, project }
  }
  const map = cached ?? new Map<number, Preview>()
  map.set(key, result)
  CACHE.set(def, map)
  return result
}

interface Props {
  definition: PartTypeDefinition
  className?: string
  large?: boolean
  angle?: number
  port?: string
  selectedSolid?: number
  grips?: { snapMm: number; update: (patch: Partial<PartTypeDefinition>) => void; onDimension: (axis: 0|1|2) => void }
  onPickSolid?: (index: number) => void
  onPickPort?: (id: string) => void
  onDropTool?: (item: string, position?: Point, direction?: Point) => void
}

export const PartPreview = memo(function PartPreview({ definition, className, angle = 0, grips, port, large = false, selectedSolid, onPickSolid, onPickPort, onDropTool }: Props) {
  const interactive = !!onPickSolid
  const host = useRef<HTMLSpanElement>(null)
  const [result, setResult] = useState<{ def: PartTypeDefinition; angle: number; view: Preview }>()
  useEffect(() => {
    if (!host.current || typeof IntersectionObserver === 'undefined') return
    let active = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      void (async () => {
        try {
          if (definition.model) await initPartGeometry()
          if (active) setResult({ def: definition, angle, view: renderPartPreview(definition, angle, large, selectedSolid ?? (interactive ? -1 : undefined)) })
        } catch {
          if (active) setResult({ def: definition, angle, view: { url: '', pins: [] } })
        }
      })()
    }, { rootMargin: '120px' })
    observer.observe(host.current)
    return () => { active = false; observer.disconnect() }
  }, [definition, angle, large, selectedSolid, interactive])
  const view = result?.def === definition && result.angle === angle ? result.view : undefined
  const src = view?.url
  const pin = port ? view?.pins.find(p => p.id === port) : undefined
  return (
    <span ref={host} className={cn('relative flex items-center justify-center rounded-md bg-(--mutiny-panel)', className)} data-testid="part-preview"
      onDragOver={onDropTool && (e => e.preventDefault())}
      onDrop={onDropTool && (e => {
        const data = e.dataTransfer.getData('text/plain')
        if (!data.startsWith('part:')) return
        e.preventDefault()
        e.stopPropagation()
        const rect = e.currentTarget.getBoundingClientRect()
        const w = large ? 1080 : 432, h = w * 2 / 3
        const scale = Math.min(rect.width / w, rect.height / h)
        const hit = view?.surface?.(Math.round((e.clientX-rect.left-rect.width/2)/scale+w/2), Math.round((e.clientY-rect.top-rect.height/2)/scale+h/2))
        onDropTool(data.slice(5), hit?.position, hit?.direction)
      })}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- locally rasterized geometry
        <img src={src} alt="" draggable={false} className={cn("size-full object-contain drop-shadow-sm", onPickSolid && 'cursor-crosshair')} onClick={onPickSolid && (e => {
          const { width, height, left, top } = e.currentTarget.getBoundingClientRect()
          const w = large ? 1080 : 432, h = w * 2 / 3
          const scale = Math.min(width / w, height / h)
          const x = Math.floor((e.clientX - left - width / 2) / scale + w / 2)
          const y = Math.floor((e.clientY - top - height / 2) / scale + h / 2)
          const hit = x >= 0 && x < w ? view?.pick?.[x + y * w] : undefined
          if (hit) onPickSolid(hit - 1)
        })} />
      ) : src === '' ? <span className="text-center text-[10px] text-muted-foreground">No preview</span> : null}
      {onPickPort && view?.pins.map(marker =>
        <button key={marker.id} type="button" aria-label={'Select ' + marker.id} title={definition.connectors.find(c => c.id === marker.id)?.label}
          aria-pressed={marker.id === port} onClick={() => onPickPort(marker.id)}
          className="absolute size-4 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border-2 border-white bg-slate-600 shadow hover:scale-125 aria-pressed:z-10 aria-pressed:bg-blue-600 aria-pressed:ring-4 aria-pressed:ring-blue-500/40"
          style={{ left: marker.x+'%', top: marker.y+'%' }} />)}
      {grips && large && view?.project && selectedSolid != null && <CatalogGrips key={selectedSolid+'-'+angle} index={selectedSolid} def={definition} project={view.project} {...grips} />}
      {!onPickPort && pin && <span aria-hidden="true" data-testid="product-port-pin" className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-blue-600 shadow-[0_0_0_5px_#2563eb55]" style={{ left: pin.x+'%', top: pin.y+'%' }} />}
    </span>
  )
})
