import * as THREE from "three";

/** Where the points of a body are drawn, in the scene: those of a skin where its joints put them. `joint`: only those that follow this one most. */
export function drawnPoints(body: THREE.Object3D, joint?: string): THREE.Vector3[] {
  body.updateWorldMatrix(true, true);
  const out: THREE.Vector3[] = [];
  body.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const { attributes } = o.geometry as THREE.BufferGeometry;
    const at = attributes.position as THREE.BufferAttribute;
    if (!(o instanceof THREE.SkinnedMesh)) {
      if (joint === undefined || o.name === joint) for (let v = 0; v < at.count; v++) out.push(new THREE.Vector3().fromBufferAttribute(at, v).applyMatrix4(o.matrixWorld));
      return;
    }
    const { bones, boneInverses } = o.skeleton as THREE.Skeleton;
    const which = attributes.skinIndex as THREE.BufferAttribute, much = attributes.skinWeight as THREE.BufferAttribute;
    const ways = bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, boneInverses[i] ?? new THREE.Matrix4()));
    for (let v = 0; v < at.count; v++) {
      const sum = new THREE.Vector3(), raw = new THREE.Vector3().fromBufferAttribute(at, v);
      let most = -1, by = 0, all = 0;
      for (let k = 0; k < 4; k++) {
        const weight = much.getComponent(v, k), i = which.getComponent(v, k), way = ways[i];
        if (weight === 0 || !way) continue;
        sum.addScaledVector(raw.clone().applyMatrix4(way), weight);
        all += weight;
        if (weight > by) [most, by] = [i, weight];
      }
      if (joint === undefined || bones[most]?.name === joint) out.push(sum.divideScalar(all));
    }
  });
  if (out.length === 0) throw new Error(`nothing of ${joint ?? "them"} is drawn`);
  return out;
}

export const drawnBox = (body: THREE.Object3D, joint?: string): THREE.Box3 => new THREE.Box3().setFromPoints(drawnPoints(body, joint));
