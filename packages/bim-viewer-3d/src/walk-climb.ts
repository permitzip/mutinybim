import * as THREE from "three";
import { gripStill } from "@permitzip/bim-kernel";
import type { ColliderSpatialIndex } from "./collider-index";
import type { HandHold } from "./walk-grip";
import { handGrip, still } from "./walk-hold";

/**
 * What a walker can climb: a ledge with room to stand on it, a run of rungs,
 * or a part whose own definition says so. Each look casts a fixed number of
 * short rays at what is within reach, and stops at the first that says no.
 */

/** A walker's body and which way they climb. `dir` is level and one metre long. */
export interface Climber {
  readonly x: number;
  readonly z: number;
  /** Feet and eyes, scene metres. */
  readonly footY: number;
  readonly eyeHeightM: number;
  readonly radiusM: number;
  readonly dir: { readonly x: number; readonly z: number };
}

export interface LedgeRange {
  readonly minY: number;
  readonly maxY: number;
}

/** Room above the eye for the rest of the head. */
const HEAD_M = 0.12;
const SOLE_M = 0.12;
/** How far past the body a ledge is looked for. The last clears a ladder standing off the landing it serves. */
const LEDGE_REACH_M = [0.12, 0.36, 0.6] as const;
const RUNG_PITCH_MIN_M = 0.18;
const RUNG_PITCH_MAX_M = 0.42;
/** Rays this far apart find any rung at least this thick. */
const RUNG_SCAN_M = 0.024;
/** A rung is no deeper than this: shelves and treads go on. */
const RUNG_DEPTH_M = 0.09;
const RUNGS_NEEDED = 3;
/** Hands reach this far above the feet on a ladder. */
const HAND_M = 1.7;

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const RAY = new THREE.Raycaster();
const FROM = new THREE.Vector3();
const FACING = new THREE.Vector3();
const NORMAL = new THREE.Vector3();
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

function cast(near: THREE.Object3D[], x: number, y: number, z: number, along: THREE.Vector3, far: number): THREE.Intersection[] {
  RAY.set(FROM.set(x, y, z), along);
  RAY.near = 0;
  RAY.far = far;
  return RAY.intersectObjects(near, false);
}

const clear = (near: THREE.Object3D[], x: number, y: number, z: number, along: THREE.Vector3, far: number) => cast(near, x, y, z, along, far).length === 0;

function facesUp({ face, object }: THREE.Intersection): boolean {
  return face !== undefined && face !== null && NORMAL.copy(face.normal).transformDirection(object.matrixWorld).y > 0.7;
}

/** Both soles rest here, and the whole body fits above. */
function standsAt(near: THREE.Object3D[], x: number, y: number, z: number, eyeHeightM: number, radiusM: number): boolean {
  const standing = eyeHeightM + HEAD_M;
  return AROUND.every(([ax, az]) => !clear(near, x + ax * SOLE_M, y + 0.06, z + az * SOLE_M, DOWN, 0.12))
    && clear(near, x, y + 0.02, z, UP, standing)
    && AROUND.every(([ax, az]) => clear(near, x + ax * radiusM * 0.7, y + 0.1, z + az * radiusM * 0.7, UP, standing - 0.1));
}

/** Where a climber would stand on the ledge in front of them, or null. At most 45 rays, and one or two where there is no ledge. */
export function findLedge(index: ColliderSpatialIndex, body: Climber, { minY, maxY }: LedgeRange): THREE.Vector3 | null {
  const { x, z, dir, radiusM, eyeHeightM } = body;
  const near = index.query(x, z, radiusM + 1);
  if (near.length === 0 || maxY <= minY) return null;
  const standing = eyeHeightM + HEAD_M;
  for (const past of LEDGE_REACH_M) {
    const reach = radiusM + past;
    const px = x + dir.x * reach;
    const pz = z + dir.z * reach;
    const top = cast(near, px, maxY + 0.01, pz, DOWN, maxY - minY + 0.01)[0];
    if (!top || !facesUp(top)) continue;
    const { y } = top.point;
    // Both feet, then the whole body, then the way up and over.
    if (!standsAt(near, px, y, pz, eyeHeightM, radiusM)) continue;
    if (!clear(near, x, body.footY + eyeHeightM * 0.6, z, UP, y + standing - body.footY - eyeHeightM * 0.6)) continue;
    FACING.set(dir.x, 0, dir.z);
    if ([0.1, 0.55, 1.06, eyeHeightM].some((up) => !clear(near, x, y + up, z, FACING, reach + SOLE_M))) continue;
    return new THREE.Vector3(px, y, pz);
  }
  return null;
}

/** Floor at about `spot`'s height with room to stand on it, and nothing between there and `from`. */
export function findRoom(near: THREE.Object3D[], spot: THREE.Vector3, from: THREE.Vector3, { eyeHeightM, radiusM }: Pick<Climber, "eyeHeightM" | "radiusM">): THREE.Vector3 | null {
  const floor = cast(near, spot.x, spot.y + 0.5, spot.z, DOWN, 1.1)[0];
  if (!floor || !facesUp(floor) || !standsAt(near, spot.x, floor.point.y, spot.z, eyeHeightM, radiusM)) return null;
  FACING.set(spot.x - from.x, 0, spot.z - from.z);
  const far = FACING.length();
  FACING.normalize();
  return [0.5, 1.3].every((up) => clear(near, from.x, from.y + up, from.z, FACING, far + radiusM)) ? floor.point.clone() : null;
}

/** How hands hold something made for climbing. */
export interface ClimbedPart {
  /** What a hand near this point holds, when the part says. Absent: whatever is in reach there, by its shape. */
  hold?(near: THREE.Vector3): HandHold | null;
}
/** Whether what a ray hit is made for climbing. Reads the ray at once: the next look moves it. */
export type Climbable = (hit: THREE.Intersection, ray: THREE.Raycaster) => ClimbedPart | boolean | null;

/** Something to climb, and how far in front of the climber it is. */
export interface Hold {
  readonly distance: number;
  /** Rungs are held one above the other. A face can be held anywhere. */
  readonly rungs: boolean;
  readonly part?: ClimbedPart;
}

/** Rungs or a climbable face straight ahead, or null. At most 21 rays. */
export function findHold(index: ColliderSpatialIndex, body: Climber, climbable?: Climbable): Hold | null {
  const { x, z, dir, footY, radiusM } = body;
  const far = radiusM + 0.2;
  const near = index.query(x, z, far);
  if (near.length === 0) return null;
  const face = climbable && cast(near, x, footY + 1, z, FACING.set(dir.x, 0, dir.z), far)[0];
  const part = face && climbable(face, RAY);
  if (part) return { distance: face.distance, rungs: false, ...(part === true ? {} : { part }) };
  // One pitch of the run, scanned finely enough that no rung falls between two rays.
  let distance = Infinity;
  for (let up = 0; up < RUNG_PITCH_MAX_M; up += RUNG_SCAN_M) {
    distance = Math.min(distance, cast(near, x, footY + 0.7 + up, z, FACING.set(dir.x, 0, dir.z), far)[0]?.distance ?? Infinity);
  }
  if (distance === Infinity) return null;
  const at = distance + 0.008;
  const tops = cast(near, x + dir.x * at, footY + 2.1, z + dir.z * at, DOWN, 2.1).filter(facesUp).map((hit) => hit.point.y);
  let even = 1;
  for (let i = 1; i < tops.length && even < RUNGS_NEEDED; i++) {
    const pitch = (tops[i - 1] ?? NaN) - (tops[i] ?? NaN);
    // The rung drawing and its edges can both report one top.
    if (pitch < 0.005) continue;
    even = pitch >= RUNG_PITCH_MIN_M && pitch <= RUNG_PITCH_MAX_M ? even + 1 : 1;
  }
  if (even < RUNGS_NEEDED) return null;
  // Nothing goes on behind the run, as shelves and treads do.
  const behind = at + RUNG_DEPTH_M;
  const deep = cast(near, x + dir.x * behind, footY + 2.1, z + dir.z * behind, DOWN, 2.1).filter(facesUp);
  return deep.length >= RUNGS_NEEDED ? null : { distance, rungs: true };
}

/** How far to its side of the body each hand reaches, and where else it feels for something on a face. */
const HAND_APART_M = 0.13;
const HANDS_APART_M = [HAND_APART_M, 0.21, 0.05] as const;
/** The hands of someone pulling up onto a ledge are this far to each side. */
const LEDGE_APART_M = 0.19;
/** Anything deeper or taller than this is felt no further: it is broad. */
const FELT_M = 0.16;
const RIGHT = new THREE.Vector3();
const TO_SCENE = new THREE.Matrix4();
const NEAR = new THREE.Vector3();

/** Where one hand may go, scene metres. */
export interface HandRange {
  readonly low: number;
  readonly high: number;
  /** The height it would like best. */
  readonly want: number;
  /** The height of the other hand, which has that hold. */
  readonly taken: number | null;
}
/** Two holds this close are the same one. */
const SAME_M = 0.03;
/** On one upright, hands go this far apart. */
const STACKED_M = 0.12;
/** Something wider than this to either side of a hand is felt no further. */
const WIDE_M = 0.15;

/**
 * What the hand on this side (-1 left, 1 right) takes to climb: what the part
 * says, or a rung, a strand or a block it can feel there, or else the face
 * itself. It looks only at what is within reach, with at most 14 rays.
 */
export function handhold(index: ColliderSpatialIndex, body: Climber, hold: Hold, side: -1 | 1, range: HandRange): HandHold | null {
  const { low, high, want, taken } = range;
  const free = (y: number) => y >= low - 0.005 && y <= high + 0.005 && (taken === null || Math.abs(y - taken) > SAME_M);
  /** For what can be held at any height: apart from the other hand. */
  const level = free(want) ? want : (low + high) / 2;
  if (hold.part?.hold) {
    for (const y of [want, (low + high) / 2, low + high - want]) {
      const found = hold.part.hold(beside(body, side * HAND_APART_M, hold.distance, y).clone());
      const at = found && heightOf(found);
      if (at !== null && at >= low - 0.005 && at <= high + 0.005 && (taken === null || Math.abs(at - taken) > STACKED_M)) return found;
    }
    return null;
  }
  const near = index.query(body.x, body.z, hold.distance + 0.5);
  for (const apart of hold.rungs ? HANDS_APART_M.slice(0, 1) : HANDS_APART_M) {
    // Just behind the front of a rung or a strand, or on what stands out from a face.
    for (const into of hold.rungs ? [0.008] : [0.008, -0.03]) {
      const { x, z } = beside(body, side * apart, hold.distance + into, 0);
      let best = NaN;
      for (const hit of cast(near, x, high + 0.005, z, DOWN, high - low + 0.01)) {
        const { y } = hit.point;
        if (facesUp(hit) && free(y) && !(Math.abs(y - want) >= Math.abs(best - want))) best = y;
      }
      const found = Number.isNaN(best) ? null : feel(near, body, side * apart, best);
      if (found) return found;
    }
  }
  if (hold.rungs) return null;
  const from = beside(body, side * HAND_APART_M, 0, level);
  const face = cast(near, from.x, level, from.z, FACING.set(body.dir.x, 0, body.dir.z), hold.distance + 0.15)[0];
  return face ? take(body, side * HAND_APART_M, face.distance, FELT_M, level - 1, level + 1, level) : null;
}

/** What each hand has while the body goes up over an edge whose top is at `y`. Five rays. */
export function ledgeHold(index: ColliderSpatialIndex, body: Climber, y: number, side: -1 | 1): HandHold | null {
  return feel(index.query(body.x, body.z, 1.2), body, side * LEDGE_APART_M, y, 1);
}

/** A point level with `y`, this far to the right of the body and this far in front of it. */
function beside({ x, z, dir }: Climber, right: number, ahead: number, y: number): THREE.Vector3 {
  return NEAR.set(x + dir.x * ahead - dir.z * right, y, z + dir.z * ahead + dir.x * right);
}

/** Feel how thick, deep and wide the thing is whose top a hand found at `top`, and take hold of it. Five rays. */
function feel(near: THREE.Object3D[], body: Climber, right: number, top: number, far = 0.8): HandHold | null {
  const { x, z } = beside(body, right, 0, 0);
  const front = cast(near, x, top - 0.006, z, FACING.set(body.dir.x, 0, body.dir.z), far)[0]?.distance;
  if (front === undefined) return null;
  const inside = beside(body, right, front + 0.008, 0);
  let under = top - FELT_M;
  for (const { face, object, point } of cast(near, inside.x, under, inside.z, UP, FELT_M - 0.002)) {
    if (face && NORMAL.copy(face.normal).transformDirection(object.matrixWorld).y < -0.7) under = Math.max(under, point.y);
  }
  // From behind it, back toward the body.
  const middle = (top + under) / 2;
  const behind = beside(body, right, front + FELT_M, 0);
  const back = cast(near, behind.x, middle, behind.z, FACING.set(-body.dir.x, 0, -body.dir.z), FELT_M)[0];
  // From each side of it, back toward the hand.
  const ends = ([-1, 1] as const).map((way) => {
    const from = beside(body, right + way * WIDE_M, front + 0.008, 0);
    const end = cast(near, from.x, middle, from.z, FACING.set(way * body.dir.z, 0, -way * body.dir.x), WIDE_M)[0];
    return right + way * (WIDE_M - (end?.distance ?? 0));
  });
  return take(body, right, front, back ? FELT_M - back.distance : FELT_M, under, top, top, ends);
}

/** The kernel's hold on a box this far ahead of the body, for a hand that comes to it at `y`. */
function take(body: Climber, right: number, front: number, deep: number, bottom: number, top: number, y: number, [left = 0, far = 0]: readonly number[] = [right - WIDE_M, right + WIDE_M]): HandHold {
  const { x, z, dir, footY, eyeHeightM } = body;
  const mm = (m: number) => m * 1000;
  // To the right, ahead and up, from the middle of the body at the scene's floor.
  TO_SCENE.makeBasis(RIGHT.set(-dir.z, 0, dir.x), FACING.set(dir.x, 0, dir.z), UP).setPosition(x, 0, z).scale(NEAR.setScalar(0.001));
  const grip = gripStill({
    piece: { min: [mm(left), mm(front), mm(bottom)], max: [mm(far), mm(front + deep), mm(top)] },
    eye: [0, 0, mm(footY + eyeHeightM)], near: [mm(right), mm(front), mm(y)],
  });
  return { grip: handGrip(grip, TO_SCENE), frame: still(), seconds: Infinity };
}

const AT = new THREE.Vector3();
/** How high up a hold is, in the scene. */
export function heightOf({ grip, frame }: HandHold): number {
  frame.updateWorldMatrix(true, false);
  return AT.copy(grip.at).applyMatrix4(frame.matrixWorld).y;
}

/** Whether a body can pass out over an edge this far. Two rays. */
export function clearAhead(index: ColliderSpatialIndex, at: { readonly x: number; readonly z: number }, footY: number, dir: Climber["dir"], distance: number): boolean {
  const near = index.query(at.x, at.z, distance);
  FACING.set(dir.x, 0, dir.z);
  return [0.5, 1.3].every((up) => clear(near, at.x, footY + up, at.z, FACING, distance));
}

/** Whether there is still something to hold with the feet here. One ray. */
export function holds(index: ColliderSpatialIndex, body: Climber, hold: Hold, climbable?: Climbable): boolean {
  const { x, z, dir, footY, radiusM } = body;
  const near = index.query(x, z, radiusM + 0.3);
  if (hold.rungs) {
    const at = hold.distance + 0.008;
    return cast(near, x + dir.x * at, footY + HAND_M, z + dir.z * at, DOWN, HAND_M - 0.9).length > 0;
  }
  const face = cast(near, x, footY + 1.1, z, FACING.set(dir.x, 0, dir.z), hold.distance + 0.15)[0];
  return face !== undefined && Boolean(climbable?.(face, RAY));
}
