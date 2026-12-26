import * as THREE from "three";
import { MAX_WALK_HISTORY, MAX_WALK_STATES, WALKER_GONE_MS, type WalkInteraction, type WalkHistoryPage, type WalkPoint, type WalkRoundMessage, type WalkState } from "@permitzip/bim-sync";
import { heardFrom, type Heard, type HearingRange, type Point3, type SoundListener } from "@permitzip/bim-kernel";
import { MM, sceneToKernel } from "./coords";
import { walkerAccent } from "./walk-colors";
import type { GameWalkController } from "./game-walk";
import type { Wardrobe } from "./walk-avatars";
import type { Figure } from "./walk-figure";
import type { WalkPerson } from "./walk-play";
import { PersonFigure } from "./walk-person";

export type { WalkInteraction };
export type WalkPose = Omit<NonNullable<ReturnType<GameWalkController["pose"]>>, "stance"> & {
  readonly stance?: "crouch" | "air" | undefined;
  readonly action?: WalkInteraction | undefined;
  readonly states?: WalkState[] | undefined;
  readonly orderedWalk?: true | undefined;
  readonly history?: WalkInteraction[] | undefined;
  readonly historyPage?: WalkHistoryPage | undefined;
  readonly historyRequest?: true | undefined;
  /** A spot this person points at, sent once. */
  readonly point?: WalkPoint | undefined;
  /** What they say of the round everyone is in (walk-game.ts). */
  readonly round?: WalkRoundMessage | undefined;
  /** The part type this person wears, by id (walk-avatars.ts). Absent, or not in this model: the default person. */
  readonly avatar?: string | undefined;
};
/** `picture` is a profile picture the host already holds, for the face of a person who wears no avatar. */
export type Walker = { id: string; name: string; pose: WalkPose; picture?: CanvasImageSource | undefined; /** They came in by a guest link. */ guest?: boolean | undefined };

/** A name on a dark plate, in its person's color. */
export function nameTag(name: string, accent: THREE.Color) {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const font = "600 40px system-ui, sans-serif";
  ctx.font = font;
  canvas.width = Math.min(560, Math.ceil(ctx.measureText(name).width) + 82);
  canvas.height = 80;
  ctx.font = font;
  ctx.fillStyle = "rgba(13,23,37,0.92)";
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, 80, 36);
  ctx.fill();
  ctx.fillStyle = accent.getStyle();
  ctx.beginPath();
  ctx.arc(32, 40, 11, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.textBaseline = "middle";
  ctx.fillText(name, 56, 39, canvas.width - 80);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false, toneMapped: false }));
  tag.raycast = () => {};
  return { sprite: tag, aspect: canvas.width / canvas.height };
}

/** Who sent something: which connection, and the name people know them by. */
export interface WalkSender {
  readonly connection: string;
  readonly name: string;
}

/** Parts driven in a shared walk (walk-play.ts): what this walker says of theirs, and what others do. */
export interface SharedDriving {
  /** The part this walker drives, or drove last. The same until they drive again. */
  said(): WalkState | undefined;
  /** They stopped walking or went quiet: what they drove stays where it is. */
  left(connection: string): void;
  /** Where the eyes of someone at the wheel are, and the height of the top of what they drive, as it is drawn. */
  seatOf(connection: string): { readonly eyes: THREE.Vector3; readonly topM: number; /** They drive it on their feet. */ readonly standing: boolean } | null;
}

const MAX_UNSAID = 8;
/** Wait at most three seconds for initial complete journals. Long/incomplete
 * greetings may fall back; ordinary Walk controls never wait indefinitely. */
export const WALK_HISTORY_WAIT_MS = 3000;
const legacyAction = ({ order: _order, ...action }: WalkInteraction): WalkInteraction => action;
const legacyState = ({ ordered: _ordered, ...state }: WalkState): WalkState => state;

/** The round of a game everyone in the walk is in: what others say of it, and who left. */
export interface SharedRounds {
  heard(connection: string, message: WalkRoundMessage): void;
  left(connection: string): void;
}

/** Someone else in the walk: the feet they last said they have, in the scene, and how they are drawn. */
export interface OtherWalker {
  readonly connection: string;
  readonly feet: { readonly x: number; readonly y: number; readonly z: number };
  readonly root: THREE.Object3D;
}

/** A type that couldn't be drawn yet (its shapes are still loading) is tried again this often. */
const DRESS_AGAIN_SECONDS = 1;

/** Someone else in the walk, in what they wear. Local forward is -Z, just like the walk camera. A frame costs one matrix per body of it. */
export function avatar(person: Walker, now: number, wardrobe?: Wardrobe) {
  const color = walkerAccent(person.id);
  const root = new THREE.Group();
  root.name = "Walk together";
  let wears = wardrobe?.wearable(person.pose.avatar) ?? null;
  let undrawn = false;
  let sinceDressed = 0;
  const dress = (): Figure => {
    const body = (wears && wardrobe?.figure(wears)) || null;
    undrawn = wears !== null && body === null;
    sinceDressed = 0;
    return body ?? new PersonFigure({ name: person.name, color, picture: person.picture });
  };
  let figure = dress();
  root.add(figure.root);
  const tag = nameTag(person.name, color);
  if (tag) root.add(tag.sprite);
  root.position.copy(person.pose);
  root.rotation.y = person.pose.yaw;
  let pitch = person.pose.pitch;
  let eye = person.pose.eyeHeight;
  let elapsed = Infinity;
  let hold = 0;
  let aboard = false;
  // How far they still are from the seat they are getting onto.
  const aside = new THREE.Vector3();
  const seat = new THREE.Vector3();
  return {
    target: person.pose,
    seen: now,
    root,
    reach(kind: WalkInteraction["kind"]) {
      elapsed = 0;
      hold = kind === "door" ? .60 : .32;
    },
    step(dt: number, camera: THREE.Camera, driver: ReturnType<SharedDriving["seatOf"]> = null) {
      const p = this.target;
      sinceDressed += dt;
      const wanted = wardrobe?.wearable(p.avatar) ?? null;
      if (wanted !== wears || (undrawn && sinceDressed >= DRESS_AGAIN_SECONDS)) {
        wears = wanted;
        const next = dress();
        figure.dispose();
        figure = next;
        root.add(figure.root);
      }
      const alpha = 1 - Math.exp(-16 * dt);
      let stride = 0;
      if (driver) {
        // They ride with the part as it is drawn, so neither slides about on the other.
        seat.set(driver.eyes.x, driver.eyes.y - eye, driver.eyes.z);
        if (!aboard) aside.subVectors(root.position, seat);
        if (aside.length() > 4) aside.set(0, 0, 0);
        root.position.addVectors(seat, aside.multiplyScalar(1 - alpha));
      } else {
        const snap = root.position.distanceTo(p) > 4;
        if (!snap) stride = Math.hypot(p.x - root.position.x, p.z - root.position.z) * alpha;
        root.position.lerp(p, snap ? 1 : alpha);
      }
      aboard = driver !== null;
      const turn = p.yaw - root.rotation.y;
      root.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * alpha;
      pitch += (p.pitch - pitch) * alpha;
      eye += (p.eyeHeight - eye) * alpha;
      // The pose stream carries aim, not a hand target. Blend the reach into
      // the stride without sending extra samples or moving the walker.
      elapsed += dt;
      const reach = elapsed >= hold + .33 ? 0 : THREE.MathUtils.smoothstep(elapsed, 0, .26)
        * (1 - THREE.MathUtils.smoothstep(elapsed, hold, hold + .33));
      figure.step({ seconds: dt, movedM: stride, pitch, eyeHeightM: eye, crouched: p.stance === "crouch", airborne: p.stance === "air", seated: driver?.standing === false, reach });
      const distance = root.position.distanceTo(camera.position);
      // Never fill the screen when two people drop at exactly the same spot.
      root.visible = Math.hypot(root.position.x - camera.position.x, root.position.z - camera.position.z) > .48 || distance > 2.3;
      if (tag) {
        const h = THREE.MathUtils.clamp(distance * .032, .12, .68);
        // Over the roof of what they drive, where it can be read.
        tag.sprite.position.y = Math.max(figure.topM, driver ? driver.topM - root.position.y : 0) + .2 + h * .6;
        tag.sprite.scale.set(h * tag.aspect, h, 1);
      }
    },
    dispose() {
      root.removeFromParent();
      figure.dispose();
      tag?.sprite.material.map?.dispose();
      tag?.sprite.material.dispose();
    },
  };
}

const headOf = (pose: WalkPose): Point3 => ({ ...sceneToKernel(pose), z: (pose.y + pose.eyeHeight) / MM });
/** A walker as someone who listens, in the model. */
export const listenerOf = (pose: WalkPose): SoundListener => ({ at: headOf(pose), facing: { x: -Math.sin(pose.yaw), y: Math.cos(pose.yaw) } });

/** Session-only objects live outside all authored/pick/collision roots. */
export class WalkTogether {
  private readonly peers = new Map<string, ReturnType<typeof avatar>>();
  private last: WalkPose | null = null;
  private lastSentSeq = -1;
  private readonly lastReceivedSeq = new Map<string, number>();
  private sent = -Infinity;
  private sampled = -Infinity;
  /** Someone joined since the last pose: the next one says where everything used so far stands. */
  private greet = false;
  private history: readonly WalkInteraction[] = [];
  private historyAt = 0;
  private historySerial = 0;
  private sendingHistory = false;
  private readonly histories = new Map<string, { serial: number; count: number; seen: number; requests: number; ready: boolean; done: boolean; pages: Map<number, readonly WalkInteraction[]> }>();
  private requestedHistory = -Infinity;
  private historyWaitUntil: number | null = null;
  private legacyWalk = false;
  /** Marked state-only greetings can still help an untouched part on fallback. */
  private readonly fallbackStates = new Map<string, { states: readonly WalkState[]; from: WalkSender }>();
  /** The spot to send with the next pose. */
  private point?: WalkPoint;
  private readonly lastPointed = new Map<string, number>();
  private lastDrive: string | undefined;
  private readonly guests = new Set<string>();

  /** Said of a round before this walker had a place. */
  private readonly unsaid: WalkRoundMessage[] = [];
  readonly group = new THREE.Group();

  constructor(
    scene: THREE.Scene,
    private publish: (pose: WalkPose | null) => void,
    private count: (n: number) => void,
    private readAction?: () => WalkInteraction | undefined,
    private receiveAction?: (action: WalkInteraction, pose: WalkPose, connection: string) => void,
    private wardrobe?: Wardrobe,
    private readWorn?: () => string | undefined,
    private readStates?: () => readonly WalkState[],
    private receiveStates?: (states: readonly WalkState[], from: WalkSender) => void,
    private driving?: SharedDriving,
    private receivePoint?: (connection: string, person: Walker, at: WalkPoint) => void,
    private rounds?: SharedRounds,
    private ordered?: { read(): readonly WalkInteraction[]; receive(actions: readonly WalkInteraction[]): void; fallback?(): void; canOrder?(id: string): boolean | undefined },
  ) {
    this.group.visible = false;
    scene.add(this.group);
  }

  receive(connection: string, person: Walker | null, now = performance.now()) {
    const peer = this.peers.get(connection);
    if (!person) {
      if (!peer) return;
      peer.dispose();
      this.peers.delete(connection);
      this.driving?.left(connection);
      this.rounds?.left(connection);
      this.guests.delete(connection);
      this.lastReceivedSeq.delete(connection);
      this.lastPointed.delete(connection);
      this.histories.delete(connection);
      this.fallbackStates.delete(connection);
      this.updateHistoryWait(now);
      this.expireHistory(now);
      this.count(this.peers.size);
      return;
    }
    // Keep only the pose for interpolation. Never relay a peer's action to the next walker.
    const { action, states, point, round, history, historyPage, historyRequest, orderedWalk, ...pose } = person.pose;
    // Absence is the legacy protocol, including a hub that strips the marker.
    // Check this before its greeting/action changes anything.
    if (!orderedWalk) this.fallback();
    this.expireHistory(now);
    if (peer) {
      peer.target = pose;
      peer.seen = now;
    } else {
      const next = avatar({ ...person, pose }, now, this.wardrobe);
      this.group.add(next.root);
      this.peers.set(connection, next);
      if (person.guest) this.guests.add(connection);
      this.count(this.peers.size);
      this.greet = true;
      if (this.ordersHistory()) this.histories.set(connection, {serial: -1, count: 0, seen: now, requests: 0, ready: false, done: false, pages: new Map()});
      this.updateHistoryWait(now);
    }
    if (states) {
      const from = { connection, name: person.name };
      if (this.ordersHistory()) {
        const marked = states.filter((state) => state.ordered && !state.drive && this.ordered?.canOrder?.(state.id) !== false);
        if (marked.length > 0) this.fallbackStates.set(connection, { states: marked, from });
      }
      this.receiveStates?.(states.map((state) => this.ordersHistory() && this.ordered?.canOrder?.(state.id) !== false ? state : legacyState(state)), from);
    }
    if (point && point.seq > (this.lastPointed.get(connection) ?? -1)) {
      this.lastPointed.set(connection, point.seq);
      this.receivePoint?.(connection, person, point);
    }
    if (action) {
      const first = action.seq > (this.lastReceivedSeq.get(connection) ?? -1);
      if (first) {
        this.lastReceivedSeq.set(connection, action.seq);
        this.peers.get(connection)?.reach(action.kind);
      }
      // Ordered actions have their own stable identity in the part journal.
      // Do not discard an older packet (or a conflicting copy) here.
      const ordered = this.ordersHistory() && this.ordered?.canOrder?.(action.id) !== false;
      if (first || (action.order && ordered)) this.receiveAction?.(ordered ? action : legacyAction(action), pose, connection);
    }
    if (historyRequest && this.ordersHistory() && !this.sendingHistory) this.greet = true;
    if (historyPage && history && this.ordersHistory()) this.hearHistory(connection, historyPage, history, now);
    if (round) this.rounds?.heard(connection, round);
  }

  /** Drop queued greeting state when a game starts over. */
  resetHistory(): void { this.history = []; this.historyAt = 0; this.sendingHistory = false; }

  /** Once downgraded, this walk keeps ordinary controls even if pages arrive
   * late or all its old peers leave. Every following pose tells new peers. */
  ordersHistory(): boolean { return !!this.ordered && !this.legacyWalk; }

  /** A game reset is already on its own ordinary transport: never announce
   * capability or restore prior greeting snapshots across that reset. */
  stopOrderedHistory(): void { this.fallback(false); }

  private fallback(useGreetings = true): void {
    if (!this.ordersHistory()) return;
    this.legacyWalk = true;
    this.historyWaitUntil = null;
    this.histories.clear();
    this.resetHistory();
    this.ordered?.fallback?.();
    if (useGreetings) for (const { states, from } of this.fallbackStates.values()) this.receiveStates?.(states.map(legacyState), from);
    this.fallbackStates.clear();
    this.greet = true;
    this.sent = -Infinity;
    if (this.last) {
      const { orderedWalk: _ordered, ...plain } = this.last;
      this.last = plain;
    }
  }

  private updateHistoryWait(now: number): void {
    if (!this.ordersHistory() || [...this.histories.values()].every((h) => h.ready)) this.historyWaitUntil = null;
    else this.historyWaitUntil ??= now + WALK_HISTORY_WAIT_MS;
  }

  private expireHistory(now: number): void {
    if (this.historyWaitUntil !== null && now >= this.historyWaitUntil) this.fallback();
  }

  historyReady(now = performance.now()): boolean {
    this.expireHistory(now);
    return this.historyWaitUntil === null;
  }

  private hearHistory(connection: string, page: WalkHistoryPage, history: readonly WalkInteraction[], now: number): void {
    const h = this.histories.get(connection);
    if (!h || page.serial < h.serial) return;
    if (page.serial > h.serial) {
      h.serial = page.serial;
      h.count = page.count;
      h.pages.clear();
      h.done = false;
    }
    if (h.done || page.count !== h.count || h.pages.has(page.index)) return;
    h.seen = now;
    h.requests = 0;
    h.pages.set(page.index, history);
    if (h.pages.size !== h.count) return;
    const all: WalkInteraction[] = [];
    for (let i = 0; i < h.count; i++) {
      const one = h.pages.get(i);
      if (!one) return;
      all.push(...one);
    }
    h.done = true;
    h.ready = true;
    h.pages.clear();
    this.updateHistoryWait(now);
    this.ordered?.receive(all);
  }

  /** Ask again only when incomplete coverage has made no progress. Neither a
   * request nor an arriving page extends the fixed first-greeting deadline. */
  private needsHistory(now: number): boolean {
    if (!this.ordersHistory() || now - this.requestedHistory < 1000) return false;
    const waiting = [...this.histories.values()].filter((h) => !h.done && h.requests < 3 && now - h.seen >= 1000);
    if (waiting.length === 0) return false;
    for (const h of waiting) h.requests++;
    this.requestedHistory = now;
    return true;
  }

  /** Say something of the round at once, with where this walker was last. */
  say(round: WalkRoundMessage): void {
    if (this.last) this.publish({ ...this.last, round });
    // Whoever misses one asks for all of it.
    else if (this.unsaid.push(round) > MAX_UNSAID) this.unsaid.shift();
  }

  /** Everyone else in the walk. */
  *others(): Generator<OtherWalker> {
    for (const [connection, { target, root }] of this.peers) yield { connection, feet: target, root };
  }

  isGuest(connection: string): boolean {
    return this.guests.has(connection);
  }

  /** Show the others this spot. Goes with the next pose. */
  pointAt(point: WalkPoint): void {
    this.point = point;
  }

  /** Where someone last said they are. */
  poseOf(connection: string): WalkPose | undefined {
    return this.peers.get(connection)?.target;
  }

  /** How this walker (`you`) hears someone else talk. Null when either isn't walking here. */
  hear(connection: string, you: WalkPose | null, range: HearingRange): Heard | null {
    const them = this.poseOf(connection);
    if (!you || !them) return null;
    return heardFrom(listenerOf(you), headOf(them), range);
  }

  step(controller: GameWalkController, camera: THREE.Camera, dt: number, now = performance.now()) {
    this.expireHistory(now);
    // At most 12 updates/s while moving. A stationary person still greets new arrivals.
    if (now - this.sampled >= 1000 / 12) {
      this.sampled = now;
      const at = controller.pose();
      const worn = this.readWorn?.();
      const p: WalkPose | null = at && { ...at, ...(worn !== undefined ? { avatar: worn } : {}), ...(this.ordersHistory() ? { orderedWalk: true as const } : {}) };
      const l = this.last;
      // A new action wakes a stationary walker for one sample only. No heartbeat or replay.
      const pending = p ? this.readAction?.() : undefined;
      const action = pending && pending.seq > this.lastSentSeq ? this.ordersHistory() && this.ordered?.canOrder?.(pending.id) !== false ? pending : legacyAction(pending) : undefined;
      const drive = p ? this.driving?.said() : undefined;
      const driveNow = drive && JSON.stringify(drive);
      const drove = drive !== undefined && driveNow !== this.lastDrive;
      // At the wheel every pose says so, which is what keeps the seat theirs. Getting off is said once.
      const states = drive && (drove || drive.value === 1) ? [drive] : [];
      const greeting = p && this.greet ? this.readStates?.().filter((s) => !states.some((told) => told.id === s.id && told.use === s.use)) ?? [] : [];
      const standing = [...states, ...greeting].slice(0, MAX_WALK_STATES);
      const told = this.ordersHistory() ? standing : standing.map(legacyState);
      if (p && this.greet && this.ordersHistory() && this.ordered && !this.sendingHistory) {
        this.history = this.ordered.read();
        this.historyAt = 0;
        this.historySerial++;
        this.sendingHistory = true;
      }
      const history = p && this.sendingHistory ? this.history.slice(this.historyAt, this.historyAt + MAX_WALK_HISTORY) : undefined;
      const historyPage = history ? { serial: this.historySerial, index: Math.floor(this.historyAt / MAX_WALK_HISTORY), count: Math.max(1, Math.ceil(this.history.length / MAX_WALK_HISTORY)) } : undefined;
      const historyRequest = p && this.needsHistory(now);
      if (p) {
        this.greet = false;
        this.lastDrive = driveNow;
      }
      const { point } = this;
      if (p && (action || drove || point || historyPage || historyRequest || greeting.length > 0 || !l || p.avatar !== l.avatar || p.stance !== l.stance || now - this.sent >= 1000 || Math.hypot(p.x-l.x, p.y-l.y, p.z-l.z, p.eyeHeight-l.eyeHeight) > .002 ||
          Math.abs(p.yaw-l.yaw) + Math.abs(p.pitch-l.pitch) > .002)) {
        this.sent = now;
        this.last = p;
        if (action) this.lastSentSeq = action.seq;
        this.point = undefined;
        this.historyAt += history?.length ?? 0;
        this.publish(action || told.length > 0 || point || historyPage || historyRequest ? { ...p, ...(action ? { action } : {}), ...(told.length > 0 ? { states: told } : {}), ...(point ? { point } : {}), ...(historyPage ? { history, historyPage } : {}), ...(historyRequest ? { historyRequest: true } : {}) } : p);
        if (this.sendingHistory && this.historyAt >= this.history.length) this.resetHistory();
        for (const round of this.unsaid.splice(0)) this.say(round);
      }
    }
    const hadPeers = this.peers.size > 0;
    for (const [id, peer] of this.peers) {
      if (now - peer.seen > WALKER_GONE_MS) this.receive(id, null, now);
      else peer.step(dt, camera, this.driving?.seatOf(id));
    }
    return hadPeers;
  }

  /** The others, where they are drawn. */
  people(): WalkPerson[] {
    return [...this.peers].map(([connection, { root }]) => ({ connection, feet: root.position }));
  }

  dispose() {
    for (const [connection, peer] of this.peers) {
      peer.dispose();
      this.driving?.left(connection);
    }
    this.peers.clear();
    this.lastReceivedSeq.clear();
    this.lastPointed.clear();
    this.histories.clear();
    this.fallbackStates.clear();
    this.resetHistory();
    this.historyWaitUntil = null;
    this.group.removeFromParent();
    this.publish(null);
  }
}
