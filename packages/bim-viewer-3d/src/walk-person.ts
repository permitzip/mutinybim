import * as THREE from "three";
import { AvatarGait, AvatarStance, DEFAULT_WALKER_BODY, groundTouch, LEG_PIECES, mat4Of, type GroundTouch, type LegPlaces, type LegShape, type PartTypeDefinition, type StanceStep } from "@permitzip/bim-kernel";
import { JointSkeleton, type WalkCrowd } from "./walk-crowd";
import type { Figure, FigureClimb, FigureHold, FigureStep } from "./walk-figure";
import { reachWith, type Limb } from "./walk-limb";
import { PERSON_JOINTS, PERSON_MOVES } from "./walk-person-moves.generated";
import { LOW_POLY_JOINTS } from "./walk-low-poly.generated";
import { LOW_POLY_LOOKS, lowPolyFor, lowPolyFrames, makeLowPoly, solePoints, type LowPolyJoint, type LowPolyShape } from "./walk-low-poly";

/**
 * One of the low-poly workers, for a computer whose graphics can't take a
 * lifelike person, for whoever can't be had, and for whoever chose to be one.
 * They move as someone recorded did, by the same rules as every other avatar (`AvatarGait`). Local forward is -Z, like the walk camera.
 */

const STANDING_EYE_M = DEFAULT_WALKER_BODY.eyeHeightMm / 1000;
/** How far the eyes come down in a full crouch (`DEFAULT_GAME_WALK_CONFIG`). */
const CROUCH_DROP_M = 0.5;
/** With their eyes this share of the way down they are crouching. */
const CROUCHED = 0.8;
/** Eyes that go up or down slower than this, for this long, say how tall someone is. */
const STEADY_M_PER_S = 0.1;
const STEADY_SECONDS = 0.25;
/** One long step for all they did out of sight says no more than this. */
const STEADY_STEP_SECONDS = 0.1;
const HIP_M = 0.93;
const THIGH_M = 0.43;
const SHIN_M = 0.42;
const SHOULDER = { x: 0.172, y: 0.45 } as const;
const UPPER_ARM_M = 0.225;
const FORE_ARM_M = 0.245;
/** From the wrist to the middle of a closed hand. */
const FIST_M = 0.075;
/** The head's joint over the hips. */
const HEAD_UP_M = 0.615;
const ARM_M = UPPER_ARM_M + FORE_ARM_M + FIST_M;
/** Someone climbing keeps their middle this far from what they hold, and comes up at most this much for a high one. */
const HANG_M = 0.3;
const TIPTOE_M = 0.16;
/** How fast they come to stand on the ground, or leave it, per second. */
const SETTLE_RATE = 10;
/** At most how far over someone else leans to what their arms don't reach (radians). */
const LEAN = 0.6;
/** A hand is this long on its way to the next hold, and so is a foot (s). */
const HAND_OVER_SECONDS = 0.13;
/** How far above the ground they would stand on a foot takes and leaves its rung, and how much longer it stays with none to take. */
const FOOT_LOW_M = 0.08;
const FOOT_HIGH_M = 0.48;
const FOOT_STRETCH_M = 0.16;
/** Both feet on one rung are this close. */
const SAME_M = 0.1;
/** With nothing to say how far apart the rungs are, feet go this far at a time. */
const STEP_M = 0.2;
const LEG_OUT_M = 0.105;
/** The ankle over whatever the ball of the foot stands on, and how far behind it. */
const ANKLE = { up: 0.085, back: 0.1 } as const;

type Joint = (typeof PERSON_JOINTS)[number];
/** At a wheel: thighs along the seat, shins down, both hands forward. */
const SEATED: Partial<Record<Joint, number>> = { leftLegX: 83, rightLegX: 83, leftKnee: -75, rightKnee: -75, leftArmX: 40, rightArmX: 40, leftArmZ: -5, rightArmZ: 5, leftElbow: 34, rightElbow: 34 };
const TURN_MOST_DEG = 180;
/** How far their body turns from where they look, to walk the way they go, degrees. */
const ASIDE = "lookAside";
const ASIDE_MOST_DEG = 70;
/** Past this nobody sees a foot slide. */
const STEPS_SEEN_M = 12;
/** From the frame they stand in (-z ahead, metres) to the one of the ground in the kernel (x ahead, y left, z up, millimetres). */
const TO_GROUND = new THREE.Matrix4().set(0, 0, -1000, 0, -1000, 0, 0, 0, 0, 1000, 0, 0, 0, 0, 0, 1);
const FROM_GROUND = TO_GROUND.clone().invert();
/** One leg of theirs for `AvatarStance`. Each piece hangs from the joint at its top. */
const LEG: LegShape = { thigh: { hip: [0, 0, 0], knee: [0, 0, -THIGH_M * 1000] }, shin: { knee: [0, 0, 0], ankle: [0, 0, -SHIN_M * 1000] }, foot: { ankle: [0, 0, 0] } };

/** The person as the kernel sees an avatar: its joints as parameters, and what each does in each movement. It has no shape there. */
const PERSON: PartTypeDefinition = {
  familyName: "Person", typeName: "Low-poly worker", category: "generic", typeParams: [], typeValues: {}, connectors: [], geometry: [], symbol: [], tagFields: [], source: { kind: "builtin", libraryVersion: "1" },
  instanceParams: [...PERSON_JOINTS.map((name) => (name.length === 1
    ? { name, label: name, kind: "length" as const, default: 0 }
    : { name, label: name, kind: "number" as const, default: 0, min: -TURN_MOST_DEG, max: TURN_MOST_DEG })),
  { name: ASIDE, label: ASIDE, kind: "number", default: 0, min: -ASIDE_MOST_DEG, max: ASIDE_MOST_DEG }],
};
/** The names of one side's joints. */
const LEFT = { arm: ["leftArmX", "leftArmY", "leftArmZ"], elbow: "leftElbow", leg: ["leftLegX", "leftLegY", "leftLegZ"], knee: "leftKnee", foot: ["leftFootX", "leftFootY", "leftFootZ"] } as const;
const RIGHT = { arm: ["rightArmX", "rightArmY", "rightArmZ"], elbow: "rightElbow", leg: ["rightLegX", "rightLegY", "rightLegZ"], knee: "rightKnee", foot: ["rightFootX", "rightFootY", "rightFootZ"] } as const;
const rad = (deg = 0) => (deg * Math.PI) / 180;
const MOVES = {
  lean: 1,
  turn: ASIDE,
  motions: [
    ...PERSON_MOVES.map(({ poses, ...move }) => ({ ...move, poses: poses.map((pose) => ({ values: Object.fromEntries(PERSON_JOINTS.map((name, i) => [name, pose[i] ?? 0])) })) })),
    { when: "sit" as const, poses: [{ values: { ...Object.fromEntries(PERSON_JOINTS.map((name) => [name, 0])), ...SEATED } }] },
  ],
};

/** Each worker's buffers, freed with the last person who is it. */
class LowPolyBuffers {
  private shape: LowPolyShape | null = null;
  private people = 0;
  readonly frames: readonly THREE.Matrix4[];
  constructor(private readonly look: string) {
    this.frames = lowPolyFrames(look);
  }

  take(): LowPolyShape {
    this.people++;
    return (this.shape ??= makeLowPoly(this.look));
  }

  leave(): void {
    if (--this.people > 0 || !this.shape) return;
    this.shape.fixed.dispose();
    this.shape.own.dispose();
    this.shape = null;
  }
}

const buffers = new Map(Object.keys(LOW_POLY_LOOKS).map((look) => [look, new LowPolyBuffers(look)]));
/** Wherever their arms and legs are, they are in here. */
const ROUND_THEM = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.5);

export interface Person {
  readonly name: string;
  readonly color: THREE.Color;
  /** Which low-poly worker they are (`LOW_POLY_LOOKS`). Absent: the one that is theirs. */
  readonly look?: string | undefined;
}

/** What a foot stands on, or a hand holds, whichever way it faces. */
type Foothold = Pick<FigureHold, "at">;

/** Where a hand or a foot is that holds or stands on something: it goes from one hold to the next, and moves with the one it has. */
class Grasp {
  readonly at = new THREE.Vector3();
  private hold: Foothold | null = null;
  /** How far from the hold it set out. */
  private readonly off = new THREE.Vector3();
  private time = Infinity;
  /** 0 while it goes about its own business, 1 when it is where a hold puts it. */
  weight = 0;

  /** `own`: where it would be otherwise. */
  step(seconds: number, hold: Foothold | null, own: THREE.Vector3): void {
    if (hold && (this.weight === 0 || hold !== this.hold)) {
      this.off.copy(this.weight === 0 ? own : this.at).sub(hold.at);
      this.hold = hold;
      this.time = 0;
    }
    this.time += seconds;
    if (hold) this.at.copy(hold.at).addScaledVector(this.off, 1 - THREE.MathUtils.smoothstep(this.time, 0, HAND_OVER_SECONDS));
    this.weight = THREE.MathUtils.clamp(this.weight + (hold ? 1 : -1) * seconds / HAND_OVER_SECONDS, 0, 1);
  }
}

/** Where a foot goes next: it stays while it can, then takes the furthest rung in reach the other foot isn't on. Heights are the scene's. */
function footing(at: number, other: number, ground: number, rung: number, pitch: number, down: boolean): number {
  const low = ground + FOOT_LOW_M, high = ground + FOOT_HIGH_M;
  if (at >= low && at <= high) return at;
  const top = rung - Math.ceil((rung - high) / pitch) * pitch;
  const bottom = rung - Math.floor((rung - low) / pitch) * pitch;
  const way = down ? pitch : -pitch;
  for (let y = down ? bottom : top; y >= low && y <= high; y += way) if (!(Math.abs(y - other) < SAME_M)) return y;
  if (at >= low - FOOT_STRETCH_M && at <= high + FOOT_STRETCH_M) return at;
  return top >= low ? top : ground + (FOOT_LOW_M + FOOT_HIGH_M) / 2;
}

/** How far the shoulders go forward from over the hips for this arm to reach `at`, which is in the hips' frame. 0 when it does anyway. */
function leanTo(at: THREE.Vector3, side: number): number {
  const aside = at.x - side * SHOULDER.x;
  const far = Math.hypot(at.y, at.z);
  // The law of cosines, for the shoulder's way round the hips.
  const near = (aside * aside + far * far + SHOULDER.y * SHOULDER.y - ARM_M * ARM_M) / (2 * SHOULDER.y * far);
  return THREE.MathUtils.clamp(Math.atan2(-at.z, at.y) - Math.acos(THREE.MathUtils.clamp(near, -1, 1)), 0, LEAN);
}

const POINT = new THREE.Vector3();
const SPOT = new THREE.Vector3();
const POLE = new THREE.Vector3();
const LEVEL = new THREE.Quaternion();
const ABOVE = new THREE.Quaternion();
const PLACE = new THREE.Matrix4();
const OTHER = new THREE.Matrix4();
const SPIN = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);

let made = 0;

export class PersonFigure implements Figure {
  readonly root = new THREE.Group();
  readonly topM = 1.84;
  readonly spread = { across: 0.58, along: 0.46, ahead: 0 } as const;
  touches: readonly GroundTouch[] = [];
  /** All of them, which leans about their feet. */
  private readonly whole = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly head: THREE.Object3D;
  private readonly torso: THREE.Object3D;
  private readonly limbs: readonly { readonly side: number; readonly upperArm: THREE.Object3D; readonly foreArm: THREE.Object3D; readonly thigh: THREE.Object3D; readonly shin: THREE.Object3D; readonly foot: THREE.Object3D; readonly arm: Limb; readonly leg: Limb; readonly hand: Grasp; readonly step: Grasp }[];
  private readonly fixed = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 });
  private readonly own: THREE.MeshStandardMaterial;
  private readonly leaveCrowd?: () => void;
  private readonly buffers: LowPolyBuffers;
  private readonly skeleton: THREE.Skeleton;
  private readonly gait = new AvatarGait(PERSON, MOVES, made++);
  /** Null until they stood once, which says where their feet go. */
  private stance: AvatarStance | null = null;
  private yaw: number | null = null;
  /** 1 while they stand or go on foot, 0 in the air, in a seat and on a ladder. */
  private grounded = 1;
  private sit = 0;
  private climbing = 0;
  /** How tall they are, as a share of everyone else. Their eyes say so while they stay at one height. */
  private stature = 1;
  private eyes = NaN;
  private low = false;
  private steady = 0;
  /** How far ahead of them what they climb is, and how far up they come for a high hold. */
  private ahead = HANG_M;
  private tiptoe = 0;
  /** How far over they lean to what they hold, radians. */
  private lean = 0;
  /** How far apart the rungs seem to be. */
  private pitch = Infinity;
  /** Where each foot stands, scene metres up. */
  private readonly stood: [number, number] = [NaN, NaN];
  private readonly stands: [Foothold, Foothold] = [{ at: new THREE.Vector3() }, { at: new THREE.Vector3() }];

  constructor({ name, color, look }: Person, crowd?: WalkCrowd) {
    this.own = new THREE.MeshStandardMaterial({ color, vertexColors: true, flatShading: true, roughness: 0.7 });
    const kept = buffers.get(look ?? lowPolyFor(name));
    if (!kept) throw new Error("there are no low-poly workers");
    this.buffers = kept;
    const { fixed, own } = kept.take();
    const joints = new Map<LowPolyJoint, THREE.Bone>();
    const joint = (parent: THREE.Object3D, of: LowPolyJoint, x: number, y: number, name = "") => {
      const bone = new THREE.Bone();
      bone.position.set(x, y, 0);
      bone.name = name;
      joints.set(of, bone);
      parent.add(bone);
      return bone;
    };
    this.root.add(this.whole);
    // They lean along where they look, whichever way their body stands.
    this.whole.rotation.order = "XZY";
    this.whole.add(this.hips);
    this.hips.position.y = HIP_M;
    joint(this.hips, "pelvis", 0, 0);
    const torso = this.torso = joint(this.hips, "torso", 0, 0, "Chest");
    this.head = joint(torso, "head", 0, HEAD_UP_M, "Hat");
    this.limbs = ([[-1, "left", "Left"], [1, "right", "Right"]] as const).map(([side, of, called]) => {
      const upperArm = joint(torso, `${of}UpperArm`, side * SHOULDER.x, SHOULDER.y);
      const foreArm = joint(upperArm, `${of}ForeArm`, 0, -UPPER_ARM_M);
      joint(foreArm, `${of}Hand`, 0, -FORE_ARM_M, `${called} glove`);
      const thigh = joint(this.hips, `${of}Thigh`, side * LEG_OUT_M, 0);
      const shin = joint(thigh, `${of}Shin`, 0, -THIGH_M);
      return {
        side, upperArm, foreArm, thigh, shin, foot: joint(shin, `${of}Foot`, 0, -SHIN_M, `${called} boot`),
        arm: { upper: upperArm, lower: foreArm, upperM: UPPER_ARM_M, lowerM: FORE_ARM_M + FIST_M, bends: 1 },
        leg: { upper: thigh, lower: shin, upperM: THIGH_M, lowerM: SHIN_M, bends: -1 },
        hand: new Grasp(), step: new Grasp(),
      };
    });
    const skeleton = new JointSkeleton(LOW_POLY_JOINTS.flatMap((of) => joints.get(of) ?? []), [...kept.frames], this.root);
    const pieces = ([["Worker", fixed, this.fixed], ["Vest", own, this.own]] as const).map(([called, geometry, material]) => {
      const mesh = new THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>(geometry, material);
      mesh.name = called;
      mesh.raycast = () => {};
      // The joints are where they are from the feet, so the mesh stands where the root does.
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(skeleton, new THREE.Matrix4());
      mesh.boundingSphere = ROUND_THEM;
      this.root.add(mesh);
      return mesh;
    });
    this.skeleton = skeleton;
    this.leaveCrowd = crowd?.join(pieces, this.own);
    this.step({ seconds: 0, movedM: 0, pitch: 0, eyeHeightM: STANDING_EYE_M, crouched: false, airborne: false, seated: false, reach: 0 });
    this.stance = new AvatarStance([LEG, LEG], this.legs().map(({ foot }) => foot));
  }

  step({ seconds, movedM, headed = 0, pitch, yaw, eyeHeightM, crouched, airborne, seated, reach, holds, faces = false, climb, awayM = 0 }: FigureStep): void {
    const { root, whole, hips, torso, gait } = this;
    const turn = yaw === undefined || this.yaw === null ? 0 : yaw - this.yaw, turned = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.yaw = yaw ?? null;
    const down = STANDING_EYE_M - eyeHeightM;
    // A walker from an older version only says how low their eyes are.
    const low = !airborne && (crouched || down > CROUCHED * CROUCH_DROP_M);
    const at = gait.step({ seconds, movedMm: movedM * 1000, headedDeg: THREE.MathUtils.radToDeg(headed), crouched: low, airborne, seated, reach: 0, lookDeg: 0, turnedDeg: THREE.MathUtils.radToDeg(turned), faces: faces || climb !== undefined || holds?.some((hold) => hold !== null) === true });
    const ease = 1 - Math.exp(-SETTLE_RATE * seconds);
    this.sit += (Number(seated) - this.sit) * ease;
    const stands = Number(!airborne && !climb && !seated);
    this.grounded += (stands - this.grounded) * ease;
    if (Math.abs(stands - this.grounded) < 1e-3) this.grounded = stands;
    // On the way into a crouch and out of it, and off their feet, they are as tall as they were.
    const first = Number.isNaN(this.eyes);
    this.steady = stands && low === this.low && Math.abs(eyeHeightM - this.eyes) < STEADY_M_PER_S * seconds ? this.steady + Math.min(seconds, STEADY_STEP_SECONDS) : 0;
    // Bent, they may be held anywhere between a crouch and upright by what is over them, so only who starts so is measured by it.
    if (first || (!low && this.steady > STEADY_SECONDS)) {
      const tall = THREE.MathUtils.clamp(eyeHeightM / (STANDING_EYE_M - (low ? CROUCH_DROP_M : 0)), 0.5, low ? 1 : 1.2);
      this.stature += (tall - this.stature) * (first ? 1 : ease);
      if (Math.abs(tall - this.stature) < 1e-3) this.stature = tall;
    }
    this.low = low;
    if (seconds > 0) this.eyes = eyeHeightM;
    root.scale.y = this.stature;

    const facing = -rad(gait.behindDeg);
    const put = (joint: THREE.Object3D, [x, y, z]: readonly [Joint, Joint, Joint]) => joint.rotation.set(rad(at[x]), rad(at[y]), rad(at[z]));
    whole.position.y = 0;
    whole.rotation.set(-gait.lean.ahead, facing, gait.lean.left);
    put(hips, ["hipsX", "hipsY", "hipsZ"]);
    put(torso, ["torsoX", "torsoY", "torsoZ"]);
    for (const { side, upperArm, foreArm, thigh, shin, foot } of this.limbs) {
      const own = side < 0 ? LEFT : RIGHT;
      put(upperArm, own.arm);
      foreArm.rotation.set(rad(at[own.elbow]), 0, 0);
      put(thigh, own.leg);
      shin.rotation.set(rad(at[own.knee]), 0, 0);
      put(foot, own.foot);
    }
    // In a seat their eyes are where they are said to be, and what is under them follows.
    hips.position.set((at.x ?? 0) / 1000, HIP_M + (at.y ?? 0) / 1000 - down * this.sit, (at.z ?? 0) / 1000);
    this.look(pitch);
    const [, right] = this.limbs;
    if (reach && right) {
      // The right arm goes out along their gaze, however they lean.
      ABOVE.multiply(LEVEL.setFromAxisAngle(X, Math.PI / 2 + THREE.MathUtils.clamp(pitch, -0.9, 0.8)));
      right.upperArm.quaternion.slerp(ABOVE, reach);
      right.foreArm.rotation.x = THREE.MathUtils.lerp(right.foreArm.rotation.x, 0.05, reach);
    }
    this.stand({ seconds, ahead: movedM * 1000 * Math.cos(headed), left: movedM * 1000 * Math.sin(headed), turned, facing, stands: stands === 1 && !low && !holds && awayM < STEPS_SEEN_M });
    if (climb || this.climbing > 0) this.hang(seconds, climb, holds);
    if (holds || this.lean > 0 || this.limbs.some(({ hand }) => hand.weight > 0)) this.hold(seconds, holds, pitch);
  }

  /** The head goes with their gaze, whatever is under it does. Leaves the way back from the chest to upright in `ABOVE`. */
  private look(pitch: number): void {
    ABOVE.copy(this.whole.quaternion).multiply(this.hips.quaternion).multiply(this.torso.quaternion).invert();
    this.head.quaternion.copy(ABOVE).multiply(LEVEL.setFromAxisAngle(X, pitch));
  }

  /** Put the lower foot on the ground, but for how much of a run is off it, stop on it, and say where they touch it. */
  private stand(step: StanceStep): void {
    const { whole, hips, grounded, stance } = this;
    const { feet: now, lowest } = this.soles();
    let feet = now;
    const up = -lowest * grounded * (lowest > 0 ? this.gait.settling?.falls ?? 1 : 1);
    hips.position.y += up;
    let places: readonly LegPlaces[] = [];
    const stood = stance?.step(() => (places = this.legs()), step);
    if (stood) {
      whole.position.y = -stood.dropMm / 1000;
      ABOVE.copy(whole.quaternion).multiply(hips.quaternion);
      for (const [i, { thigh, shin, foot }] of this.limbs.entries()) {
        // Each joint from the one over it: how far that is turned is in ABOVE, then in SPIN.
        SPIN.copy(ABOVE).invert();
        for (const [k, joint] of [thigh, shin, foot].entries()) {
          const piece = LEG_PIECES[k], move = piece && stood.moves[i]?.[piece], place = piece && places[i]?.[piece];
          if (!move || !place) continue;
          PLACE.fromArray(move).multiply(OTHER.fromArray(place)).premultiply(FROM_GROUND).multiply(TO_GROUND);
          PLACE.decompose(POINT, LEVEL, SPOT);
          joint.quaternion.multiplyQuaternions(SPIN, LEVEL);
          SPIN.copy(LEVEL).invert();
        }
      }
      ({ feet } = this.soles());
    }
    const over = stood ? 0 : up * 1000;
    this.touches = grounded < 1 ? [] : feet.flatMap((points) => groundTouch(points.map(([x, z, y]) => [x, z, y + over] as const)) ?? []);
  }

  /** Where the soles are: x and z in metres, and how high in millimetres. The lowest of them is in metres. */
  private soles(): { readonly feet: readonly (readonly [x: number, z: number, up: number])[][]; readonly lowest: number } {
    let lowest = Infinity;
    const feet = this.limbs.map(({ side, thigh, shin, foot }) => {
      this.chain(thigh, shin, foot);
      return solePoints()[side < 0 ? 0 : 1].map((point) => {
        const { x, y, z } = POINT.copy(point).applyMatrix4(PLACE);
        lowest = Math.min(lowest, y);
        return [x, z, y * 1000] as const;
      });
    });
    return { feet, lowest };
  }

  /** What is under the hips, joint after joint, into `PLACE`: from the last one's frame to the one they stand in. */
  private chain(...joints: readonly THREE.Object3D[]): THREE.Matrix4 {
    this.whole.updateMatrix();
    this.hips.updateMatrix();
    PLACE.multiplyMatrices(this.whole.matrix, this.hips.matrix);
    for (const joint of joints) {
      joint.updateMatrix();
      PLACE.multiply(joint.matrix);
    }
    return PLACE;
  }

  private legs(): LegPlaces[] {
    const place = (...joints: readonly THREE.Object3D[]) => mat4Of(this.chain(...joints).premultiply(TO_GROUND).multiply(FROM_GROUND).elements);
    return this.limbs.map(({ thigh, shin, foot }) => ({ thigh: place(thigh), shin: place(thigh, shin), foot: place(thigh, shin, foot) }));
  }

  /** Each hand on what it holds, over the pose of the moment. Only someone who holds something pays for it. */
  private hold(seconds: number, holds: FigureStep["holds"], pitch: number): void {
    const { torso, hips } = this;
    // A climber's whole body comes closer (`hang`).
    let over = 0;
    if (holds && this.climbing === 0) for (const [i, { side }] of this.limbs.entries()) {
      const hold = holds[i];
      if (hold) over = Math.max(over, leanTo(hips.worldToLocal(SPOT.copy(hold.at)), side));
    }
    this.lean += (over - this.lean) * (1 - Math.exp(-10 * seconds));
    if (this.lean < 1e-3 && over === 0) this.lean = 0;
    torso.rotation.x -= this.lean;
    this.look(pitch);
    for (const [i, { side, arm, hand }] of this.limbs.entries()) {
      arm.lower.localToWorld(POINT.set(0, -arm.lowerM, 0));
      hand.step(seconds, holds?.[i] ?? null, POINT);
      if (hand.weight === 0) continue;
      reachWith(arm, torso.worldToLocal(SPOT.copy(hand.at)), POLE.set(side * 0.7, -1, 0.25), hand.weight);
    }
  }

  /** Close to what they climb with both feet under them, over the pose of the moment. Only someone climbing pays for it. */
  private hang(seconds: number, climb: FigureClimb | undefined, holds: FigureStep["holds"]): void {
    const { root, hips, limbs, stood, stands } = this;
    this.climbing = THREE.MathUtils.clamp(this.climbing + (climb ? 1 : -1) * seconds / HAND_OVER_SECONDS, 0, 1);
    const ease = 1 - Math.exp(-14 * seconds);
    const [left, right] = (climb && holds)?.map((hold) => hold?.at) ?? [];
    const held = [left, right].filter((hand) => hand !== undefined);
    let high = 0;
    if (held.length > 0) {
      let ahead = 0;
      for (const hand of held) ahead -= root.worldToLocal(POINT.copy(hand)).z / held.length;
      this.ahead = THREE.MathUtils.clamp(ahead, HANG_M, 0.8);
      const level = Math.sqrt(ARM_M * ARM_M - HANG_M * HANG_M);
      for (const hand of held) high = Math.max(high, root.worldToLocal(POINT.copy(hand)).y - hips.position.y - SHOULDER.y - level);
    }
    this.tiptoe += (Math.min(TIPTOE_M, high) - this.tiptoe) * ease;
    hips.position.y += this.tiptoe * this.climbing;
    hips.position.z -= (this.ahead - HANG_M) * this.climbing;
    // Rungs go on below the hands as far apart as the hands were at their closest.
    const apart = left && right ? Math.abs(left.y - right.y) : 0;
    if (apart > 0.15) this.pitch = Math.min(this.pitch, apart);
    const rung = (left ?? right)?.y ?? 0;
    const down = climb !== undefined && climb.risenM < 0;
    const feet = root.getWorldPosition(POINT).y;
    for (const [i, { side, leg, foot, step }] of limbs.entries()) {
      const next = climb ? footing(stood[i] ?? NaN, stood[1 - i] ?? NaN, feet, rung, Number.isFinite(this.pitch) ? this.pitch : STEP_M, down) : NaN;
      if (climb && next !== stood[i]) stands[i] = { at: new THREE.Vector3() };
      stood[i] = next;
      const under = (climb && stands[i]) || null;
      if (under) root.localToWorld(under.at.set(side * 0.11, next - feet + ANKLE.up, ANKLE.back - this.ahead));
      leg.lower.localToWorld(POINT.set(0, -leg.lowerM, 0));
      step.step(seconds, under, POINT);
      if (step.weight === 0) continue;
      reachWith(leg, hips.worldToLocal(SPOT.copy(step.at)), POLE.set(side, 0.2, -0.5), step.weight);
      // Its sole stays level.
      LEVEL.copy(hips.quaternion).multiply(leg.upper.quaternion).multiply(leg.lower.quaternion).invert();
      foot.quaternion.slerp(LEVEL, step.weight);
    }
    if (this.climbing > 0) return;
    stood.fill(NaN);
    this.pitch = Infinity;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.leaveCrowd?.();
    this.skeleton.dispose();
    this.fixed.dispose();
    this.own.dispose();
    this.buffers.leave();
  }
}
