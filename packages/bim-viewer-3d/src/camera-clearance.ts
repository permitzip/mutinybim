// SPDX-License-Identifier: Apache-2.0
import { Box3, Triangle, Vector3, type Mesh } from "three";

// A wall's box spans its door. Resolve near boxes against the actual
// triangles in world space, including the moving leaf and its pull.
export function cameraClearance(meshes: readonly Mesh[], moving: ReadonlySet<Mesh> = new Set()) {
  const hit = new Vector3(),
    face = new Triangle();
  const checks = meshes.map((mesh) => {
    mesh.updateWorldMatrix(true, false);
    const bounds = new Box3().setFromObject(mesh);
    const g = mesh.geometry,
      p = g.getAttribute("position");
    if (!p?.count) throw Error("Missing collision geometry");
    const vertex = (v: Vector3, i: number) => v.fromBufferAttribute(p, g.index?.getX(i) ?? i).applyMatrix4(mesh.matrixWorld);
    return (eye: Vector3) => {
      if (moving.has(mesh)) bounds.setFromObject(mesh);
      const lower = bounds.distanceToPoint(eye);
      if (lower > 0.6) return lower;
      let best = Infinity;
      for (let i = 0; i < (g.index?.count ?? p.count); i += 3) {
        vertex(face.a, i);
        vertex(face.b, i + 1);
        vertex(face.c, i + 2);
        best = Math.min(best, face.closestPointToPoint(eye, hit).distanceTo(eye));
      }
      return best;
    };
  });
  return (eye: Vector3) => checks.reduce((d, f) => Math.min(d, f(eye)), Infinity);
}
