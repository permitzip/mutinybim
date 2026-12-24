import * as THREE from "three";
import type { ColliderSpatialIndex } from "./collider-index";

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
/**
 * Heights above the foot where a guard's top rail is, metres: 34 to 45 in. A
 * rail is too thin for the body's two probes to meet, so these are closer
 * together than one is thick, straight ahead only: a rail runs across.
 */
export const GUARD_M: readonly number[] = Array.from({ length: 9 }, (_, i) => 0.87 + i * 0.034);
/** Rays this far apart find any rung at least this thick. */
const RUNG_SCAN_M = 0.024;
/** A rung is no deeper than this: shelves and treads go on. */
const RUNG_DEPTH_M = 0.09;
const RUNGS_NEEDED = 3;
/** Hands reach this far above the feet on a ladder. */
const HAND_M = 1.7;

/** What is looked at round someone who may have to move aside. */
const NEAR_M = 3;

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

type Body = Pick<Climber, "eyeHeightM" | "radiusM">;

/** Floor at about `spot`'s height with room to stand on it. */
export function roomAt(near: THREE.Object3D[], spot: THREE.Vector3, { eyeHeightM, radiusM }: Body): THREE.Vector3 | null {
  const floor = cast(near, spot.x, spot.y + 0.5, spot.z, DOWN, 1.1)[0];
  return floor && facesUp(floor) && standsAt(near, spot.x, floor.point.y, spot.z, eyeHeightM, radiusM) ? floor.point.clone() : null;
}

/** Room at about `spot`'s height, and nothing between there and `from`: no wall, and no guard rail. */
export function findRoom(near: THREE.Object3D[], spot: THREE.Vector3, from: THREE.Vector3, body: Body): THREE.Vector3 | null {
  const room = roomAt(near, spot, body);
  if (!room) return null;
  FACING.set(spot.x - from.x, 0, spot.z - from.z);
  const far = FACING.length();
  FACING.normalize();
  return [0.5, ...GUARD_M, 1.3].every((up) => clear(near, from.x, from.y + up, from.z, FACING, far + body.radiusM)) ? room : null;
}

/** Further than this and they have lost their place. */
const ASIDE_M = [0.35, 0.65, 1, 1.4, 1.9, 2.4] as const;
/** Rather than go further than this, stand on what has come up under them. */
const ASIDE_FIRST_M = 1;
const ACROSS = [[1, 0], [0, 1], [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]] as const;
const TOWARD = new THREE.Vector3();
/** Less than this is the same room. */
const SAME_ROOM_M = 0.002;

/**
 * How much room a body has round it here, up to its own radius. 0 when
 * something solid stands where it does. Only the outsides of things are hit,
 * so a body in the middle of a thick wall touches nothing: there, more is
 * entered on the way in to them than on the way out.
 */
function roomRound(near: THREE.Object3D[], { x, y, z }: THREE.Vector3, { eyeHeightM, stepM, radiusM }: Standing): number {
  const low = Math.min(stepM + 0.1, eyeHeightM);
  const met = (px: number, up: number, pz: number, dx: number, dz: number, far: number) => new Set(cast(near, px, y + up, pz, TOWARD.set(dx, 0, dz), far).map((hit) => Math.round(hit.distance * 1000))).size;
  const inside = (up: number, dx: number, dz: number) => met(x + dx * NEAR_M, up, z + dz * NEAR_M, -dx, -dz, NEAR_M) > met(x, up, z, dx, dz, NEAR_M);
  let room = radiusM;
  for (const up of [low, (low + eyeHeightM) / 2, eyeHeightM]) {
    for (const [dx, dz] of ACROSS) {
      if (inside(up, dx, dz) && inside(up, -dx, -dz)) return 0;
      for (const way of [1, -1]) room = Math.min(room, cast(near, x, y + up, z, TOWARD.set(dx * way, 0, dz * way), radiusM)[0]?.distance ?? room);
    }
  }
  return room;
}

/** Someone on their feet, and how high they step. */
export interface Standing extends Pick<Climber, "eyeHeightM" | "radiusM"> {
  readonly foot: THREE.Vector3;
  readonly stepM: number;
}

/** The top of whatever now comes up through this body, too high to step onto. */
function risen(near: THREE.Object3D[], { foot, eyeHeightM, stepM }: Standing): number | null {
  const top = cast(near, foot.x, foot.y + eyeHeightM, foot.z, DOWN, eyeHeightM - stepM)[0];
  return top && facesUp(top) ? top.point.y : null;
}

/** How much room they have where they stand, up to their own radius. 0 when something is in their place. */
export function roomOf(index: ColliderSpatialIndex, body: Standing): number {
  const near = index.query(body.foot.x, body.foot.z, NEAR_M);
  return risen(near, body) === null ? roomRound(near, body.foot, body) : 0;
}

/**
 * The building changed round someone standing: the nearest place to stand if
 * something is now where they are, or the floor if that came up. Null when
 * they are fine where they are, or there is nowhere better. `had` is the room
 * they had before (`roomOf`): walking along a wall takes people closer to it
 * than their radius, and that is no reason to move them.
 */
export function roomNear(index: ColliderSpatialIndex, body: Standing, had: number): THREE.Vector3 | null {
  if (roomOf(index, body) >= had - SAME_ROOM_M) return null;
  const { foot, stepM, eyeHeightM, radiusM } = body;
  const near = index.query(foot.x, foot.z, NEAR_M);
  const free = (at: THREE.Vector3 | null) => (at && roomRound(near, at, body) >= radiusM ? at : null);
  const aside = (reach: number) => {
    for (let n = 0; n < 12; n++) {
      const turn = (n * Math.PI) / 6;
      const spot = new THREE.Vector3(foot.x + reach * Math.cos(turn), foot.y, foot.z + reach * Math.sin(turn));
      const at = free(findRoom(near, spot, foot, body));
      if (at && Math.abs(at.y - foot.y) <= stepM) return at;
    }
    return null;
  };
  const up = risen(near, body);
  for (const reach of ASIDE_M) {
    if (up !== null && reach > ASIDE_FIRST_M && standsAt(near, foot.x, up, foot.z, eyeHeightM, radiusM)) {
      const at = free(new THREE.Vector3(foot.x, up, foot.z));
      if (at) return at;
    }
    const at = aside(reach);
    if (at) return at;
  }
  return null;
}

/** Whether what a ray hit is made for climbing. Reads the ray at once: the next look moves it. */
export type Climbable = (hit: THREE.Intersection, ray: THREE.Raycaster) => boolean;

/** Something to climb, and how far in front of the climber it is. */
export interface Hold {
  readonly distance: number;
  /** Rungs are held one above the other. A face can be held anywhere. */
  readonly rungs: boolean;
}

/** Rungs or a climbable face straight ahead, or null. At most 21 rays. */
export function findHold(index: ColliderSpatialIndex, body: Climber, climbable?: Climbable): Hold | null {
  const { x, z, dir, footY, radiusM } = body;
  const far = radiusM + 0.2;
  const near = index.query(x, z, far);
  if (near.length === 0) return null;
  const face = climbable && cast(near, x, footY + 1, z, FACING.set(dir.x, 0, dir.z), far)[0];
  if (face && climbable(face, RAY)) return { distance: face.distance, rungs: false };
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

/** Half a rung's thickness. */
export const RUNG_HALF_M = 0.013;
/** How far to its side of the body each hand takes a rung. */
const HAND_APART_M = 0.12;

/** The rungs of a run to one side of the body (-1 left, 1 right), highest first: the middle of each. One ray. */
export function rungsBeside(index: ColliderSpatialIndex, body: Climber, hold: Hold, side: -1 | 1): THREE.Vector3[] {
  const { x, z, dir, footY, radiusM } = body;
  if (!hold.rungs) return [];
  const at = hold.distance + RUNG_HALF_M;
  const px = x + dir.x * at - dir.z * side * HAND_APART_M, pz = z + dir.z * at + dir.x * side * HAND_APART_M;
  const out: THREE.Vector3[] = [];
  for (const hit of cast(index.query(x, z, radiusM + 0.3), px, footY + 2.1, pz, DOWN, 1.3)) {
    // The rung drawing and its edges can both report one top.
    const y = hit.point.y - RUNG_HALF_M;
    if (facesUp(hit) && Math.abs((out.at(-1)?.y ?? Infinity) - y) > 0.005) out.push(hit.point.clone().setY(y));
  }
  return out;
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
  return face !== undefined && (climbable?.(face, RAY) ?? false);
}
