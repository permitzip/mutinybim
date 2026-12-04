'use client'

import { useEffect, useRef } from 'react'
import {
  AmbientLight, Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, Group, Mesh,
  MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { FederationFrame } from '@permitzip/bim-kernel'

interface Props {
  readonly frame: FederationFrame
  readonly visible: ReadonlySet<string>
  readonly onUnavailable: (message: string | null) => void
}

/** One non-editable scene for the exact prepared frame. Date changes only toggle visibility. */
export function FederationViewport({ frame, visible, onUnavailable }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const meshes = useRef(new Map<string, Mesh>())
  const draw = useRef<() => void>(() => undefined)
  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      onUnavailable('3D is unavailable in this browser. You can still review the source and date table.')
      return
    }
    onUnavailable(null)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.domElement.setAttribute('aria-label', 'Federated 3D coordination view')
    renderer.domElement.style.display = 'block'
    el.append(renderer.domElement)
    const scene = new Scene()
    // Lighting is neutral; the backgrounds and user-facing indicators come from the shared theme.
    scene.add(new AmbientLight(undefined, 1.8))
    const sun = new DirectionalLight(undefined, 2)
    sun.position.set(1, 3, 2)
    scene.add(sun)
    const camera = new PerspectiveCamera(38, 1, 0.01, 100000)
    const controls = new OrbitControls(camera, renderer.domElement)
    const solid = new Group()
    const materials = frame.scene.materials.map((material) => {
      const [r, g, b, a] = material.baseColorFactor
      return new MeshStandardMaterial({ color: new Color(r, g, b), opacity: a, transparent: a < 1,
        roughness: material.roughnessFactor, metalness: material.metallicFactor })
    })
    const frameMeshes = new Map<string, Mesh>()
    for (const node of frame.scene.nodes) {
      const mat = materials[node.materialIndex]
      if (!mat) continue
      const geometry = new BufferGeometry()
      const positions = node.positions.slice()
      const normals = node.normals.slice()
      for (let i = 0; i < positions.length; i += 3) {
        const y = positions[i + 1]!, ny = normals[i + 1]!
        positions.set([positions[i]! / 1000, positions[i + 2]! / 1000, -y / 1000], i)
        normals.set([normals[i]!, normals[i + 2]!, -ny], i)
      }
      geometry.setAttribute('position', new BufferAttribute(positions, 3))
      geometry.setAttribute('normal', new BufferAttribute(normals, 3))
      geometry.setIndex(new BufferAttribute(node.indices, 1))
      const mesh = new Mesh(geometry, mat)
      solid.add(mesh)
      frameMeshes.set(node.id, mesh)
    }
    scene.add(solid)
    const box = new Box3().setFromObject(solid)
    const center = box.getCenter(new Vector3())
    const distance = Math.max(box.getSize(new Vector3()).length(), 1) * 1.55
    controls.target.copy(center)
    camera.position.copy(center).add(new Vector3(1, 0.65, 1).normalize().multiplyScalar(distance))
    camera.near = Math.max(distance / 10000, 0.001)
    camera.far = distance * 100
    controls.update()
    camera.updateProjectionMatrix()
    const paint = () => renderer.render(scene, camera)
    const resize = () => {
      renderer.setSize(Math.max(1, el.clientWidth), Math.max(1, el.clientHeight))
      camera.aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight)
      camera.updateProjectionMatrix()
      paint()
    }
    controls.addEventListener('change', paint)
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    meshes.current = frameMeshes
    draw.current = paint
    resize()
    return () => {
      ro.disconnect()
      controls.dispose()
      for (const mesh of frameMeshes.values()) mesh.geometry.dispose()
      for (const mat of materials) mat.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
      meshes.current = new Map()
      draw.current = () => undefined
    }
  }, [frame, onUnavailable])
  useEffect(() => {
    for (const [id, mesh] of meshes.current) mesh.visible = visible.has(id)
    draw.current()
  }, [frame, visible])
  return <div ref={host} className="h-64 min-w-0 overflow-hidden rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-subtle)" data-testid="federation-canvas" />
}
