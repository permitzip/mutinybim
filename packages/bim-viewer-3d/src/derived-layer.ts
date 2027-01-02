// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";
import { kernelToScene, MM, sceneToPoint } from "./coords";
import { keptByPlanes } from "./crop-box";

/**
 * Parts worked out from the model that are no elements of it, such as the plates, bolts and holes of steel as it is made.
 * They are drawn and picked beside the model, and never go into it, its files or its plans.
 */
export const DERIVED_KINDS = ["member", "plate", "bolt", "anchor rod", "weld"] as const;
export type DerivedKind = (typeof DERIVED_KINDS)[number];
type Point = readonly [number, number, number];
export interface DerivedPart {
  readonly id: string; readonly kind: DerivedKind;
  /** The element of the model it is worked out from. */
  readonly elementId: string;
  /** Flat faces in kernel millimeters, counterclockwise from outside. Holes run the other way. */
  readonly faces: readonly { readonly outer: readonly Point[]; readonly holes: readonly (readonly Point[])[] }[];
}

/** What a part is reads at a glance: a drawing convention, like the colors of ducts and pipes, and no part of the theme. */
const LOOKS: Readonly<Record<DerivedKind, { readonly color: number; readonly metalness: number }>> = {
  member: { color: 0x7d92a8, metalness: 0.25 }, plate: { color: 0xc98a3a, metalness: 0.2 }, bolt: { color: 0x474f59, metalness: 0.45 }, "anchor rod": { color: 0x7a5c8e, metalness: 0.35 }, weld: { color: 0xb3452f, metalness: 0.05 },
};
/** Two faces that meet flatter than this have no line between them: the sides of a round hole or bolt. */
const FLAT = Math.cos((31 * Math.PI) / 180);

interface Built { readonly triangles: Float32Array; readonly normals: Float32Array; readonly edges: Float32Array }
/** A part's triangles and lines in scene meters from `from`. */
export function derivedShape(part: DerivedPart, from: Point): Built {
  const triangles: number[] = [], normals: number[] = [], edges: number[] = [], seams = new Map<string, { readonly a: THREE.Vector3; readonly b: THREE.Vector3; readonly n: THREE.Vector3; sharp: boolean }>();
  const key = (p: THREE.Vector3): string => `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)},${Math.round(p.z * 1e5)}`;
  for (const face of part.faces) {
    const rings = [face.outer, ...face.holes].map((r) => r.map((p) => new THREE.Vector3(...kernelToScene(p[0] - from[0], p[1] - from[1], p[2] - from[2])))), [outer = []] = rings, n = new THREE.Vector3(), side = new THREE.Vector3();
    outer.forEach((p, i) => { const q = outer[(i + 1) % outer.length] ?? p; n.x += (p.y - q.y) * (p.z + q.z); n.y += (p.z - q.z) * (p.x + q.x); n.z += (p.x - q.x) * (p.y + q.y); });
    if (outer.length < 3 || n.lengthSq() === 0) continue;
    n.normalize();
    const [first] = outer, across = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    side.crossVectors(across, n).normalize();
    const up = new THREE.Vector3().crossVectors(n, side), flat = (r: readonly THREE.Vector3[]) => r.map((p) => { const d = p.clone().sub(first ?? p); return new THREE.Vector2(d.dot(side), d.dot(up)); });
    const all = rings.flat(), split = outer.length === 3 && rings.length === 1 ? [[0, 1, 2]] : THREE.ShapeUtils.triangulateShape(flat(outer), rings.slice(1).map(flat));
    for (const three of split) for (const i of three) { const p = all[i]; if (p) { triangles.push(p.x, p.y, p.z); normals.push(n.x, n.y, n.z); } }
    for (const r of rings) r.forEach((a, i) => {
      const b = r[(i + 1) % r.length] ?? a, [k, l] = [key(a), key(b)], name = k < l ? `${k}|${l}` : `${l}|${k}`, met = seams.get(name);
      if (met) met.sharp = met.n.dot(n) < FLAT; else if (k !== l) seams.set(name, { a, b, n, sharp: true });
    });
  }
  for (const { a, b, sharp } of seams.values()) if (sharp) edges.push(a.x, a.y, a.z, b.x, b.y, b.z);
  return { triangles: new Float32Array(triangles), normals: new Float32Array(normals), edges: new Float32Array(edges) };
}
const joined = (all: readonly Float32Array[]): Float32Array => { const out = new Float32Array(all.reduce((n, a) => n + a.length, 0)); let at = 0; for (const a of all) { out.set(a, at); at += a.length; } return out; };

interface Drawn { readonly kind: DerivedKind; readonly group: THREE.Group; readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; readonly lines: THREE.LineSegments; /** Where each part's triangles begin, in order. */ readonly starts: readonly number[]; readonly ids: readonly string[] }

export class DerivedLayer {
  readonly root = new THREE.Group();
  private readonly chosen = new THREE.Group();
  private drawn: readonly Drawn[] = [];
  private readonly shapes = new Map<string, { readonly built: Built; readonly kind: DerivedKind; readonly elementId: string }>();
  private hidden: ReadonlySet<DerivedKind> = new Set();
  private selected: ReadonlySet<string> = new Set();
  /** `outline` draws what is selected the way the viewer marks any selection. */
  constructor(private readonly edge: THREE.Material, private readonly outline: (geometry: THREE.BufferGeometry) => THREE.Object3D) {
    this.root.name = "derived-parts-helper";
    // Left out of saved 3D files and of everything that asks what the model is.
    this.root.userData.nonPickable = true;
    this.root.add(this.chosen);
  }

  get size(): number { return this.shapes.size; }
  elementOf(id: string): string | null { return this.shapes.get(id)?.elementId ?? null; }

  /** One mesh and one set of lines for each kind of part, however many there are. */
  set(parts: readonly DerivedPart[]): void {
    this.clear();
    const from = parts[0]?.faces[0]?.outer[0];
    if (!from) return;
    this.root.position.set(...kernelToScene(...from));
    for (const p of parts) this.shapes.set(p.id, { built: derivedShape(p, from), kind: p.kind, elementId: p.elementId });
    this.drawn = DERIVED_KINDS.flatMap((kind): Drawn[] => {
      const own = [...this.shapes].filter(([, s]) => s.kind === kind);
      if (!own.length) return [];
      const starts: number[] = [], geometry = new THREE.BufferGeometry(), wire = new THREE.BufferGeometry(), group = new THREE.Group();
      let at = 0;
      for (const [, { built }] of own) { starts.push(at); at += built.triangles.length / 9; }
      geometry.setAttribute("position", new THREE.BufferAttribute(joined(own.map(([, s]) => s.built.triangles)), 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(joined(own.map(([, s]) => s.built.normals)), 3));
      wire.setAttribute("position", new THREE.BufferAttribute(joined(own.map(([, s]) => s.built.edges)), 3));
      const { color, metalness } = LOOKS[kind], mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, metalness, roughness: 0.6, side: THREE.DoubleSide })), lines = new THREE.LineSegments(wire, this.edge);
      lines.renderOrder = 1;
      group.add(mesh, lines);
      group.visible = !this.hidden.has(kind);
      this.root.add(group);
      return [{ kind, group, mesh, lines, starts, ids: own.map(([id]) => id) }];
    });
    this.root.updateMatrixWorld(true);
  }

  /** Which kinds are not drawn. They cannot be picked either. */
  hide(kinds: ReadonlySet<DerivedKind>): void {
    this.hidden = kinds;
    for (const d of this.drawn) d.group.visible = !kinds.has(d.kind);
    this.select(this.selected);
  }

  select(ids: ReadonlySet<string>): void {
    this.selected = ids;
    for (const child of [...this.chosen.children]) { this.chosen.remove(child); child.traverse((o) => { const g: unknown = o instanceof THREE.Mesh ? o.geometry : null; if (g instanceof THREE.BufferGeometry) g.dispose(); }); }
    const own = [...ids].flatMap((id) => { const s = this.shapes.get(id); return s && !this.hidden.has(s.kind) ? [s.built] : []; });
    if (!own.length) return;
    const body = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(joined(own.map((b) => b.triangles)), 3)).setAttribute("normal", new THREE.BufferAttribute(joined(own.map((b) => b.normals)), 3));
    this.chosen.add(this.outline(body));
    this.chosen.updateMatrixWorld(true);
  }

  /** The nearest part under a ray that no section plane cuts away. */
  pick(ray: THREE.Raycaster, planes: readonly THREE.Plane[]): { readonly partId: string; readonly point: THREE.Vector3; readonly distance: number } | null {
    let best: { readonly partId: string; readonly point: THREE.Vector3; readonly distance: number } | null = null;
    for (const d of this.drawn) {
      if (!d.group.visible) continue;
      const hit = ray.intersectObject(d.mesh, false).find((h) => keptByPlanes(planes, h.point)), face = hit?.faceIndex;
      if (!hit || face === undefined || face === null || (best && best.distance <= hit.distance)) continue;
      let low = 0, high = d.starts.length - 1;
      while (low < high) { const mid = (low + high + 1) >> 1; if ((d.starts[mid] ?? 0) <= face) low = mid; else high = mid - 1; }
      const partId = d.ids[low];
      if (partId !== undefined) best = { partId, point: hit.point, distance: hit.distance };
    }
    return best;
  }

  /** Around the parts named, or all of them, in the scene. */
  box(ids?: Iterable<string>): THREE.Box3 {
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const id of ids ?? this.shapes.keys()) { const t = this.shapes.get(id)?.built.triangles; for (let i = 0; t && i < t.length; i += 3) box.expandByPoint(v.set(t[i] ?? 0, t[i + 1] ?? 0, t[i + 2] ?? 0)); }
    return box.isEmpty() ? box : box.translate(this.root.position);
  }
  /** The same box in kernel millimeters. */
  boxMm(ids: Iterable<string>): { readonly min: { x: number; y: number; z: number }; readonly max: { x: number; y: number; z: number } } | null {
    const box = this.box(ids);
    if (box.isEmpty()) return null;
    const [a, b] = [sceneToPoint(box.min), sceneToPoint(box.max)];
    return { min: { x: a.x, y: b.y, z: a.z }, max: { x: b.x, y: a.y, z: b.z } };
  }

  clear(): void {
    this.select(new Set());
    for (const d of this.drawn) { this.root.remove(d.group); d.mesh.geometry.dispose(); d.mesh.material.dispose(); d.lines.geometry.dispose(); }
    this.drawn = [];
    this.shapes.clear();
  }
}
/** How much nearer the model has to be before it is picked instead of a part made from it: its faces lie on the part's own. */
export const DERIVED_SLACK_M = 5 * MM;
