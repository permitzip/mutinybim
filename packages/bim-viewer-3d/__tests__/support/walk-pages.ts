/**
 * Several people's pages in one shared walk, each with the real walk, drive,
 * presence and sync code, and a line to one real hub. Only the drawing of the
 * building is this file's own: plain meshes made from the same solids the
 * viewer draws. It stands in for `ModelViewer3D.shareWalk` and the editor's
 * `WalkLine`, which it follows line by line.
 */
import * as THREE from "three";
import { asElementId, elementsOfKind, type Actor, type Command, type ModelState } from "@permitzip/bim-kernel";
import { openDrive } from "@permitzip/bim-moves";
import { SyncClient, type Presence } from "@permitzip/bim-sync";
import { GameWalkController } from "../../src/game-walk";
import { DEFAULT_ELEVATIONS, elementSolids, partBodySolids, type Solid } from "../../src/native-geometry";
import { WalkPlay } from "../../src/walk-play";
import { WalkTogether } from "../../src/walk-together";

export type Key = "W" | "A" | "S" | "D" | "R" | "F" | "Space" | "T" | "G" | "U" | "J" | "I" | "K" | "O" | "L";
export const FRAME = 1 / 60;

function meshOf(solid: Solid): THREE.Mesh {
  const geometry = solid.mesh ? new THREE.BufferGeometry() : new THREE.BoxGeometry(...solid.size);
  if (solid.mesh) {
    geometry.setAttribute("position", new THREE.BufferAttribute(solid.mesh.positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(solid.mesh.indices, 1));
  }
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.position.set(...solid.center);
  mesh.rotation.y = solid.yaw;
  mesh.userData.elementId = solid.elementId;
  return mesh;
}

export interface PageOptions {
  readonly actor: Actor;
  readonly modelId: string;
  /** Which elements this page draws. Absent: every part. */
  readonly draws?: (id: string) => boolean;
  /** Where the walker stands and looks, scene metres. */
  readonly eye: readonly [number, number, number];
  readonly look: readonly [number, number, number];
  /** The top of the floor, scene metres. */
  readonly floorY?: number;
}

export class Page {
  readonly window = new EventTarget();
  readonly camera = new THREE.PerspectiveCamera();
  readonly walk = new GameWalkController();
  readonly still = new THREE.Group();
  readonly play: WalkPlay;
  readonly client: SyncClient;
  together: WalkTogether | null = null;
  model: ModelState | null = null;
  others = 0;
  sentBytes = 0;
  sentMessages = 0;
  /** This page's own clock, ms. Whoever steps it moves it on. */
  now = 0;
  private readonly floor: THREE.Mesh;
  private readonly down = new Set<Key>();
  private checked: { model: ModelState; id: string; check: ReturnType<typeof openDrive> } | null = null;
  private transport: ((data: string) => void) | null = null;

  constructor(private readonly options: PageOptions) {
    const { eye, look, floorY = 0, actor, modelId } = options;
    this.floor = new THREE.Mesh(new THREE.BoxGeometry(400, 0.1, 400), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    this.floor.position.set(eye[0], floorY - 0.05, eye[2]);
    this.floor.updateMatrixWorld(true);
    this.camera.position.set(...eye);
    this.camera.lookAt(...look);
    const element = (id: string) => this.model?.elements[asElementId(id)];
    this.play = new WalkPlay({
      part: (id) => {
        const part = element(id);
        const type = part?.kind === "part" ? this.model?.elements[part.typeId] : undefined;
        return part?.kind === "part" && type?.kind === "part_type" ? { part, definition: type.definition } : null;
      },
      partIds: () => this.parts().map((part) => part.id),
      partIdOf: (hit) => { const id: unknown = hit.object.userData.elementId; return typeof id === "string" ? id : null; },
      solids: (part) => (this.model ? partBodySolids(part, DEFAULT_ELEVATIONS, this.model) : []),
      mesh: ({ solid }) => meshOf(solid),
      hide: (id) => this.still.children.filter((o) => o.visible && o.userData.elementId === id).map((o) => { o.visible = false; return () => { o.visible = true; }; }),
      settled: () => undefined,
      people: () => this.together?.people() ?? [],
      driveCheck: (id) => {
        if (!this.model) return null;
        if (this.checked?.model !== this.model || this.checked.id !== id) this.checked = { model: this.model, id, check: openDrive(this.model, id) };
        return this.checked.check;
      },
      drawnNear: () => this.still.children.filter((o) => o.visible).map((o) => String(o.userData.elementId)),
      nameOf: (id) => { const e = element(id); return e?.kind === "part" ? e.mark : id; },
    });
    this.client = new SyncClient({ send: (data) => { this.sentMessages += 1; this.sentBytes += data.length; this.transport?.(data); }, close: () => undefined }, actor, {
      onView: (view) => this.shows(view),
      onPresence: (id, presence) => this.heard(id, presence),
    }, 60_000, { modelId, meter: null });
  }

  private parts() {
    const { draws } = this.options;
    return this.model ? elementsOfKind(this.model.elements, "part").filter((part) => !draws || draws(part.id)) : [];
  }

  /** The line is up: say hello on it. The same walk goes on, as it does in the editor. */
  connect(send: (data: string) => void): void {
    this.transport = send;
    this.client.opened();
  }

  /** The line is down. The editor clears its roster and nothing of the walk. */
  disconnect(): void {
    this.transport = null;
    this.client.closed();
  }

  /** `ModelViewer3D.setAuthored`, as far as a walk sees it. */
  private shows(model: ModelState): void {
    if (this.model === model) return;
    const first = this.model === null;
    this.model = model;
    this.still.clear();
    for (const part of this.parts()) for (const solid of elementSolids(part, DEFAULT_ELEVATIONS, model)) this.still.add(meshOf(solid));
    this.still.updateMatrixWorld(true);
    if (first) return;
    this.inWindow(() => { this.walk.invalidateColliders(); this.play.redraw(this.walk); });
  }

  /** Everything a page listens to is on its own window. */
  inWindow<T>(act: () => T): T {
    const before = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { value: this.window, configurable: true });
    try { return act(); } finally {
      if (before) Object.defineProperty(globalThis, "window", before);
      else Reflect.deleteProperty(globalThis, "window");
    }
  }

  /** On their feet, sharing the walk (`ModelViewer3D.shareWalk` and `WalkLine.shareWalk`). */
  start(): void {
    this.inWindow(() => this.walk.start(this.camera, null, () => [this.still, this.floor]));
    this.together = new WalkTogether(new THREE.Scene(),
      (walk) => this.client.publishPresence(walk ? { kind: "idle", walk } : { kind: "idle" }),
      (n) => { this.others = n; }, undefined, undefined, undefined, undefined,
      () => this.play.driveStates(), (states, from) => this.play.hear(states, from), this.play);
  }

  /** `WalkLine.heard` and `ModelViewer3D.updateWalker`. */
  private heard(id: string, presence: Presence | null): void {
    if (!this.together) return;
    const pose = presence?.activity.kind === "idle" ? presence.activity.walk : undefined;
    if (!presence || !pose) return this.together.receive(id, null, this.now);
    const { actor } = presence;
    if (actor.id !== this.options.actor.id && actor.kind === "human") this.together.receive(id, { ...actor, pose }, this.now);
  }

  hold(...keys: readonly Key[]): void {
    this.inWindow(() => {
      for (const key of [...this.down]) if (!keys.includes(key)) { this.down.delete(key); this.key("keyup", key); }
      for (const key of keys) if (!this.down.has(key)) { this.down.add(key); this.key("keydown", key); }
    });
  }

  private key(type: "keydown" | "keyup", key: Key): void {
    const code = key === "Space" ? key : `Key${key}`;
    this.window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, key }));
  }

  /** Press E. */
  use(): void {
    this.inWindow(() => this.play.use(this.walk, this.camera));
  }

  /** One frame, in the order the viewer's own has it: the walk, what is used in it, then the others. */
  frame(now: number, seconds = FRAME): void {
    this.now = now;
    this.inWindow(() => {
      this.walk.step(seconds);
      this.play.step(seconds, this.walk, this.camera);
      this.together?.step(this.walk, this.camera, seconds, now);
    });
  }

  edit(command: Command): void {
    const done = this.client.submit(command);
    if (!done.ok) throw new Error(done.error.message);
  }

  driving(): boolean {
    return this.play.driving() !== null;
  }

  says(): string | null {
    const at = this.play.current();
    return at ? at.text ?? `${at.action} ${at.name}` : null;
  }

  /** Where this page draws a part someone drove, mm from where it was placed. Null: where the model has it. */
  drawn(id: string): { readonly xMm: number; readonly yMm: number; readonly headingDeg: number } | null {
    const driven = (this.play as unknown as { driven: Map<string, { state: { xMm: number; yMm: number; headingDeg: number } }> }).driven.get(id);
    return driven ? { xMm: driven.state.xMm, yMm: driven.state.yMm, headingDeg: driven.state.headingDeg } : null;
  }

  stop(): void {
    this.inWindow(() => {
      this.together?.dispose();
      this.together = null;
      this.play.stop();
      this.walk.stop();
    });
    this.client.dispose();
  }
}
