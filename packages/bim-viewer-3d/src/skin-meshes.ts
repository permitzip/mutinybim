import * as THREE from "three";
import { SKIN_INFLUENCES } from "@permitzip/bim-kernel";
import type { PartTypeSkin } from "./native-geometry";

const MM = 0.001;
/** Coarser levels take over this many times the part's own size away, so what one looks like doesn't hang on how big it is. */
const LEVEL_AWAY = [0, 4, 12] as const;
/** Past the switch by this share before it switches back, so standing on the line doesn't flicker. */
const LEVEL_HOLD = 0.1;
/** Nothing is so small that it shows its coarse levels at arm's length. */
const LEAST_SIZE_M = 0.5;
/** Further off, points nearer each other than this share of its size are one: about what a pixel or two covers there. */
const LEVEL_GRAIN = [0, 1 / 170, 1 / 55] as const;

/** A body's place in its part: column by column, in millimetres. */
interface BodyPlace {
  readonly id: string;
  readonly transform: ArrayLike<number>;
}

/**
 * The bodies of one part standing somewhere, as the matrices its skins'
 * vertices are blended by on the graphics card. All of a part's skins share
 * one. Posing it costs a copy of each body's matrix, whatever the skins hold.
 */
export class BodySkeleton extends THREE.Skeleton {
  private readonly at: ReadonlyMap<string, number>;
  private moved = true;

  // Three replaces the initial array with the texture's padded buffer on first draw.
  private get matrices(): Float32Array {
    return this.boneMatrices ??= new Float32Array(this.bones.length * 16);
  }

  constructor(bodies: readonly string[]) {
    const still = bodies.map(() => new THREE.Matrix4());
    super(bodies.map(() => new THREE.Bone()), still);
    this.at = new Map(bodies.map((id, i) => [id, i]));
    for (const [i, m] of still.entries()) m.toArray(this.matrices, i * 16);
  }

  /** Put the bodies here. One it isn't given stays where it was. */
  place(bodies: Iterable<BodyPlace>): void {
    const matrices = this.matrices;
    for (const { id, transform } of bodies) {
      const i = this.at.get(id);
      if (i === undefined) continue;
      matrices.set(transform, i * 16);
      for (let k = 12; k < 15; k++) matrices[i * 16 + k] = (matrices[i * 16 + k] ?? 0) * MM;
    }
    this.moved = true;
  }

  /** The renderer asks before it draws; the matrices are already as it wants them. */
  override update(): void {
    if (!this.moved || !this.boneTexture) return;
    this.moved = false;
    this.boneTexture.needsUpdate = true;
  }

  /** The smallest cheap ball round every skin here: each body's own ball where the body is. */
  ball(balls: readonly BodyBall[], out: THREE.Sphere): THREE.Sphere {
    out.makeEmpty();
    for (const { body, center, radius } of balls) {
      const m = this.matrices;
      const i = body * 16;
      const { x, y, z } = center;
      own.center.set((m[i] ?? 0) * x + (m[i + 4] ?? 0) * y + (m[i + 8] ?? 0) * z + (m[i + 12] ?? 0), (m[i + 1] ?? 0) * x + (m[i + 5] ?? 0) * y + (m[i + 9] ?? 0) * z + (m[i + 13] ?? 0), (m[i + 2] ?? 0) * x + (m[i + 6] ?? 0) * y + (m[i + 10] ?? 0) * z + (m[i + 14] ?? 0));
      own.radius = radius;
      out.union(own);
    }
    return out;
  }
}
const own = new THREE.Sphere();

/** The points that follow one body, as a ball around them. */
interface BodyBall {
  readonly body: number;
  readonly center: THREE.Vector3;
  readonly radius: number;
}

/** All of a part's skins at one distance: one mesh, with a group for each material. */
interface SkinLevel {
  readonly geometry: THREE.BufferGeometry;
  readonly materials: THREE.Material[];
}

/** What a level is put together from: every array holds something for each vertex. */
interface Vertices {
  readonly position: number[];
  readonly normal: number[];
  readonly uv: number[];
  readonly uv1: number[];
  readonly skinIndex: number[];
  readonly skinWeight: number[];
  readonly color: number[];
}
const WIDTH = { position: 3, normal: 3, uv: 2, uv1: 2, skinIndex: SKIN_INFLUENCES, skinWeight: SKIN_INFLUENCES, color: 3 } as const satisfies Record<keyof Vertices, number>;
const EACH = ["position", "normal", "uv", "uv1", "skinIndex", "skinWeight", "color"] as const satisfies readonly (keyof Vertices)[];
const noVertices = (): Vertices => ({ position: [], normal: [], uv: [], uv1: [], skinIndex: [], skinWeight: [], color: [] });

/** A part type's skins, made once and drawn by everything that stands or wears it. */
export class SkinShapes {
  readonly topM: number;
  private readonly bodies: readonly string[];
  private readonly balls: readonly BodyBall[];
  private readonly sizeM: number;
  /** Finest first. */
  private readonly levels: readonly SkinLevel[];
  /** Made here, for surfaces that differ only in colour. */
  private readonly blends = new Map<string, THREE.MeshStandardMaterial>();

  constructor(skins: readonly PartTypeSkin[], material: (skin: PartTypeSkin, materialId: string | undefined) => THREE.Material) {
    this.bodies = [...new Set(skins.flatMap((s) => s.bodies))];
    const place = new Map(this.bodies.map((id, i) => [id, i]));
    const boxes = this.bodies.map(() => new THREE.Box3());
    const point = new THREE.Vector3();
    for (const { boxes: drawn } of skins) for (const { body, min, max } of drawn) {
      const box = boxes[place.get(body) ?? -1];
      if (!box) continue;
      box.expandByPoint(point.fromArray(min).multiplyScalar(MM));
      box.expandByPoint(point.fromArray(max).multiplyScalar(MM));
    }
    this.balls = boxes.flatMap((box, body) => (box.isEmpty() ? [] : [{ body, center: box.getCenter(new THREE.Vector3()), radius: box.getSize(point).length() / 2 }]));
    const all = boxes.reduce((sum, box) => sum.union(box), new THREE.Box3());
    this.topM = all.isEmpty() ? 0 : all.max.z;
    this.sizeM = Math.max(LEAST_SIZE_M, all.isEmpty() ? 0 : all.getSize(point).length());
    this.levels = LEVEL_AWAY.map((_, level) => this.level(skins, level, place, material));
  }

  private level(skins: readonly PartTypeSkin[], level: number, bodyAt: ReadonlyMap<string, number>, material: (skin: PartTypeSkin, id: string | undefined) => THREE.Material): SkinLevel {
    const all = noVertices();
    /** Triangles by the material they are drawn with. */
    const drawn = new Map<THREE.Material, number[]>();
    const white = new THREE.Color(1, 1, 1);
    for (const skin of skins) {
      const surface = skin.levels[Math.min(level, skin.levels.length - 1)];
      if (!surface) continue;
      const bodies = skin.bodies.map((id) => bodyAt.get(id) ?? 0);
      for (const { materialId, indices } of surface.parts) {
        const own = material(skin, materialId);
        const blend = this.blendOf(own);
        const color = blend && own instanceof THREE.MeshStandardMaterial ? own.color : white;
        let into = drawn.get(blend ?? own);
        if (!into) drawn.set(blend ?? own, (into = []));
        // A vertex on the line between two materials is one in each.
        const at = new Map<number, number>();
        for (const v of indices) {
          let k = at.get(v);
          if (k === undefined) {
            at.set(v, (k = all.position.length / 3));
            for (let c = 0; c < 3; c++) {
              all.position.push((surface.positions[v * 3 + c] ?? 0) * MM);
              all.normal.push(surface.normals[v * 3 + c] ?? 0);
            }
            for (let c = 0; c < 2; c++) {
              all.uv.push(surface.uvs[v * 2 + c] ?? 0);
              all.uv1.push(surface.pictureUvs[v * 2 + c] ?? 0);
            }
            for (let c = 0; c < SKIN_INFLUENCES; c++) {
              all.skinIndex.push(bodies[surface.bodyIndex[v * SKIN_INFLUENCES + c] ?? 0] ?? 0);
              all.skinWeight.push(surface.bodyWeight[v * SKIN_INFLUENCES + c] ?? 0);
            }
            all.color.push(color.r, color.g, color.b);
          }
          into.push(k);
        }
      }
    }
    return assembled(all, drawn, this.sizeM * (LEVEL_GRAIN[level] ?? 0));
  }

  /**
   * One material for every plain surface that differs from this one only in
   * its colour, which the vertices then carry: a figure in twenty colours is
   * one draw instead of twenty. Null for one with a picture or a pattern.
   */
  private blendOf(own: THREE.Material): THREE.MeshStandardMaterial | null {
    if (!(own instanceof THREE.MeshStandardMaterial) || own.transparent || own.vertexColors) return null;
    if (Object.values(own).some((v) => v instanceof THREE.Texture)) return null;
    const key = JSON.stringify({ ...own.toJSON(), color: 0, uuid: "", name: "" });
    let blend = this.blends.get(key);
    if (!blend) {
      blend = own.clone();
      blend.color.set(1, 1, 1);
      blend.vertexColors = true;
      this.blends.set(key, blend);
    }
    return blend;
  }

  /** These skins on one set of bodies. */
  worn(): WornSkins {
    return new WornSkins(new BodySkeleton(this.bodies), this.balls, this.levels, this.sizeM);
  }

  dispose(): void {
    for (const { geometry } of this.levels) geometry.dispose();
    for (const blend of this.blends.values()) blend.dispose();
  }
}

function assembled(all: Vertices, drawn: ReadonlyMap<THREE.Material, readonly number[]>, grain: number): SkinLevel {
  const { kept, sameAs } = grain > 0 ? thinned(all, grain) : { kept: null, sameAs: null };
  const geometry = new THREE.BufferGeometry();
  const count = kept ? kept.length : all.position.length / 3;
  for (const name of EACH) {
    const width = WIDTH[name];
    const from = all[name];
    const array = name === "skinIndex" ? new Uint16Array(count * width) : new Float32Array(count * width);
    for (let i = 0; i < count; i++) for (let c = 0; c < width; c++) array[i * width + c] = from[(kept?.[i]?.vertex ?? i) * width + c] ?? 0;
    if (name === "position" && kept) kept.forEach(({ at }, i) => { for (let c = 0; c < 3; c++) array[i * 3 + c] = from[at * 3 + c] ?? 0; });
    geometry.setAttribute(name, new THREE.BufferAttribute(array, width));
  }
  const index: number[] = [];
  const materials: THREE.Material[] = [];
  for (const [material, triangles] of drawn) {
    const from = index.length;
    for (let i = 0; i + 2 < triangles.length; i += 3) {
      const [a, b, c] = [triangles[i] ?? 0, triangles[i + 1] ?? 0, triangles[i + 2] ?? 0].map((v) => (sameAs ? (sameAs[v] ?? 0) : v)) as [number, number, number];
      const [p, q, r] = [a, b, c].map((v) => kept?.[v]?.at ?? v);
      if (p !== q && q !== r && r !== p) index.push(a, b, c);
    }
    geometry.addGroup(from, index.length - from, materials.length);
    materials.push(material);
  }
  geometry.setIndex(new THREE.BufferAttribute(count > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1));
  return { geometry, materials };
}

/**
 * The points left when all those in one small cube become one of them. Each
 * colour keeps a point of its own there, standing at the same place, so
 * colours still meet without a gap.
 */
function thinned({ position, color }: Vertices, grain: number): { kept: { vertex: number; at: number }[]; sameAs: Uint32Array } {
  const count = position.length / 3;
  const sameAs = new Uint32Array(count);
  const cells = new Map<string, number>();
  const points = new Map<string, number>();
  const kept: { vertex: number; at: number }[] = [];
  for (let v = 0; v < count; v++) {
    const cell = [0, 1, 2].map((c) => Math.floor((position[v * 3 + c] ?? 0) / grain)).join();
    let at = cells.get(cell);
    if (at === undefined) cells.set(cell, (at = v));
    const key = `${cell}|${color[v * 3]},${color[v * 3 + 1]},${color[v * 3 + 2]}`;
    let point = points.get(key);
    if (point === undefined) {
      points.set(key, (point = kept.length));
      kept.push({ vertex: v, at });
    }
    sameAs[v] = point;
  }
  return { kept, sameAs };
}

/** A part's skins on the bodies of one that stands or is worn. `root` is in the part's frame, in metres. */
export class WornSkins {
  readonly root = new THREE.LOD();
  private readonly around = new THREE.Sphere();

  constructor(private readonly skeleton: BodySkeleton, private readonly balls: readonly BodyBall[], levels: readonly SkinLevel[], sizeM: number) {
    levels.forEach(({ geometry, materials }, i) => {
      const mesh = new THREE.SkinnedMesh(geometry, materials.length === 1 && materials[0] ? materials[0] : materials);
      // The bodies' places are in the part's frame, so the mesh stands where the part does.
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(skeleton, new THREE.Matrix4());
      // That is all three would work out again every frame, for each level, seen or not.
      mesh.updateMatrixWorld = THREE.Object3D.prototype.updateMatrixWorld;
      // Given, so nothing works it out vertex by vertex.
      mesh.boundingSphere = this.around;
      mesh.matrixAutoUpdate = false;
      mesh.raycast = () => {};
      this.root.addLevel(mesh, (LEVEL_AWAY[i] ?? Infinity) * sizeM, LEVEL_HOLD);
    });
    this.root.matrixAutoUpdate = false;
    skeleton.ball(balls, this.around);
  }

  place(bodies: Iterable<BodyPlace>): void {
    this.skeleton.place(bodies);
    this.skeleton.ball(this.balls, this.around);
  }

  castShadows(on: boolean): void {
    for (const { object } of this.root.levels) object.castShadow = on;
  }

  /** The shapes stay: others use them. */
  dispose(): void {
    this.root.removeFromParent();
    this.skeleton.dispose();
  }
}
