// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";

/** One of someone's surfaces, bent by their joints. */
export type CrowdPiece = THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

/** Lights a material by the sun the model has (`SunCsmController.setupMaterial`). */
type Lit = (material: THREE.Material) => void;

/** Four texels a joint. */
const JOINT_FLOATS = 16;

/**
 * The joints of everyone in one draw, a row each. A person's are where they
 * are from their own feet (`JointSkeleton`), so nothing here is a site away
 * from the origin.
 */
class CrowdJoints {
  readonly uniform: { value: THREE.DataTexture | null } = { value: null };

  /** Room for this many people. */
  room(people: number, joints: number): void {
    if (this.uniform.value?.image.height === people) return;
    this.dispose();
    const texture = new THREE.DataTexture(new Float32Array(people * joints * JOINT_FLOATS), joints * 4, people, THREE.RGBAFormat, THREE.FloatType);
    this.uniform.value = texture;
  }

  set(row: number, { skeleton }: CrowdPiece): void {
    const texture = this.uniform.value, { boneMatrices } = skeleton;
    if (!texture || !boneMatrices) return;
    const size = skeleton.bones.length * JOINT_FLOATS;
    (texture.image.data as Float32Array).set(boneMatrices.subarray(0, size), row * size);
    texture.needsUpdate = true;
  }

  dispose(): void {
    this.uniform.value?.dispose();
    this.uniform.value = null;
  }

  /** Three bends one mesh by one skeleton. This bends each instance by its own row. */
  bend(shader: THREE.WebGLProgramParametersWithUniforms): void {
    shader.uniforms.crowdJoints = this.uniform;
    shader.vertexShader = shader.vertexShader.replace("#include <skinning_pars_vertex>", `
      attribute vec4 skinIndex;
      attribute vec4 skinWeight;
      uniform highp sampler2D crowdJoints;
      mat4 crowdJoint(const in float joint) {
        int x = int(joint) * 4;
        return mat4(texelFetch(crowdJoints, ivec2(x, gl_InstanceID), 0), texelFetch(crowdJoints, ivec2(x + 1, gl_InstanceID), 0), texelFetch(crowdJoints, ivec2(x + 2, gl_InstanceID), 0), texelFetch(crowdJoints, ivec2(x + 3, gl_InstanceID), 0));
      }
      // A point follows two joints at most.
      mat4 crowdBend() { return crowdJoint(skinIndex.x) * skinWeight.x + crowdJoint(skinIndex.y) * skinWeight.y; }
    `)
      .replace("#include <skinnormal_vertex>", "objectNormal = mat3(crowdBend()) * objectNormal;")
      .replace("#include <skinning_vertex>", "transformed = (crowdBend() * vec4(transformed, 1.0)).xyz;");
  }
}

/**
 * One of the two standard finishes, with each person's colour supplied by the instance.
 * The hook is the class's own, so it still runs once the sun's cascades set theirs on the material.
 */
class CrowdFinish extends THREE.MeshStandardMaterial {
  readonly joints = new CrowdJoints();
  /** What its shadows are drawn with. They stay while anyone is this worker, since the last to go takes the built shader along, and the next to cast one would wait for another. */
  readonly shadow = (() => {
    const joints = new CrowdJoints();
    return { joints, depth: new CrowdDepth(joints), distance: new CrowdDistance(joints) };
  })();

  override onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
    this.joints.bend(shader);
  }

  override customProgramCacheKey(): string {
    return "walk-crowd";
  }

  override dispose(): void {
    this.joints.dispose();
    this.shadow.joints.dispose();
    this.shadow.depth.dispose();
    this.shadow.distance.dispose();
    super.dispose();
  }
}

function finishOf(source: THREE.MeshStandardMaterial): CrowdFinish {
  const material = new CrowdFinish().copy(source);
  material.color.set(0xffffff);
  return material;
}

/** What a shadow map is drawn with: the same bend. */
class CrowdDepth extends THREE.MeshDepthMaterial {
  constructor(private readonly joints: CrowdJoints) {
    super();
  }

  override onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
    this.joints.bend(shader);
  }

  override customProgramCacheKey(): string {
    return "walk-crowd-shadow";
  }
}

/** A lamp's shadow is by distance. */
class CrowdDistance extends THREE.MeshDistanceMaterial {
  constructor(private readonly joints: CrowdJoints) {
    super();
  }

  override onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
    this.joints.bend(shader);
  }

  override customProgramCacheKey(): string {
    return "walk-crowd-lamp";
  }
}

/** Somebody's joints as their surfaces are bent by them: from their own feet, however far the site is from the origin. */
export class JointSkeleton extends THREE.Skeleton {
  private readonly feet = new THREE.Matrix4();
  private readonly at = new THREE.Matrix4();

  constructor(bones: THREE.Bone[], frames: THREE.Matrix4[], private readonly root: THREE.Object3D) {
    super(bones, frames);
  }

  override update(): void {
    const matrices = this.boneMatrices ??= new Float32Array(this.bones.length * JOINT_FLOATS);
    this.feet.copy(this.root.matrixWorld).invert();
    for (const [i, bone] of this.bones.entries()) {
      const frame = this.boneInverses[i];
      if (frame) this.at.multiplyMatrices(this.feet, bone.matrixWorld).multiply(frame).toArray(matrices, i * JOINT_FLOATS);
    }
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}

const local = new THREE.Matrix4();
const place = new THREE.Matrix4();
const around = new THREE.Sphere();

function shown(piece: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = piece; at; at = at.parent) if (!at.visible) return false;
  return true;
}

/** One surface of everyone who is the same worker. */
class BodyDraw extends THREE.InstancedMesh<THREE.BufferGeometry, CrowdFinish> {
  constructor(geometry: THREE.BufferGeometry, material: CrowdFinish, readonly tinted: boolean, readonly joints: number, readonly pieces = new Set<CrowdPiece>()) {
    super(geometry, material, Math.max(4, THREE.MathUtils.ceilPowerOfTwo(pieces.size)));
    this.count = 0;
    material.joints.room(this.instanceMatrix.count, joints);
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Only for the order they are drawn in: whom it holds is found one by one.
    this.boundingSphere = new THREE.Sphere();
    if (tinted) {
      this.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.instanceMatrix.count * 3), 3);
      this.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.raycast = () => {};
  }

  // Three asks after everyone's joints are ready, before uploading
  // instance attributes. Use its actual frustum and the same test as each mesh.
  override intersectsFrustum(frustum: THREE.Frustum | THREE.FrustumArray): boolean {
    this.count = 0;
    for (const piece of this.pieces) {
      if (!shown(piece) || !piece.intersectsFrustum(frustum)) continue;
      if (this.count === 0) {
        // Keep the large site offset in double precision until model-view multiplication.
        this.position.setFromMatrixPosition(piece.matrixWorld);
        if (this.parent) this.position.applyMatrix4(local.copy(this.parent.matrixWorld).invert());
        this.position.round();
        this.updateMatrixWorld(true);
        local.copy(this.matrixWorld).invert();
      }
      this.setMatrixAt(this.count, place.multiplyMatrices(local, piece.matrixWorld));
      this.material.joints.set(this.count, piece);
      if (this.tinted) this.setColorAt(this.count, piece.material.color);
      this.count++;
    }
    if (!this.count) return false;
    this.instanceMatrix.needsUpdate = true;
    if (this.instanceColor) this.instanceColor.needsUpdate = true;
    return true;
  }
}

/**
 * The shadows of one shape, for those near enough to cast one. Apart from what is
 * drawn: three uploads a mesh's instances once a frame, and the sun can see someone
 * the camera can't. Drawn into shadow maps only.
 */
class BodyShadow extends THREE.InstancedMesh<THREE.BufferGeometry, CrowdFinish> {
  private casting = 0;

  constructor(geometry: THREE.BufferGeometry, material: CrowdFinish, room: number, joints: number) {
    super(geometry, material, Math.max(4, THREE.MathUtils.ceilPowerOfTwo(room)));
    this.customDepthMaterial = material.shadow.depth;
    this.customDistanceMaterial = material.shadow.distance;
    material.shadow.joints.room(this.instanceMatrix.count, joints);
    this.count = 0;
    this.castShadow = true;
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.raycast = () => {};
    // No instances, so no draw, in the picture itself.
    this.onBeforeRender = () => { this.count = 0; };
    this.onAfterRender = () => { this.count = this.casting; };
  }

  /** Once the pieces are where this frame has them. */
  fill(casters: readonly CrowdPiece[]): void {
    this.count = this.casting = casters.length;
    const [first] = casters;
    this.visible = first !== undefined;
    if (!first) return;
    this.position.setFromMatrixPosition(first.matrixWorld);
    if (this.parent) this.position.applyMatrix4(local.copy(this.parent.matrixWorld).invert());
    this.position.round();
    this.updateMatrixWorld(true);
    local.copy(this.matrixWorld).invert();
    this.boundingSphere ??= new THREE.Sphere();
    this.boundingSphere.makeEmpty();
    casters.forEach((piece, i) => {
      this.setMatrixAt(i, place.multiplyMatrices(local, piece.matrixWorld));
      this.material.shadow.joints.set(i, piece);
      if (piece.boundingSphere) this.boundingSphere?.union(around.copy(piece.boundingSphere).applyMatrix4(place));
    });
    this.instanceMatrix.needsUpdate = true;
  }
}

/** The peer roots stay first. Only a live walk draws the default bodies together. */
export class WalkCrowd extends THREE.Group {
  private readonly bodies = new THREE.Group();
  private readonly shapes = new Map<THREE.BufferGeometry, BodyDraw>();
  private readonly shadows = new Map<THREE.BufferGeometry, BodyShadow>();
  private readonly finishes = new Map<THREE.BufferGeometry, CrowdFinish>();

  addPeer(root: THREE.Object3D): void {
    this.bodies.removeFromParent();
    this.add(root);
  }

  /** Stand the bodies in the sun as the model does. Null: no sun follows people. Who casts a shadow is said on their pieces. */
  light(lit: Lit | null): void {
    for (const finish of this.finishes.values()) lit?.(finish);
    for (const draw of this.shapes.values()) draw.receiveShadow = lit !== null;
  }

  private dropShadow(geometry: THREE.BufferGeometry): void {
    const shadow = this.shadows.get(geometry);
    shadow?.removeFromParent();
    shadow?.dispose();
    this.shadows.delete(geometry);
  }

  /** Keep the original meshes for joints, colours and bounds, off the drawing layers. */
  join(pieces: readonly CrowdPiece[], own: THREE.MeshStandardMaterial): () => void {
    for (const piece of pieces) {
      const { geometry, material } = piece;
      let draw = this.shapes.get(geometry);
      if (!draw) {
        const finish = finishOf(material);
        this.finishes.set(geometry, finish);
        draw = new BodyDraw(geometry, finish, material === own, piece.skeleton.bones.length);
        this.shapes.set(geometry, draw);
        this.bodies.add(draw);
      }
      draw.pieces.add(piece);
      piece.layers.disableAll();
    }
    return () => {
      for (const piece of pieces) {
        const draw = this.shapes.get(piece.geometry);
        if (!draw || !draw.pieces.delete(piece) || draw.pieces.size) continue;
        draw.removeFromParent();
        draw.dispose();
        this.shapes.delete(piece.geometry);
        this.finishes.get(piece.geometry)?.dispose();
        this.finishes.delete(piece.geometry);
        this.dropShadow(piece.geometry);
      }
      if (!this.shapes.size) this.bodies.removeFromParent();
    };
  }

  override updateMatrixWorld(force?: boolean): void {
    if (this.visible && this.shapes.size) {
      if (!this.bodies.parent) this.add(this.bodies);
      // Resize once per shape for all arrivals and departures since the last picture.
      for (const [geometry, draw] of this.shapes) {
        const { count } = draw.instanceMatrix;
        const { size } = draw.pieces;
        if (size <= count && (count <= 4 || size > count / 4)) continue;
        const next = new BodyDraw(geometry, draw.material, draw.tinted, draw.joints, draw.pieces);
        next.receiveShadow = draw.receiveShadow;
        this.shapes.set(geometry, next);
        draw.removeFromParent();
        draw.dispose();
        this.bodies.add(next);
      }
    }
    super.updateMatrixWorld(force);
    if (!this.visible) return;
    const posed = new Set<THREE.Skeleton>();
    for (const { pieces } of this.shapes.values()) for (const piece of pieces) if (shown(piece)) posed.add(piece.skeleton);
    for (const skeleton of posed) skeleton.update();
    this.castShadows();
  }

  private castShadows(): void {
    for (const [geometry, draw] of this.shapes) {
      const casters = [...draw.pieces].filter((piece) => piece.castShadow && shown(piece));
      let shadow = this.shadows.get(geometry);
      if (shadow && (!casters.length || casters.length > shadow.instanceMatrix.count)) {
        this.dropShadow(geometry);
        shadow = undefined;
      }
      if (!casters.length) continue;
      if (!shadow) {
        shadow = new BodyShadow(geometry, draw.material, casters.length, draw.joints);
        this.shadows.set(geometry, shadow);
        this.bodies.add(shadow);
      }
      shadow.fill(casters);
    }
  }
}
