/**
 * @jest-environment node
 *
 * The crawler crane driven and worked by its keys in a walk, with Moves asked at every step and at every control. Each
 * distance is worked by hand from the drawn sizes, never read back from the code that found it.
 */
import * as THREE from "three";
import { asElementId, DEFAULT_SETTINGS, elementsOfKind, executeCommand, partDefinition, setPartMeshProvider, withUpgradePolicy, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { MeshCache } from "@permitzip/bim-geometry";
import { openDrive } from "@permitzip/bim-moves";
import { showcaseCrawlerCraneSheet } from "../../bim-first-party/src/seed/showcase-crawler-crane";
import { craneLoadMm, craneRadiusMm } from "../../bim-first-party/src/seed/showcase-crawler-crane-part";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { GameWalkController } from "../src/game-walk";
import { DEFAULT_ELEVATIONS, elementSolids, partBodySolids, type Solid } from "../src/native-geometry";
import { WalkPlay } from "../src/walk-play";

beforeAll(async () => {
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
  Object.defineProperty(globalThis, "Element", { value: class {}, configurable: true });
});
const running: (() => void)[] = [];
const stopAll = () => { for (const stop of running.splice(0)) stop(); };
afterEach(stopAll);
afterAll(() => {
  setPartMeshProvider(null);
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "Element");
});

const RAD = Math.PI / 180;
const CRANE = showcaseCrawlerCraneSheet().flatMap((c) => (c.type === "place_part" && c.mark === "CRANE-1" && c.partType ? [c.partType] : []))[0];
type Box = readonly [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];
const boxType = (name: string, [x0, y0, z0, x1, y1, z1]: Box): PartTypeDefinition => partDefinition("Test", {
  typeName: name, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], symbol: [{ kind: "rect", center: [(x0 + x1) / 2, (y0 + y1) / 2], size: [x1 - x0, y1 - y0] }], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "test" },
  geometry: [{ kind: "box", center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], size: [x1 - x0, y1 - y0, z1 - z0] }],
});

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

type Key = "W" | "A" | "S" | "D" | "R" | "F" | "T" | "G" | "U" | "J" | "I" | "K" | "O" | "L" | "Space";
/** The crane at the origin facing +y with someone at its levers, boxes placed round it by their corners, and its joints started where `values` say. */
function yard(things: Readonly<Record<string, Box>>, values: Readonly<Record<string, number>> = {}, guarded = true) {
  stopAll();
  if (!CRANE) throw new Error("CRANE-1 should bring its type");
  let model: ModelState = { modelId: "walk-crane", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = (command: Command) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  };
  run({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  run({ type: "place_part", partId: "crane", typeId: "crane-type", partType: CRANE, levelId: "L1", position: { x: 0, y: 0 }, mark: "CRANE-1", values });
  for (const [mark, box] of Object.entries(things)) run({ type: "place_part", partId: mark.toLowerCase(), typeId: `${mark}-type`, partType: boxType(mark, box), levelId: "L1", position: { x: 0, y: 0 }, mark });

  const still = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(120, 0.1, 120), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  floor.position.y = -0.05;
  for (const part of elementsOfKind(model.elements, "part")) for (const solid of elementSolids(part, DEFAULT_ELEVATIONS, model)) still.add(meshOf(solid));
  const check = guarded ? openDrive(model, "crane") : null;
  const play = new WalkPlay({
    part: (id) => {
      const part = model.elements[asElementId(id)], type = part?.kind === "part" ? model.elements[part.typeId] : undefined;
      return part?.kind === "part" && type?.kind === "part_type" ? { part, definition: type.definition } : null;
    },
    partIds: () => elementsOfKind(model.elements, "part").map((part) => part.id),
    partIdOf: (hit) => { const id: unknown = hit.object.userData.elementId; return typeof id === "string" ? id : null; },
    solids: (part) => partBodySolids(part, DEFAULT_ELEVATIONS, model),
    mesh: ({ solid }) => meshOf(solid),
    hide: (id) => still.children.filter((o) => o.visible && o.userData.elementId === id).map((o) => { o.visible = false; return () => { o.visible = true; }; }),
    settled: () => undefined,
    ...(check ? {
      driveCheck: () => check,
      drawnNear: () => still.children.filter((o) => o.visible).map((o) => String(o.userData.elementId)),
      nameOf: (id: string) => { const e = model.elements[asElementId(id)]; return e?.kind === "part" ? e.mark : id; },
    } : {}),
  });
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(2.8, 1.65, -0.9);
  camera.lookAt(1.2, 1.7, -0.9);
  const walk = new GameWalkController();
  walk.start(camera, null, () => [still, floor]);
  running.push(() => { play.stop(); walk.stop(); });
  const press = (type: "keydown" | "keyup", key: Key) => window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code: key === "Space" ? key : `Key${key}`, key }));
  const tick = (seconds: number, ...keys: Key[]) => {
    for (const key of keys) press("keydown", key);
    for (let t = 0; t < seconds - 1e-9; t += 1 / 60) { walk.step(1 / 60); play.step(1 / 60, walk, camera); }
    for (const key of keys) press("keyup", key);
  };
  tick(0.1);
  play.use(walk, camera);
  if (play.driving() !== "Crawler crane") throw new Error("someone should be at the levers");
  tick(0.5);
  const at = (name: string) => play.play.valuesOf("crane")[name] ?? CRANE.instanceParams.find((p) => p.name === name)?.default;
  return {
    tick, eye: () => camera.position, offers: () => play.current()?.name ?? null, says: () => play.current()?.text ?? null, off: () => play.use(walk, camera) !== null && play.driving() === null,
    pose: () => play.said()?.drive?.pose ?? { xMm: NaN, yMm: NaN, headingDeg: NaN },
    at: (name: string) => Number(at(name)),
  };
}
/** Half the beam's flange, half its length, and its depth. */
const FLANGE = 115, HALF = 3000;
const LOAD = craneLoadMm(60, 6500);

describe("driving the crane", () => {
  it("stops where the beam ahead of it meets a wall, and names the beam", () => {
    const face = 14_000;
    const { tick, pose, says, off } = yard({ WALL: [-4000, face, 3500, 4000, face + 200, 6000] });
    tick(6, "W");
    const by = face - craneRadiusMm(60) - FLANGE;
    expect(pose()).toMatchObject({ yMm: 0, headingDeg: 0 });
    expect(pose().xMm).toBeCloseTo(by, 1);
    expect(says()).toBe(`Get off · Beam on the hook against WALL, ${Math.round(by).toLocaleString("en-US")} mm from where it was placed`);
    tick(0.5, "S");
    expect(says()).toBeNull();
    tick(1, "Space");
    expect(off()).toBe(true);
  });

  it("stops its tracks at a kerb", () => {
    // The front drum's axle is seven shoes ahead of the middle. The kerb is as high as the axle, and at rest the shoe that reaches furthest is a flat one tipped 18 degrees: 474 out to its face and 72 along it to its corner.
    const axle = (7 * 2 * Math.PI * 450) / 10, kerb = 6000;
    const { tick, pose, says } = yard({ KERB: [-3000, kerb, 0, 3000, kerb + 300, 600] });
    tick(6, "W");
    expect(pose().xMm).toBeCloseTo(kerb - axle - 474 * Math.cos(18 * RAD) - 72 * Math.sin(18 * RAD), 1);
    expect(says()).toMatch(/^Get off · (Left|Right) track against KERB, /);
  });

  it("turns where it stands until its counterweight meets a post, and drives off again", () => {
    // Turning left, the back swings right. The weight's back corner is 1,500 to the side and 4,350 behind.
    const corner = Math.hypot(1500, 4350), face = 3000;
    const turn = (Math.asin(face / corner) - Math.atan2(1500, 4350)) / RAD;
    const { tick, pose, says } = yard({ POST: [face, -6000, 1000, face + 300, 0, 4000] });
    tick(6, "A");
    expect(pose()).toMatchObject({ xMm: 0, yMm: 0 });
    expect(pose().headingDeg).toBeCloseTo(turn, 1);
    expect(says()).toContain("Counterweight against POST");
    tick(1, "D");
    expect(says()).toBeNull();
    expect(pose().headingDeg).toBeLessThan(turn - 5);
  });

  it("rolls its shoes with the ground, and leans its levers as it turns", () => {
    const { tick, pose, at } = yard({ AWAY: [30_000, 0, 0, 30_100, 100, 100] });
    tick(3, "W");
    const pitch = (2 * Math.PI * 450) / 10;
    expect(at("rolled")).toBeCloseTo(pose().xMm % pitch, 0);
    tick(0.5, "A");
    expect(at("steer")).toBe(1);
  });
});

describe("getting on the crane", () => {
  it("is offered where the crane stands, not on the ground under its boom", () => {
    const { tick, eye, offers, off } = yard({ AWAY: [30_000, 0, 0, 30_100, 100, 100] });
    expect(off()).toBe(true);
    // Under the beam, which hangs well overhead, and halfway back to the tracks.
    for (const ahead of [craneRadiusMm(60) / 1000, craneRadiusMm(60) / 2000 + 2]) {
      eye().set(0, 1.65, -ahead);
      tick(0.3);
      expect(offers()).toBeNull();
    }
    eye().set(1.2, 1.65, -0.9);
    tick(0.3);
    expect(offers()).toBe("Crawler crane");
  });
});

describe("working the crane", () => {
  it("slews the beam into a wall and says so", () => {
    // Slewed right by a, the far corner of the beam's right end is (R + 115) sin a + 3000 cos a to the right.
    const out = craneRadiusMm(60) + FLANGE, face = 8000;
    const slewed = (Math.asin(face / Math.hypot(out, HALF)) - Math.atan2(HALF, out)) / RAD;
    const { tick, at, says } = yard({ WALL: [face, -20_000, 3500, face + 200, 20_000, 6000] });
    tick(8, "J");
    expect(at("slew")).toBeCloseTo(-slewed, 1);
    expect(says()).toBe("Get off · Beam on the hook meets WALL");
    tick(1);
    expect(says()).toContain("Beam on the hook meets WALL");
    tick(1, "U");
    expect(says()).toBeNull();
    expect(at("slew")).toBeGreaterThan(-slewed + 8);
  });

  it("sets the beam down on a stack, and lifts it off", () => {
    const top = 2000;
    const { tick, at, says } = yard({ STACK: [-2000, 9000, 0, 2000, 12_000, top] });
    tick(5, "F");
    expect(at("hook_up")).toBeCloseTo(6500 - (LOAD - top), 0);
    expect(says()).toBe("Get off · Beam on the hook meets STACK");
    tick(1, "R");
    expect(says()).toBeNull();
    expect(at("hook_up")).toBeGreaterThan(6500 - (LOAD - top) + 700);
  });

  it("booms down until the hook block reaches a wall", () => {
    const face = 14_000;
    const { tick, at, says } = yard({ WALL: [-4000, face, 0, 4000, face + 200, 9000] });
    tick(8, "G");
    // The hook block's cheeks go 300 ahead of the rope, further than the beam under it.
    expect(craneRadiusMm(at("boom_angle")) + 300).toBeCloseTo(face, 0);
    expect(says()).toBe("Get off · Hook block meets WALL");
  });

  it("turns the load until its end meets a post beside it", () => {
    // Turned left by b, the leading corner of the beam's right end is 3000 sin b + 115 cos b further out.
    const past = 1500, face = craneRadiusMm(60) + past;
    const { tick, at, says } = yard({ POST: [500, face, 0, 4000, face + 300, 9000] });
    tick(4, "I");
    expect(at("load_turned")).toBeCloseTo((Math.asin(past / Math.hypot(HALF, FLANGE)) - Math.atan2(FLANGE, HALF)) / RAD, 0);
    expect(says()).toBe("Get off · Beam on the hook meets POST");
  });

  it("slides its tracks out, no further than what stands beside them", () => {
    // A shoe's edge is 1,650 + 380 out, and the kerb 200 further.
    const { tick, at, says } = yard({ KERB: [2230, -3000, 0, 2500, 3000, 400] });
    tick(4, "O");
    expect(at("spread")).toBeCloseTo(200, 0);
    expect(says()).toBe("Get off · Right track meets KERB");
  });

  it("keeps the load out of its own boom", () => {
    const { tick, at, says } = yard({ AWAY: [30_000, 0, 0, 30_100, 100, 100] }, { hook_up: 13_500, load_turned: 90 });
    tick(4, "T");
    expect(says()).toBe("Get off · Beam on the hook meets its own Boom");
    expect(at("boom_angle")).toBeGreaterThan(60);
    expect(at("boom_angle")).toBeLessThan(63.5);
  });

  it("takes every control from end to end when nothing is near, and never sets the load below the floor", () => {
    const { tick, at, says } = yard({ AWAY: [30_000, 0, 0, 30_100, 100, 100] });
    for (const [key, name, end, seconds] of [["F", "hook_up", 0, 8], ["G", "boom_angle", 25, 9], ["R", "hook_up", 13_500, 16], ["T", "boom_angle", 74, 13], ["U", "slew", 180, 16], ["J", "slew", -180, 31], ["O", "spread", 350, 5], ["L", "spread", 0, 5]] as const) {
      tick(seconds, key);
      expect([name, at(name)]).toEqual([name, end]);
      expect(says()).toBeNull();
      expect(craneLoadMm(at("boom_angle"), at("hook_up"))).toBeGreaterThanOrEqual(0);
    }
  }, 120_000);

  it("carries the driver round with the cab", () => {
    const { tick, eye } = yard({ AWAY: [30_000, 0, 0, 30_100, 100, 100] });
    // The seat is 1,205 to the right and 950 ahead of the middle. A quarter turn left puts it 950 left and 1,205 ahead.
    tick(7.5, "U");
    expect(eye().x).toBeCloseTo(-0.95, 1);
    expect(-eye().z).toBeCloseTo(1.205, 1);
  });

  it("says nothing without Moves, as before", () => {
    const { tick, says } = yard({ WALL: [8000, -20_000, 3500, 8200, 20_000, 6000] }, {}, false);
    tick(8, "J");
    expect(says()).toBeNull();
  });
});
