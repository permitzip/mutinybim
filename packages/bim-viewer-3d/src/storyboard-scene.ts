// SPDX-License-Identifier: Apache-2.0
import { MathUtils, MeshStandardMaterial, Vector3, Vector4, type Mesh, type Object3D } from "three";
import { createFlythroughSampler, type Flythrough } from "@permitzip/bim-kernel";
import type { FlythroughTimelineFrame } from "./camera-path";
import { cameraClearance } from "./camera-clearance";
import { kernelToScene } from "./coords";
import { isMesh } from "./scene-objects";
import type { WalkTarget } from "./walk-use";

export interface StoryboardScene {
  apply(frame: FlythroughTimelineFrame): void;
  restore(): void;
}

const eye = ({ pose: { eyeMm: p } }: FlythroughTimelineFrame) => new Vector3(...kernelToScene(p.x, p.y, p.z));

/** Check the saved curve, including holds, before playback. Sample again at every actual frame.
 * A closed, moved or obstructed entrance must never turn into a pass through its wall. */
export function doorPassage(
  story: Flythrough, target: WalkTarget, geometry: () => { fixed: readonly Mesh[]; pieces: Mesh[] }, invalidate: () => void,
): StoryboardScene {
  const motion = target.kind === "door" && target.visible() && !target.problem && target.open?.();
  if (!motion) throw Error("This entrance cannot open. Check the door or choose another approach.");
  try {
    const { fixed, pieces } = geometry();
    if (!pieces.length || !fixed.length) throw Error("The entrance needs a visible leaf and collision geometry.");
    const clearance = cameraClearance([...fixed, ...pieces], new Set(pieces));
    const path = createFlythroughSampler({ ...story, presentationTheme: undefined });
    const threshold = target.point.clone();
    const toward = eye(path.sample(path.durationSec)).sub(threshold).setY(0).normalize();
    let last = -1;
    const apply = (frame: FlythroughTimelineFrame) => {
      const point = eye(frame);
      const distance = threshold.clone().sub(point).dot(toward);
      const open = 1 - MathUtils.smoothstep(distance, 1.1, 3.25);
      if (last !== open) {
        motion.door.step(open, { open }, 1);
        last = open;
        invalidate();
      }
      if (!target.visible() || !(clearance(point) >= 0.26)) throw Error("The arrival path is obstructed. Check the entrance and door swing.");
      return point;
    };
    const steps = Math.ceil(path.durationSec * 120);
    if (steps > 120 * 90) throw Error("Keep an animated approach under 90 seconds.");
    let near = Infinity;
    let previous = apply(path.sample(0));
    if (threshold.clone().sub(previous).dot(toward) <= 0) throw Error("Start the approach outside this door.");
    for (let i = 1; i <= steps; i++) {
      const point = apply(path.sample(i / 120));
      if (previous.distanceTo(point) > 0.05) throw Error("The approach has a camera cut or moves too fast.");
      near = Math.min(near, Math.hypot(point.x - threshold.x, point.z - threshold.z));
      previous = point;
    }
    if (near > 0.65 || last !== 1 || toward.lengthSq() < 0.99) throw Error("The saved path no longer crosses this doorway.");
    apply(path.sample(0));
    return { apply, restore: motion.restore };
  } catch (e) {
    motion.restore();
    throw e;
  }
}

/** Only the portion below the animated cut is visible. Reject a landing on a wall,
 * column or tall fitting, while allowing the eye to pass a cut-away roof. */
export function checkLanding(story: Flythrough, solids: readonly Mesh[]): void {
  const path = createFlythroughSampler({ ...story, presentationTheme: undefined });
  const clear = cameraClearance(solids);
  const steps = Math.ceil(path.durationSec * 60);
  if (!solids.length || steps > 90 * 60) throw Error("Choose a room and keep the reveal under 90 seconds.");
  for (let i = 0; i <= steps; i++) {
    const frame = path.sample(i / 60);
    const box = frame.cropBox3d;
    if (box && frame.pose.eyeMm.z + 260 < box.center.z + box.halfSize.z && !(clear(eye(frame)) >= 0.26)) {
      throw Error("The camera cannot descend here. Move the landing clear of walls and furniture.");
    }
  }
}

/** Use a world-space plane. Model, batch and instance transforms have already contributed
 * to mvPosition. Undo only the rigid camera transform, keeping the line fixed on the building. */
export function finishSweep(story: Flythrough, root: Object3D): StoryboardScene {
  const first = story.shots[0];
  const crop = first?.cropBox3d;
  if (!first || !crop) throw Error("Set a plan cut on the first shot of a material sweep.");
  const { eyeMm: from, targetMm: to } = first;
  const axis = new Vector3(to.y - from.y, 0, to.x - from.x).normalize();
  if (!axis.lengthSq()) axis.set(1, 0, 0);
  const center = new Vector3(...kernelToScene(crop.center.x, crop.center.y, crop.center.z));
  const local = axis.clone().applyAxisAngle(new Vector3(0, 1, 0), -MathUtils.degToRad(crop.rotationDeg));
  const half = (Math.abs(local.x) * crop.halfSize.x + Math.abs(local.z) * crop.halfSize.y) / 1000;
  const plane = { value: new Vector4(axis.x, axis.y, axis.z, 0) };
  const width = { value: half * 0.009 };
  const restore: Array<() => void> = [];
  const materials = new Set<MeshStandardMaterial>();
  root.traverseVisible(object => {
    if (!isMesh(object)) return;
    for (const m of Array.isArray(object.material) ? object.material : [object.material]) {
      if (m instanceof MeshStandardMaterial && m.visible) materials.add(m);
    }
  });
  if (!materials.size) throw Error("No model surfaces are available for this reveal.");
  for (const m of materials) {
    const compile = m.onBeforeCompile, key = m.customProgramCacheKey, base = key.call(m);
    m.customProgramCacheKey = () => base + ":storyboard-sweep";
    m.onBeforeCompile = (shader, renderer) => {
      compile.call(m, shader, renderer);
      Object.assign(shader.uniforms, { finishPlane: plane, finishWidth: width });
      shader.vertexShader = "varying vec3 finishWorld;\n" + shader.vertexShader.replace("#include <project_vertex>",
        `#include <project_vertex>
        finishWorld = (vec4(mvPosition.xyz - viewMatrix[3].xyz, 0.) * viewMatrix).xyz;`);
      shader.fragmentShader = "varying vec3 finishWorld; uniform vec4 finishPlane; uniform float finishWidth;\n" +
        shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
        float finishWeight = 1. - smoothstep(-finishWidth, finishWidth, dot(finishPlane, vec4(finishWorld, 1.)));
        diffuseColor.rgb = mix(vec3(0.87), diffuseColor.rgb, finishWeight);`)
          .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
          metalnessFactor *= finishWeight;
          roughnessFactor = mix(0.9, roughnessFactor, finishWeight);`);
    };
    m.needsUpdate = true;
    restore.push(() => {
      m.onBeforeCompile = compile;
      m.customProgramCacheKey = key;
      m.needsUpdate = true;
    });
  }
  return {
    apply({ finishReveal }) {
      const amount = MathUtils.clamp(((finishReveal ?? 0) - 0.35) / 0.65, 0, 1);
      plane.value.w = -center.dot(axis) - (half + width.value * 2) * (2 * amount - 1);
    },
    restore() { for (const reset of restore) reset(); },
  };
}
