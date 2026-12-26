import * as THREE from "three";
import type { OBB } from "three/examples/jsm/math/OBB.js";
import { DEFAULT_DRIVE_FORWARD_DEG, DRIVE_START, driveFollowers, driveHeading, driverEyeMm, driverFootMm, driveSeat, driveSeatMove, easeDrive, travelDrive, type DrivenGrip, type DriveFloor, type DriveFollowers, type DriveInput, type DrivePose, type DriveState, type DriveTravel, type PartDrive, type PartInstance, type PartTypeDefinition, type ResolvedBody } from "@permitzip/bim-kernel";
import type { HandHold, Held } from "./walk-grip";
import { handGrip, METRES } from "./walk-hold";
import type { DriveCheck, DriveStop } from "./walk-guard";
import { comesToTouch, looksAlong, reachOf, type Feet } from "./walk-people";

const MM = 0.001;
/** A driven part rolls up or down this much at once: a threshold, a ramp's start. More is a kerb or an edge. */
const STEP_M = 0.2;
/** How close to the floor a body is tested. Lower than this it rolls over things. */
const LOW_M = 0.12;
/** Bodies drawn this close to something may touch it. */
const TOUCH_M = 0.02;
/** A floor that rises less than this from its back to its front is level. */
const LEVEL_M = 0.001;
const LEVEL_RATE = 14;
/** How fast it closes on where someone else has it: the rate their own figure is drawn at (walk-together.ts). */
const FOLLOW_RATE = 16;
/** Further off than this it is put there, as a walker is. A fast part may cover more between two messages. */
const JUMP_M = 4;
const JUMP_SECONDS = 0.25;
const DOWN = new THREE.Vector3(0, -1, 0);
const RAY = new THREE.Raycaster();
const FROM = new THREE.Vector3();
const TO = new THREE.Vector3();
const ALONG = new THREE.Vector3();
const TO_LOCAL = new THREE.Matrix4();
const ALONG_BODY = new THREE.Matrix4();
const IN_METRES = new THREE.Vector3(1 / MM, 1 / MM, 1 / MM);

/** `share` of one tested move. The kernel steps along the chord of a curve, so part of it is a shorter chord. */
function partWay(from: DrivePose, to: DrivePose, share: number): DrivePose {
  const [x, y, turn] = [to.xMm - from.xMm, to.yMm - from.yMm, THREE.MathUtils.degToRad(to.headingDeg - from.headingDeg)];
  const long = turn === 0 ? share : Math.sin((share * turn) / 2) / Math.sin(turn / 2);
  const back = ((share - 1) * turn) / 2;
  return {
    xMm: from.xMm + long * (x * Math.cos(back) - y * Math.sin(back)),
    yMm: from.yMm + long * (x * Math.sin(back) + y * Math.cos(back)),
    headingDeg: from.headingDeg + share * (to.headingDeg - from.headingDeg),
  };
}

/** A driven part's bodies as the scene has them where the part was placed. */
export interface DrivenBodies {
  readonly definition: PartTypeDefinition;
  /** The bodies where they are posed now, in the part's own frame. */
  readonly posed: readonly Pick<ResolvedBody, "id" | "transform">[];
  /** The part's own frame, millimetres, to the scene. Null when nothing of it is drawn. */
  readonly partToScene: THREE.Matrix4 | null;
  /** One box for each body as it is posed now, in scene axes turned by `sceneToFrame`, without those in `skip`. */
  boxes(sceneToFrame: THREE.Matrix4, skip?: ReadonlySet<string>): THREE.Box3[];
  /** Each body as a box that turns with it, as it is posed now or as `values` would pose it: always the same bodies in the same order. Null when they can't. */
  solid(sceneToFrame: THREE.Matrix4, values?: PartInstance["values"]): readonly OBB[] | null;
}

/** The bodies that move on joints from the one the driver sits in, such as a boom and its load. */
function reachingOut({ model }: PartTypeDefinition, { seatBody }: PartDrive): ReadonlySet<string> {
  const out = new Set<string>();
  if (seatBody === undefined || model?.schema !== 3) return out;
  // A set grows while it is read, so what hangs from these is found too.
  const from = new Set([seatBody]);
  for (const body of from) for (const { kind, parent, child } of model.joints) if (parent === body && (kind !== "fixed" || out.has(body))) out.add(child), from.add(child);
  return out;
}

/** Another part someone drives or left in this walk. */
export interface OtherDriven {
  /** Its middle at floor level, in the scene. */
  readonly middle: THREE.Vector3;
  readonly meshes: ReadonlySet<THREE.Object3D>;
  /** Someone else is at the wheel. */
  readonly aboard: boolean;
}

/**
 * One part someone has driven in this walk: where it is, what it would run
 * into, and the move that carries its drawing there. The motion itself is the
 * kernel's `stepDrive`.
 *
 * Its frame has x ahead, y up and z to the right, in metres, from where the
 * part was placed.
 */
/** A body of a driven part that is in another one someone drove, and how far their middles are apart. */
interface Caught { readonly body: number; readonly mesh: THREE.Object3D; readonly apart: number }

export class DrivenPart {
  state: DriveState = DRIVE_START;
  /** What its driver's last step covered. */
  travel: DriveTravel = { rolledMm: 0, seconds: 0 };
  /** Takes the part's drawing from where it was placed to where it is. */
  readonly carry = new THREE.Matrix4();
  /** What each of the driver's hands holds. The same for as long as it is driven, so a redraw of the model doesn't make them let go. */
  readonly hands: Held;
  /** Each grip with the part's own axes, in metres, carried along by the body that hand is on. */
  private readonly held: { readonly grip: DrivenGrip; readonly frame: THREE.Object3D; readonly placed: THREE.Matrix4 }[] = [];
  private readonly frame = new THREE.Matrix4();
  private readonly unframe = new THREE.Matrix4();
  private readonly here = new THREE.Matrix4();
  private readonly eyeAt = new THREE.Vector3();
  /** How high above the floor it is on the driver's feet are. */
  footUp = 0;
  /** How far the seat has turned with the body it is on, counterclockwise. */
  private seatYaw = 0;
  /** What the drive sets by itself as it goes: wheels that turn and steer. */
  readonly followers: DriveFollowers | null;
  private boxes: THREE.Box3[] = [];
  /** The same bodies as people meet them: a boom that has swung round is no wider than it is. */
  private solid: readonly OBB[] = [];
  /** The last place it was found to fit on this frame's way. */
  private last: DrivePose = DRIVE_START;
  private readonly outline = new THREE.Box3();
  /** The outline without a boom and what hangs on it, which reach over ground where nobody means to get on. */
  private readonly standing = new THREE.Box3();
  private back = -0.5;
  private front = 0.5;
  /** Floor heights under it, front and back, in its frame. Drawn easing toward them. */
  private readonly floor = { front: 0, back: 0 };
  private readonly drawn = { front: 0, back: 0 };
  /** It was placed over nothing, so it stays level. */
  private floating = false;
  /** It started inside something: it may move until it is clear. */
  private wedged = false;
  /** Feet of the other walkers, in the scene. It stops short of a person, so nobody ends up inside it. */
  people: readonly THREE.Vector3[] = [];
  /**
   * The other driven parts near it. Each driver sees the other a moment late, so two that meet end up some way into
   * each other. One it is already into may be left, and only that: it is no wall, and it may not go further in.
   */
  others: readonly OtherDriven[] = [];
  /** An exact check of a step, on top of the look around. Null: none. */
  guard: { step(from: DrivePose, to: DrivePose, upMm: number): DriveStop | null; /** Something was put where it is. */ inside(at: DrivePose, upMm: number): boolean } | null = null;
  /** What it stands against, until it moves again. */
  against: { readonly found: DriveStop } | { readonly hit: THREE.Intersection } | null = null;
  /** What this step met first, and on the way from where to where. */
  private met: { readonly from: DrivePose; readonly to: DrivePose; readonly by: NonNullable<DrivenPart["against"]> } | null = null;
  /** What the look around met last. */
  struck: THREE.Intersection | undefined;
  /** Those of `others` it was into when this step began. */
  private into: readonly OtherDriven[] = [];

  private constructor(readonly id: string, readonly drive: PartDrive, definition: PartTypeDefinition) {
    this.followers = driveFollowers(definition, drive);
    const hold = (grip: DrivenGrip | undefined): HandHold | null => {
      if (!grip) return null;
      const frame = new THREE.Object3D();
      frame.matrixAutoUpdate = false;
      this.held.push({ grip, frame, placed: new THREE.Matrix4() });
      return { grip: handGrip(grip, METRES), frame, seconds: Infinity };
    };
    this.hands = [hold(drive.grips?.left), hold(drive.grips?.right)];
  }

  /** Null for a part that isn't drawn, or doesn't stand upright. */
  static of(id: string, drive: PartDrive, bodies: DrivenBodies): DrivenPart | null {
    const part = new DrivenPart(id, drive, bodies.definition);
    return part.fit(bodies) ? part : null;
  }

  /** Whether it is still driven by these settings, with the same wheels turning. */
  drivenBy(drive: PartDrive, definition: PartTypeDefinition): boolean {
    return JSON.stringify([drive, driveFollowers(definition, drive)]) === JSON.stringify([this.drive, this.followers]);
  }

  /** Go on from where this part had got to, now that it drives another way. */
  goOnFrom({ state, floor, drawn }: DrivenPart): this {
    if (this.drive.topSpeedMmPerSec === 0) return this;
    this.state = state;
    Object.assign(this.floor, floor);
    Object.assign(this.drawn, drawn);
    this.place(state);
    return this;
  }

  /** Read its place and bodies again: the model was redrawn, or a control moved a body. */
  fit(bodies: DrivenBodies): boolean {
    const { partToScene } = bodies;
    if (!partToScene) return false;
    const forward = THREE.MathUtils.degToRad(this.drive.forwardDeg ?? DEFAULT_DRIVE_FORWARD_DEG);
    const origin = new THREE.Vector3().applyMatrix4(partToScene);
    const up = new THREE.Vector3(0, 0, 1000).applyMatrix4(partToScene).sub(origin);
    if (up.y < 0.99) return false;
    const ahead = new THREE.Vector3(Math.cos(forward) * 1000, Math.sin(forward) * 1000, 0).applyMatrix4(partToScene).sub(origin).setY(0).normalize();
    this.frame.makeBasis(ahead, new THREE.Vector3(0, 1, 0), new THREE.Vector3().crossVectors(ahead, THREE.Object3D.DEFAULT_UP)).setPosition(origin);
    this.unframe.copy(this.frame).invert();
    this.sit(bodies);
    this.boxes = bodies.boxes(this.unframe).filter((box) => !box.isEmpty());
    this.solid = bodies.solid(this.unframe) ?? [];
    const all = this.outline.makeEmpty();
    for (const box of this.boxes) all.union(box);
    if (all.isEmpty()) return false;
    this.standing.makeEmpty();
    for (const box of bodies.boxes(this.unframe, reachingOut(bodies.definition, this.drive))) this.standing.union(box);
    if (this.standing.isEmpty()) this.standing.copy(all);
    const length = all.max.x - all.min.x;
    this.back = all.min.x + 0.2 * length;
    this.front = all.min.x + 0.6 * length;
    this.place(this.state);
    return true;
  }

  /** Put the driver where their seat is with the bodies as they are posed now. */
  sit({ partToScene, posed }: DrivenBodies): void {
    if (!partToScene) return;
    const { drive } = this;
    const forward = THREE.MathUtils.degToRad(drive.forwardDeg ?? DEFAULT_DRIVE_FORWARD_DEG);
    const { x, y, z } = driveSeat(drive, posed);
    const ahead = driveSeat({ ...drive, seat: { ...drive.seat, x: drive.seat.x + Math.cos(forward) * 1000, y: drive.seat.y + Math.sin(forward) * 1000 } }, posed);
    const turned = Math.atan2(ahead.y - y, ahead.x - x) - forward;
    // Nothing turns it unless a joint does: no rounding for a seat that stands still.
    this.seatYaw = drive.seatBody === undefined || Math.hypot(ahead.x - x, ahead.y - y) < 1 ? 0 : Math.atan2(Math.sin(turned), Math.cos(turned));
    this.eyeAt.set(x, y, z + driverEyeMm(drive)).applyMatrix4(partToScene).applyMatrix4(this.unframe);
    this.footUp = driverFootMm(drive, posed) * MM;
    for (const { grip, placed } of this.held) placed.copy(partToScene).multiply(ALONG_BODY.fromArray(driveSeatMove(drive, posed, grip))).scale(IN_METRES);
    this.placeHands();
  }

  private placeHands(): void {
    for (const { frame, placed } of this.held) {
      frame.matrix.multiplyMatrices(this.carry, placed);
      frame.matrixWorldNeedsUpdate = true;
    }
  }

  /** Take stock of what is around it before the first move. */
  start(near: (radius: number) => THREE.Object3D[]): void {
    this.state = { ...this.state, speedMmPerSec: 0 };
    this.against = null;
    this.lookRound(near);
  }

  /** What is around it changed while it was driven. It keeps its speed. */
  lookRound(near: (radius: number) => THREE.Object3D[]): void {
    const around = near(this.reach());
    this.floating = !this.floorUnder(this.state, around);
    // What can't move can't get clear either, so what it touches is asked each time a control moves it (`touches`).
    this.wedged = this.drive.topSpeedMmPerSec !== 0 && this.stuckAt(this.state, around);
    if (this.drive.topSpeedMmPerSec !== 0) this.settleFloor(this.state, around);
  }

  /** How far from its middle anything it could touch in one step can be. */
  reach(): number {
    let far = 0;
    for (const { min, max } of this.boxes) far = Math.max(far, Math.hypot(Math.max(-min.x, max.x), Math.max(-min.z, max.z)));
    return far + 0.5 + this.drive.topSpeedMmPerSec * MM * 0.1;
  }

  /** The driver's eyes in the scene. */
  eye(into: THREE.Vector3): THREE.Vector3 {
    return into.copy(this.eyeAt).applyMatrix4(this.here);
  }

  /** The height of its top, in the scene. */
  topM(): number {
    return TO.set(0, this.outline.max.y, 0).applyMatrix4(this.here).y;
  }

  /** The way the driver's seat faces, as a camera's yaw. */
  yaw(): number {
    const [x = 0, , z = 0] = this.here.elements;
    return Math.atan2(-x, -z) + this.seatYaw;
  }

  /** Its middle at floor level, in the scene. */
  middle(into: THREE.Vector3): THREE.Vector3 {
    return into.set(0, 0, 0).applyMatrix4(this.here);
  }

  /** How far along a look the outline of what stands there is, windows and open sides included. Null when it is not looked at. */
  lookedAt(ray: THREE.Ray): number | null {
    const local = ray.clone().applyMatrix4(TO_LOCAL.copy(this.here).invert());
    if (this.standing.containsPoint(local.origin)) return 0;
    const at = local.intersectBox(this.standing, FROM);
    return at ? at.distanceTo(local.origin) : null;
  }

  /** Where someone who drives it standing has their feet, in the scene. */
  footing(into: THREE.Vector3): THREE.Vector3 {
    return into.set(this.eyeAt.x, this.footUp, this.eyeAt.z).applyMatrix4(this.here);
  }

  /** Places beside it and `up` above its floor where a person could stand, nearest the seat first. */
  *beside(clearM: number, up = 0): Generator<THREE.Vector3> {
    const all = this.outline;
    const left = all.min.z - clearM;
    const right = all.max.z + clearM;
    const spots = [[this.eyeAt.x, left], [this.eyeAt.x, right], [this.back, left], [this.back, right], [this.front, left], [this.front, right], [all.min.x - clearM, 0], [all.max.x + clearM, 0]] as const;
    for (const [x, z] of spots) yield new THREE.Vector3(x, up, z).applyMatrix4(this.here);
  }

  /** Move for one frame. True when it went anywhere or is still settling on the floor. `near` reads what is around its middle. */
  step(input: DriveInput, seconds: number, near: (radius: number) => THREE.Object3D[]): boolean {
    const before = this.state;
    if (this.drive.topSpeedMmPerSec === 0) return false;
    this.travel = { rolledMm: 0, seconds };
    const idle = before.speedMmPerSec === 0 && input.throttle === 0 && input.steer === 0;
    if (!idle) {
      const all = near(this.reach());
      this.into = this.others.filter(({ meshes }) => !this.clearAt(before, all.filter((o) => meshes.has(o))));
      const around = this.into.length > 0 ? all.filter((o) => !this.into.some(({ meshes }) => meshes.has(o))) : all;
      this.last = before;
      this.met = null;
      ({ state: this.state, travel: this.travel } = travelDrive(this.drive, before, input, seconds, (pose) => this.fits(pose, around)));
      this.closeUp(before, around);
      if (this.state !== before) this.settleFloor(this.state, around);
    }
    const settling = this.level(1 - Math.exp(-seconds * LEVEL_RATE));
    if (this.state === before && !settling) return false;
    this.place(this.state);
    return true;
  }

  /** Something was in the way: roll the last of the step, up to where it was found, and remember what it is. */
  private closeUp(before: DriveState, around: THREE.Object3D[]): void {
    const { met } = this;
    if (this.state.speedMmPerSec !== 0 || (!met && this.state !== before)) this.against = null;
    if (!met || this.state.speedMmPerSec !== 0) return;
    this.against = met.by;
    if (!("found" in met.by) || met.by.found.share === 0 || met.from !== this.last) return;
    const to = partWay(met.from, met.to, met.by.found.share);
    if (!this.fits(to, around)) return;
    this.state = { ...to, speedMmPerSec: 0 };
    const [x, y, along] = [to.xMm - met.from.xMm, to.yMm - met.from.yMm, THREE.MathUtils.degToRad(met.from.headingDeg)];
    this.travel = { ...this.travel, rolledMm: this.travel.rolledMm + Math.sign(x * Math.cos(along) + y * Math.sin(along)) * Math.hypot(x, y) };
  }

  /** A redraw or a control changed the geometry while stopped. Retry the rejected step without moving. */
  recheckStop(near: (radius: number) => THREE.Object3D[]): void {
    const { against, met } = this;
    if (!against) return;
    this.against = null;
    if (!met || !this.guard) return;
    if ("found" in against) {
      const found = this.guarded(met.to, met.from);
      if (found && found.obstacleId === against.found.obstacleId && found.piece === against.found.piece && found.share === against.found.share) {
        this.against = { found };
      }
    } else if (!this.clearAt(met.to, near(this.reach())) && this.struck) {
      this.against = { hit: this.struck };
    }
  }

  /** The floor under it, to tell others. */
  floorNow(): DriveFloor {
    return { backMm: this.floor.back / MM, frontMm: this.floor.front / MM };
  }

  /**
   * Go toward where someone else drives it; at once when it is `first` heard
   * of. True while it is still on its way. It stands on the floor its driver
   * has under it, so nothing is looked up here.
   */
  follow(to: DrivePose, { backMm, frontMm }: DriveFloor, seconds: number, first: boolean): boolean {
    const { state } = this;
    if (this.drive.topSpeedMmPerSec === 0) return false;
    const gap = Math.hypot(to.xMm - state.xMm, to.yMm - state.yMm) * MM;
    const jump = first || gap > JUMP_M + this.drive.topSpeedMmPerSec * MM * JUMP_SECONDS;
    const moved = first || gap > 0 || to.headingDeg !== state.headingDeg;
    if (moved) this.state = easeDrive(state, to, jump ? 1 : 1 - Math.exp(-seconds * FOLLOW_RATE));
    this.floor.back = backMm * MM;
    this.floor.front = frontMm * MM;
    const settling = this.level(jump ? 1 : 1 - Math.exp(-seconds * LEVEL_RATE));
    if (!moved && !settling) return false;
    this.place(this.state);
    return true;
  }

  /** Draw it `share` of the way nearer to level with the floor under it. False once it is. */
  private level(share: number): boolean {
    let settling = false;
    for (const end of ["front", "back"] as const) {
      const off = this.floor[end] - this.drawn[end];
      if (off === 0) continue;
      settling = true;
      this.drawn[end] = Math.abs(off) < 1e-4 ? this.floor[end] : this.drawn[end] + off * share;
    }
    return settling;
  }

  /** What each of its bodies touches as it is posed now, and where: always the same bodies in the same order. */
  touches(near: (radius: number) => THREE.Object3D[]): readonly ReadonlyMap<THREE.Object3D, THREE.Intersection>[] {
    const around = near(this.reach());
    return this.boxes.map((box) => new Map(!this.boxMeets(this.state, box, around) ? [] : around.flatMap((one) => (this.boxMeets(this.state, box, [one]) && this.struck ? [[one, this.struck] as const] : []))));
  }

  /** Whether it fits where it is, with its bodies as they are posed now. */
  fitsHere(near: (radius: number) => THREE.Object3D[], caught: readonly Caught[] = []): boolean {
    if (this.wedged) return true;
    const all = near(this.reach());
    if (caught.length === 0) return this.clearAt(this.state, all);
    const others = new Set(this.others.flatMap(({ meshes }) => [...meshes]));
    if (!this.clearAt(this.state, all.filter((o) => !others.has(o)))) return false;
    const theirs = all.filter((o) => others.has(o));
    // A body may come out of what it was in, and no other body may go in.
    return this.boxes.every((box, i) => {
      const was = caught.filter(({ body }) => body === i);
      return was.length > 0 ? was.every(({ mesh, apart }) => this.apart(box, mesh) >= apart - 1e-6) : !this.boxMeets(this.state, box, theirs);
    });
  }

  /**
   * Its bodies that are in one of `others` where it stands. Each driver sees the other a moment late, so two loads that
   * meet end up a little way into each other, and a control may only take them apart again.
   */
  caughtIn(near: (radius: number) => THREE.Object3D[]): readonly Caught[] {
    if (this.others.length === 0) return [];
    const all = near(this.reach());
    return this.others.flatMap(({ meshes }) => {
      const theirs = all.filter((o) => meshes.has(o));
      return this.boxes.flatMap((box, body) => (this.boxMeets(this.state, box, theirs) && this.struck ? [{ body, mesh: this.struck.object, apart: this.apart(box, this.struck.object) }] : []));
    });
  }

  /** How far a body's middle is from the middle of what it is in, metres. */
  private apart(box: THREE.Box3, mesh: THREE.Object3D): number {
    const mine = box.getCenter(new THREE.Vector3()).applyMatrix4(this.here);
    return mine.distanceTo(new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3()));
  }

  /** Whether it goes further into another driven part it is in already. */
  private furtherInto(pose: DrivePose): boolean {
    return this.into.some(({ middle }) => {
      const at = this.local(middle);
      const from = (p: DrivePose) => Math.hypot(at.x - p.xMm * MM, at.z + p.yMm * MM);
      return from(pose) < from(this.last);
    });
  }

  private fits(pose: DrivePose, near: THREE.Object3D[]): boolean {
    if (this.furtherInto(pose)) return false;
    if (!this.floating && !this.floorUnder(pose, near)) return false;
    // Asked first: it finds the touch itself, and the look around only what is already a little way in.
    const found = this.wedged ? null : this.guarded(pose);
    if (found) this.met ??= { from: this.last, to: pose, by: { found } };
    if (found) return false;
    const clear = this.wedged ? !this.stuckAt(pose, near) : this.clearAt(pose, near);
    if (clear) this.wedged = false;
    if (!clear && !this.wedged && this.struck) this.met ??= { from: this.last, to: pose, by: { hit: this.struck } };
    if (!(clear || this.wedged) || this.runsInto(pose)) return false;
    this.last = pose;
    return true;
  }

  /** How high it stands, millimetres. On a slope it leans, and the check is only for a level part: null. */
  private levelMm(): number | null {
    const { front, back } = this.floor;
    return Math.abs(front - back) > LEVEL_M ? null : Math.round(((front + back) / 2 / MM) * 100) / 100;
  }

  private guarded(pose: DrivePose, from: DrivePose = this.last): DriveStop | null {
    const up = this.levelMm();
    return !this.guard || up === null ? null : this.guard.step(from, pose, up);
  }

  /** What it would go into where it stands while a control takes its joints from one set of values to another. */
  worksInto(check: DriveCheck, from: PartInstance["values"], to: PartInstance["values"], nearIds: Iterable<string>): DriveStop | null {
    const up = this.levelMm();
    return up === null ? null : check.work?.(this.state, from, to, up, nearIds) ?? null;
  }

  /** Whether something stands in it at `pose`, by the look around or, for a thin thing that passes between its rays, by the exact check. */
  private stuckAt(pose: DrivePose, near: THREE.Object3D[]): boolean {
    const up = this.levelMm() ?? Math.round(((this.floor.front + this.floor.back) / 2 / MM) * 100) / 100;
    return !this.clearAt(pose, near) || (this.guard?.inside(pose, up) ?? false);
  }

  /** Whether anyone is in the way from the last place it fitted to `pose`. The end of a long boom goes far in a small turn. */
  private runsInto(pose: DrivePose): boolean {
    if (this.people.length === 0) return false;
    const { last } = this;
    const [x, y, turn] = [pose.xMm - last.xMm, pose.yMm - last.yMm, driveHeading(pose.headingDeg - last.headingDeg)];
    const looks = looksAlong(Math.hypot(x, y) * MM + THREE.MathUtils.degToRad(Math.abs(turn)) * reachOf(this.solid));
    for (let i = 1; i < looks; i++) {
      const share = i / looks;
      if (this.meetsAnyone({ xMm: last.xMm + x * share, yMm: last.yMm + y * share, headingDeg: last.headingDeg + turn * share })) return true;
    }
    return this.meetsAnyone(pose);
  }

  private meetsAnyone(pose: DrivePose): boolean {
    return this.people.some((feet) => {
      const local = this.local(feet);
      return comesToTouch(this.solid, this.fromPose(this.state, local), this.solid, this.fromPose(pose, local));
    });
  }


  private local(feet: THREE.Vector3): THREE.Vector3 {
    return TO.copy(feet).applyMatrix4(this.unframe);
  }

  /** A point of its frame as the part has it at `pose`, up from the floor under it there. */
  private fromPose(pose: DrivePose, { x: atX, y, z: atZ }: THREE.Vector3): Feet {
    const turn = THREE.MathUtils.degToRad(pose.headingDeg);
    const [dx, dz] = [atX - pose.xMm * MM, atZ + pose.yMm * MM];
    const x = dx * Math.cos(turn) - dz * Math.sin(turn);
    return { x, y: y - this.heightAt(this.floor, x), z: dx * Math.sin(turn) + dz * Math.cos(turn) };
  }

  /** A point in its frame, at `pose` and `up` above the floor there, in the scene. */
  private at(pose: DrivePose, x: number, up: number, z: number, into: THREE.Vector3): THREE.Vector3 {
    const turn = THREE.MathUtils.degToRad(pose.headingDeg);
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    return into.set(pose.xMm * MM + x * cos + z * sin, this.heightAt(this.floor, x) + up, -pose.yMm * MM - x * sin + z * cos).applyMatrix4(this.frame);
  }

  private heightAt(ends: { readonly front: number; readonly back: number }, x: number): number {
    return ends.back + ((ends.front - ends.back) * (x - this.back)) / (this.front - this.back);
  }

  private floorAt(pose: DrivePose, x: number, z: number, near: THREE.Object3D[]): number | null {
    RAY.set(this.at(pose, x, STEP_M, z, FROM), DOWN);
    RAY.near = 0;
    RAY.far = 2 * STEP_M;
    // What someone else is driving is no floor: it would lift this onto their forks.
    const hit = RAY.intersectObjects(near, false).find(({ object }) => !this.others.some(({ aboard, meshes }) => aboard && meshes.has(object)));
    return hit ? hit.point.applyMatrix4(this.unframe).y : null;
  }

  private floorUnder(pose: DrivePose, near: THREE.Object3D[]): boolean {
    return this.floorAt(pose, this.front, 0, near) !== null && this.floorAt(pose, this.back, 0, near) !== null;
  }

  private settleFloor(pose: DrivePose, near: THREE.Object3D[]): void {
    if (this.floating) return;
    const front = this.floorAt(pose, this.front, 0, near);
    const back = this.floorAt(pose, this.back, 0, near);
    if (front !== null) this.floor.front = front;
    if (back !== null) this.floor.back = back;
  }

  /** Rays round the edge of each body, and across it, low, middle and high. */
  private clearAt(pose: DrivePose, near: THREE.Object3D[]): boolean {
    return near.length === 0 || !this.boxes.some((box) => this.boxMeets(pose, box, near));
  }

  private boxMeets(pose: DrivePose, { min, max }: THREE.Box3, near: THREE.Object3D[]): boolean {
    if (near.length === 0) return false;
    const low = Math.max(min.y + TOUCH_M, LOW_M);
    const high = max.y - TOUCH_M;
    if (high < low) return false;
    const heights = high - low < 0.3 ? [(low + high) / 2] : [low, (low + high) / 2, high];
    const [x0, x1, z0, z1] = [min.x + TOUCH_M, max.x - TOUCH_M, min.z + TOUCH_M, max.z - TOUCH_M];
    return heights.some((up) => this.meets(pose, x0, z0, x1, z0, up, near) || this.meets(pose, x1, z0, x1, z1, up, near) || this.meets(pose, x1, z1, x0, z1, up, near)
      || this.meets(pose, x0, z1, x0, z0, up, near) || this.meets(pose, x0, z0, x1, z1, up, near));
  }

  private meets(pose: DrivePose, xa: number, za: number, xb: number, zb: number, up: number, near: THREE.Object3D[]): boolean {
    this.at(pose, xa, up, za, FROM);
    ALONG.subVectors(this.at(pose, xb, up, zb, TO), FROM);
    const far = ALONG.length();
    if (far < 1e-6) return false;
    RAY.set(FROM, ALONG.divideScalar(far));
    RAY.near = 0;
    RAY.far = far;
    this.struck = RAY.intersectObjects(near, false)[0];
    return this.struck !== undefined;
  }

  private place(pose: DrivePose): void {
    const pitch = Math.atan2(this.drawn.front - this.drawn.back, this.front - this.back);
    this.here.makeRotationFromEuler(new THREE.Euler(0, THREE.MathUtils.degToRad(pose.headingDeg), pitch, "YXZ"))
      .setPosition(pose.xMm * MM, this.heightAt(this.drawn, 0), -pose.yMm * MM).premultiply(this.frame);
    this.carry.multiplyMatrices(this.here, this.unframe);
    this.placeHands();
  }
}
