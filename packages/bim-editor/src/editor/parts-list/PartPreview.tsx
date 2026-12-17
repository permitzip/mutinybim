'use client'

import { memo, useEffect, useRef, useState } from 'react'
import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Shape, type BufferGeometry } from 'three'
import { partMesh, resolveGeometry, type PartTypeDefinition } from '@permitzip/bim-kernel'
import { initPartGeometry } from '../../contracts/bim/part-geometry'
import { cn } from '../../ui/cn'

type DrawTriangle = (a: number, b: number, c: number) => void

/** Read the same size-specific solids as the editor. Simple catalog types
 * use primitive geometry and do not require a solid engine. */
function triangles(def: PartTypeDefinition, emit: (xyz: ArrayLike<number>, visit: (draw: DrawTriangle) => void) => void) {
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
    })
    g.dispose()
  }
}

// Orthographic thumbnails use a small depth buffer so overlapping solids
// occlude correctly without allocating a WebGL context per result.
const CACHE = new WeakMap<PartTypeDefinition, string>()
const W = 360, H = 224
export function renderPartPreview(def: PartTypeDefinition) {
  const hit = CACHE.get(def)
  if (hit) return hit
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  const image = ctx.createImageData(W, H)
  const depth = new Float32Array(W * H).fill(-Infinity)
  const vertices: number[] = [], faces: number[] = []
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  triangles(def, (xyz, visit) => {
    const start = vertices.length / 3
    for (let i = 0; i < xyz.length; i += 3) {
      const x = xyz[i]!, y = xyz[i + 1]!, z = xyz[i + 2]!
      const u = 0.8 * x + 0.6 * y
      const v = 0.3 * x - 0.4 * y - 0.866 * z
      vertices.push(u, v, 0.52 * x - 0.693 * y + 0.5 * z)
      left = Math.min(left, u)
      right = Math.max(right, u)
      top = Math.min(top, v)
      bottom = Math.max(bottom, v)
    }
    visit((a, b, c) => faces.push(3 * (start + a), 3 * (start + b), 3 * (start + c)))
  })
  const scale = Math.min((W - 24) / (right - left), (H - 24) / (bottom - top))
  if (!faces.length || !Number.isFinite(scale)) throw new Error('No solid geometry')
  for (let i = 0; i < vertices.length; i += 3) {
    vertices[i] = W / 2 + (vertices[i]! - (left + right) / 2) * scale
    vertices[i + 1] = H / 2 + (vertices[i + 1]! - (top + bottom) / 2) * scale
    vertices[i + 2] = vertices[i + 2]! * scale
  }
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i]!, b = faces[i + 1]!, c = faces[i + 2]!
    const x = vertices[a]!, y = vertices[a + 1]!, z = vertices[a + 2]!
    const bx = vertices[b]! - x, by = vertices[b + 1]! - y, bz = vertices[b + 2]! - z
    const cx = vertices[c]! - x, cy = vertices[c + 1]! - y, cz = vertices[c + 2]! - z
    const det = bx * cy - by * cx
    if (Math.abs(det) < 1e-7) continue
    const dx = (by * cz - bz * cy) / det, dy = (bz * cx - bx * cz) / det
    const light = 102 + 124 * (-0.43 * dx - 0.82 * dy + 0.37) / Math.hypot(dx, dy, 1)
    const endY = Math.max(y, y + by, y + cy), endX = Math.max(x, x + bx, x + cx)
    for (let row = Math.ceil(Math.min(y, y + by, y + cy)); row <= endY; row++) {
      for (let col = Math.ceil(Math.min(x, x + bx, x + cx)); col <= endX; col++) {
        const u = ((col - x) * cy - (row - y) * cx) / det
        const v = ((row - y) * bx - (col - x) * by) / det
        if (u < 0 || v < 0 || u + v > 1.00001) continue
        const k = row * W + col, d = z + bz * u + cz * v
        if (d < depth[k]!) continue
        depth[k] = d
        image.data.set([light * 0.86, light, light * 1.04, 255], k * 4)
      }
    }
  }
  for (let k = W; k < depth.length - W; k++) {
    if (depth[k]! > Math.min(depth[k - 1]!, depth[k + 1]!, depth[k - W]!, depth[k + W]!) + 4) {
      image.data.set([42, 60, 66, 255], k * 4)
    }
  }
  ctx.putImageData(image, 0, 0)
  const url = canvas.toDataURL()
  CACHE.set(def, url)
  return url
}

export const PartPreview = memo(function PartPreview({ definition, className }: { definition: PartTypeDefinition; className?: string }) {
  const host = useRef<HTMLSpanElement>(null)
  const [result, setResult] = useState<{ def: PartTypeDefinition; url: string }>()
  useEffect(() => {
    if (!host.current || typeof IntersectionObserver === 'undefined') return
    let active = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      void (async () => {
        try {
          if (definition.model) await initPartGeometry()
          if (active) setResult({ def: definition, url: renderPartPreview(definition) })
        } catch {
          if (active) setResult({ def: definition, url: '' })
        }
      })()
    }, { rootMargin: '120px' })
    observer.observe(host.current)
    return () => { active = false; observer.disconnect() }
  }, [definition])
  const src = result?.def === definition ? result.url : undefined
  return (
    <span ref={host} className={cn('flex items-center justify-center rounded-md bg-(--mutiny-panel)', className)} data-testid="part-preview">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- locally rasterized geometry
        <img src={src} alt="" className="size-full object-contain drop-shadow-sm" />
      ) : src === '' ? <span className="text-center text-[10px] text-muted-foreground">No preview</span> : null}
    </span>
  )
})
