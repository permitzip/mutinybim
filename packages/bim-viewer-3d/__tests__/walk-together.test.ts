/** @jest-environment node */
import * as THREE from "three";
import { GameWalkController } from "../src/game-walk";
import { WalkTogether, WALK_HISTORY_WAIT_MS, type Walker, type WalkPose } from "../src/walk-together";
import { HAND_ZONES, handShape } from "../src/walk-hand-shape";
import { WalkHands } from "../src/walk-hands";

const headHeight = (body: THREE.Object3D) => new THREE.Box3().setFromObject(body).max.y;

it("moves from the floor between updates, wraps turns, snaps teleports, and retires stale peers", () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const controller = new GameWalkController();
  const count = jest.fn();
  const share = new WalkTogether(scene, jest.fn(), count);
  const pose = { x: 1, y: 3, z: -8, yaw: 3.14, pitch: 0, eyeHeight: 1.65 };
  const person = { id: "a", name: "Avery", pose };
  share.receive("peer", person, 0);
  const body = share.group.children[0]!;
  expect(body.position.toArray()).toEqual([1, 3, -8]);
  share.receive("peer", { ...person, pose: { ...pose, x: 2, yaw: -3.14, eyeHeight: 1.15 } }, 100);
  const standing = headHeight(body);
  share.step(controller, camera, .016, 116);
  expect(body.position.x).toBeGreaterThan(1);
  expect(body.position.x).toBeLessThan(2);
  expect(body.rotation.y).toBeGreaterThan(3.14);
  // Lower eyes bend the knees, so a peer that sends no stance still crouches.
  expect(headHeight(body)).toBeLessThan(standing);
  expect(count).toHaveBeenCalledTimes(1);
  share.receive("peer", { ...person, pose: { ...pose, x: 20 } }, 200);
  share.step(controller, camera, .016, 216);
  expect(body.position.x).toBe(20);
  share.step(controller, camera, .016, 4800);
  expect(share.group.children).toHaveLength(0);
  expect(count).toHaveBeenLastCalledWith(0);
  share.dispose();
  expect(scene.children).toHaveLength(0);
});

it("sends a bounded stream and a stationary heartbeat, then releases presence", () => {
  const controller = new GameWalkController();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.65, 0);
  controller.start(camera, null, () => []);
  const send = jest.fn();
  const share = new WalkTogether(new THREE.Scene(), send, jest.fn());
  for (let t = 0; t <= 1000; t += 10) share.step(controller, camera, .01, t);
  expect(send.mock.calls[0]?.[0]).toMatchObject({ y: 0, eyeHeight: 1.65 });
  for (let t = 1010; t <= 1100; t += 10) share.step(controller, camera, .01, t);
  expect(send).toHaveBeenCalledTimes(2);
  for (let t = 1110; t <= 2110; t += 10) {
    camera.position.x += .03;
    share.step(controller, camera, .01, t);
  }
  expect(send.mock.calls.length).toBeLessThanOrEqual(14);
  expect(send.mock.calls.length).toBeGreaterThan(10);
  share.dispose();
  expect(send).toHaveBeenLastCalledWith(null);
  controller.stop();
});

it("publishes a stationary interaction once on the next sample, never again on a heartbeat", () => {
  const controller = new GameWalkController();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.65, 0);
  controller.start(camera, null, () => []);
  const send = jest.fn();
  const open = { id: "entry", kind: "door" as const, value: 1, seq: 0 };
  let pending: typeof open | undefined;
  const share = new WalkTogether(new THREE.Scene(), send, jest.fn(), () => pending);
  share.step(controller, camera, .01, 0);
  pending = open;
  share.step(controller, camera, .01, 10);
  expect(send).toHaveBeenCalledTimes(1);
  share.step(controller, camera, .01, 100);
  expect(send).toHaveBeenLastCalledWith({ ...controller.pose(), action: open });
  share.step(controller, camera, .01, 200);
  expect(send).toHaveBeenCalledTimes(2);
  share.step(controller, camera, .01, 1100);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenLastCalledWith(controller.pose());
  pending = { ...open, value: 0, seq: 1 };
  share.step(controller, camera, .01, 1200);
  expect(send).toHaveBeenLastCalledWith({ ...controller.pose(), action: pending });
  share.dispose();
  controller.stop();
});

it("applies the newest interaction per connection once without echoing it", () => {
  const send = jest.fn();
  const receive = jest.fn();
  const share = new WalkTogether(new THREE.Scene(), send, jest.fn(), undefined, receive);
  const pose = { x: 1, y: 3, z: -8, yaw: 1.4, pitch: 0, eyeHeight: 1.65 };
  const action = { id: "office", kind: "thermostat" as const, value: 71, seq: 9 };
  const peer = { id: "a", name: "Avery", pose: { ...pose, action } };
  share.receive("one", peer, 0);
  share.receive("one", peer, 1);
  share.receive("one", { ...peer, pose: { ...pose, action: { ...action, seq: 8 } } }, 2);
  expect(receive).toHaveBeenCalledTimes(1);
  expect(receive).toHaveBeenLastCalledWith(action, pose, "one");
  share.receive("two", peer, 3);
  expect(receive).toHaveBeenCalledTimes(2);
  expect(receive).toHaveBeenLastCalledWith(action, pose, "two");
  share.receive("one", null);
  share.receive("one", peer, 4);
  expect(receive).toHaveBeenCalledTimes(3);
  expect(send).not.toHaveBeenCalled();
  share.dispose();
});

it.each(["door", "thermostat", "part"] as const)("shows one visible reach for a peer's %s action, then returns to rest", kind => {
  const share = new WalkTogether(new THREE.Scene(), jest.fn(), jest.fn());
  const camera = new THREE.PerspectiveCamera();
  const controller = new GameWalkController();
  const pose = { x: 1, y: 0, z: -3, yaw: 0, pitch: -.2, eyeHeight: 1.65 };
  const person = { id: "a", name: "Avery", pose };
  const action = { id: "panel", kind, use: "switch", value: kind === "thermostat" ? 71 : 1, seq: 7 };
  const press = { ...person, pose: { ...pose, action } };
  share.receive("one", press, 0);
  const body = share.group.children[0]!;
  const hand = body.getObjectByName("Right glove")!;
  const atRest = hand.getWorldPosition(new THREE.Vector3());
  // They breathe, so rest is where someone who used nothing holds their hand.
  share.receive("two", { ...person, id: "b", pose }, 0);
  const idle = share.group.children[1]!.getObjectByName("Right glove")!;
  share.receive("one", person, 100);
  share.step(controller, camera, .3, 300);
  const extended = hand.getWorldPosition(new THREE.Vector3());
  expect(extended.z).toBeLessThan(atRest.z - .4);
  expect(extended.y).toBeGreaterThan(atRest.y + .2);
  share.receive("one", press, 320);
  for (let i = 1; i <= 7; i++) share.step(controller, camera, .1, 300 + 100 * i);
  expect(hand.getWorldPosition(new THREE.Vector3()).distanceTo(idle.getWorldPosition(new THREE.Vector3()))).toBeLessThan(.001);
  share.dispose();
});

it("matches both first-person gloves to the shell and hands that other walkers see", () => {
  const scene = new THREE.Scene();
  const share = new WalkTogether(scene, jest.fn(), jest.fn());
  const pose = { x: 1, y: 0, z: -3, yaw: 0, pitch: 0, eyeHeight: 1.65 };
  const palette = new Set<number>();
  for (const id of ["walker-1", "guest-57"]) {
    share.receive("one", { id, name: "Avery", pose }, 0);
    const body = share.group.children[0]!;
    const shell = body.getObjectByName("Vest");
    if (!(shell instanceof THREE.Mesh) || !(shell.material instanceof THREE.MeshStandardMaterial)) throw new Error("Missing avatar shell");
    const accent = shell.material.color.getHex();
    palette.add(accent);
    for (const name of ["Left glove", "Right glove"]) {
      const glove = body.getObjectByName(name);
      if (!(glove instanceof THREE.Mesh)) throw new Error("Missing avatar glove");
      expect(glove.material).toBe(shell.material);
    }
    const hands = new WalkHands(scene, id);
    const mesh = hands.group.children[0];
    if (!(mesh instanceof THREE.SkinnedMesh)) throw new Error("Missing hands");
    const tints = mesh.geometry.getAttribute("color");
    const { zone } = handShape();
    const want = shell.material.color;
    for (const first of [0, zone.length]) {
      for (const [on, share] of [[HAND_ZONES.panel, 1], [HAND_ZONES.stripe, 1], [HAND_ZONES.fabric, .42], [HAND_ZONES.sleeve, .42]] as const) {
        // Shaded a little by the palm, the folds and the seams, and nowhere another hue.
        const seen = Array.from(zone, (z, i) => (z === on ? new THREE.Color().fromBufferAttribute(tints, first + i) : null)).filter((c) => c !== null);
        const lightest = seen.reduce((a, b) => (b.r + b.g + b.b > a.r + a.g + a.b ? b : a));
        const scale = (lightest.r + lightest.g + lightest.b) / (want.r + want.g + want.b);
        expect(Math.abs(scale / share - 1)).toBeLessThan(.15);
        for (const channel of ["r", "g", "b"] as const) expect(lightest[channel]).toBeCloseTo(want[channel] * scale, 5);
      }
    }
    hands.dispose();
    share.receive("one", null);
  }
  expect(palette.size).toBe(2);
  share.dispose();
});

it("lets ordered older and conflicting copies through and sends every greeting chunk", () => {
  const controller = new GameWalkController();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.65, 0);
  controller.start(camera, null, () => []);
  const send = jest.fn();
  const got = jest.fn();
  const joined = jest.fn();
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, eyeHeight: 1.65, orderedWalk: true as const };
  const action = (seq: number) => ({ id: "p", kind: "part" as const, use: "key", value: seq % 2, seq, order: { at: 1000 + seq, origin: "one", seq } });
  const history = Array.from({length: 513}, (_, i) => action(i));
  const share = new WalkTogether(new THREE.Scene(), send, jest.fn(), undefined, got, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { read: () => history, receive: joined });
  try {
    share.receive("peer", {id:"a",name:"A",pose:{...pose,action:action(2)}}, 0);
    share.receive("peer", {id:"a",name:"A",pose:{...pose,action:action(1)}}, 1);
    share.receive("peer", {id:"a",name:"A",pose:{...pose,action:action(2)}}, 2);
    expect(got.mock.calls.map(([a]) => a.seq)).toEqual([2,1,2]);
    share.receive("peer", {id:"a",name:"A",pose:{...pose,history:[],historyPage:{serial:0,index:0,count:1}}}, 3);
    joined.mockClear();
    for (let i = 0; i < 135; i++) {
      const now = i * 100;
      share.receive("peer", {id:"a",name:"A",pose}, now);
      share.step(controller,camera,.1,now);
    }
    const chunks = send.mock.calls.flatMap(([p]) => p?.history ? [p.history] : []);
    expect(chunks.flat()).toEqual(history);
    expect(chunks.every((c) => c.length <= 4)).toBe(true);
    share.receive("joiner", {id:"b",name:"B",pose:{...pose,history:history.slice(-1),historyPage:{serial:1,index:1,count:2}}}, 14000);
    expect(joined).not.toHaveBeenCalled();
    expect(share.historyReady(14000)).toBe(false);
    share.receive("joiner", {id:"b",name:"B",pose:{...pose,history:history.slice(0,4),historyPage:{serial:1,index:0,count:2}}}, 14001);
    expect(joined).toHaveBeenCalledWith([...history.slice(0,4), ...history.slice(-1)]);
    expect(share.historyReady(14001)).toBe(true);
    share.receive("peer", {id:"a",name:"A",pose:{...pose,history:history.slice(0,4),historyPage:{serial:2,index:0,count:2}}}, 14002);
    expect(share.historyReady(14002)).toBe(true); // known complete peer's new greeting cannot relock controls
    share.receive("peer", null, 14003);
    expect(share.historyReady(14003)).toBe(true);
  } finally { share.dispose(); controller.stop(); }
});

const quietPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, eyeHeight: 1.65 };
const peer = (id: string, extra: Partial<WalkPose> = {}, capable = true): Walker => ({ id, name: id,
  pose: { ...quietPose, ...(capable ? { orderedWalk: true as const } : {}), ...extra } });
const press = (seq: number) => ({ id: "door", kind: "part" as const, use: "key", value: seq % 2, seq,
  order: { at: 1000 + seq, origin: "test", seq, eye: [0,1.65,0] as [number,number,number] } });
const page = (serial: number, index: number, count: number, history = [press(index + 1)]) => ({ history, historyPage: { serial, index, count } });
function historyWalk(canOrder?: (id: string) => boolean | undefined) {
  const controller = new GameWalkController(), camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.65, 0);
  controller.start(camera, null, () => []);
  const send = jest.fn(), got = jest.fn(), joined = jest.fn(), fallback = jest.fn(), states = jest.fn();
  let pending: ReturnType<typeof press> | undefined;
  const share = new WalkTogether(new THREE.Scene(), send, jest.fn(), () => pending, got, undefined, undefined,
    () => [{id:"local",use:"key",value:1,ordered:true}], states, undefined, undefined, undefined,
    { read: () => [press(1)], receive: joined, fallback, ...(canOrder ? { canOrder } : {}) });
  return { share, send, got, joined, fallback, states, pending: (a: ReturnType<typeof press>) => { pending = a; },
    step: (now: number) => share.step(controller, camera, .016, now), done: () => { share.dispose(); controller.stop(); } };
}

it("returns immediately to today's controls when an older walker enters, and never relocks", () => {
  const f = historyWalk();
  try {
    f.step(0);
    expect(f.send.mock.calls.at(-1)?.[0]).toMatchObject({ orderedWalk: true });
    f.share.receive("old", peer("old", {}, false), 1);
    expect(f.share.historyReady(1)).toBe(true);
    expect(f.fallback).toHaveBeenCalledTimes(1);
    f.share.say({id:"game",said:"a"});
    expect(f.send.mock.calls.at(-1)?.[0]).not.toHaveProperty("orderedWalk");
    f.step(100);
    expect(f.send.mock.calls.at(-1)?.[0]).toMatchObject({states:[{id:"local",use:"key",value:1}]});
    expect(f.send.mock.calls.at(-1)?.[0]).not.toHaveProperty("history");
    f.share.receive("new", peer("new", {action:press(2)}), 101);
    f.share.receive("new", peer("new", {action:press(1)}), 102);
    f.share.receive("new", peer("new", {action:press(2)}), 103);
    expect(f.got.mock.calls.map(([a]) => a.seq)).toEqual([2]);
    expect(f.got.mock.calls[0]?.[0]).not.toHaveProperty("order");
    f.share.receive("old", null, 104);
    f.share.receive("new", peer("new", page(1,0,1)), 105);
    expect(f.joined).not.toHaveBeenCalled();
    expect(f.share.historyReady(105)).toBe(true);
    expect(f.share.ordersHistory()).toBe(false);
  } finally { f.done(); }
});

it("lets a background peer send poses but never holds controls for longer than the fixed deadline", () => {
  const f = historyWalk();
  try {
    const state = {id:"door",use:"key",value:1,ordered:true as const};
    f.share.receive("bg", peer("bg", {states:[state]}), 0);
    for (let t = 0; t < WALK_HISTORY_WAIT_MS; t += 100) {
      f.share.receive("bg", peer("bg"), t);
      f.step(t);
    }
    expect(f.share.historyReady(WALK_HISTORY_WAIT_MS - 1)).toBe(false);
    f.share.receive("new", peer("new"), WALK_HISTORY_WAIT_MS - 1);
    expect(f.share.historyReady(WALK_HISTORY_WAIT_MS)).toBe(true);
    expect(f.fallback).toHaveBeenCalledTimes(1);
    expect(f.states.mock.calls.at(-1)?.[0]).toEqual([{id:"door",use:"key",value:1}]);
    f.pending(press(3));
    f.step(WALK_HISTORY_WAIT_MS);
    const sent = f.send.mock.calls.at(-1)?.[0];
    expect(sent?.action?.seq).toBe(3);
    expect(sent?.action).not.toHaveProperty("order");
    expect(sent).not.toHaveProperty("orderedWalk");
    f.share.receive("bg", peer("bg", page(1,0,1)), WALK_HISTORY_WAIT_MS + 1);
    expect(f.joined).not.toHaveBeenCalled();
    expect(f.share.historyReady(60000)).toBe(true);
  } finally { f.done(); }
});

it.each([false,true])("forgets a departed partial greeting (other complete peer: %s)", complete => {
  const f = historyWalk();
  try {
    f.share.receive("a", peer("a", page(1,0,2)), 0);
    if (complete) f.share.receive("b", peer("b", page(1,0,1)), 100);
    expect(f.share.historyReady(100)).toBe(false);
    f.share.receive("a", null, 101);
    expect(f.share.historyReady(101)).toBe(true);
    expect(f.share.ordersHistory()).toBe(true);
    expect(f.fallback).not.toHaveBeenCalled();
    expect(f.joined).toHaveBeenCalledTimes(complete ? 1 : 0);
  } finally { f.done(); }
});

it("does not extend the wait on page progress, duplicate pages, or a replacement serial", () => {
  const f = historyWalk();
  try {
    f.share.receive("a", peer("a", page(1,0,3)), 0);
    f.share.receive("a", peer("a", page(1,1,3)), 2500);
    f.share.receive("a", peer("a", page(1,1,3)), 2800);
    f.share.receive("a", peer("a", page(2,0,2)), 2990);
    expect(f.share.historyReady(2999)).toBe(false);
    f.share.receive("a", peer("a", page(2,1,2)), 3000);
    expect(f.share.historyReady(3000)).toBe(true);
    expect(f.joined).not.toHaveBeenCalled();
    expect(f.fallback).toHaveBeenCalledTimes(1);
  } finally { f.done(); }
});

it("ends ordered capability at an explicit game reset without restoring a stale greeting", () => {
  const f = historyWalk();
  try {
    f.share.receive("a", peer("a", {states:[{id:"old",use:"key",value:1,ordered:true}]}), 0);
    f.share.stopOrderedHistory();
    expect(f.share.historyReady(0)).toBe(true);
    expect(f.states).toHaveBeenCalledTimes(1);
    expect(f.share.ordersHistory()).toBe(false);
    f.step(0);
    expect(f.send.mock.calls.at(-1)?.[0]).not.toHaveProperty("orderedWalk");
  } finally { f.done(); }
});

it("keeps a non-lock part on the old sequence/state protocol even in an ordered-capable walk", () => {
  const f = historyWalk(id=>id==="door");
  try {
    f.share.receive("a",peer("a",page(1,0,1)),0);
    f.got.mockClear();
    const fold = {...press(4),id:"fold"};
    f.share.receive("a",peer("a",{action:fold,states:[{id:"fold",use:"key",value:0,ordered:true}]}),10);
    f.share.receive("a",peer("a",{action:{...fold,seq:3,order:{...fold.order,seq:3}}}),11);
    expect(f.got).toHaveBeenCalledTimes(1);
    expect(f.got.mock.calls[0]?.[0]).not.toHaveProperty("order");
    expect(f.states.mock.calls.at(-1)?.[0]).toEqual([{id:"fold",use:"key",value:0}]);
    expect(f.share.ordersHistory()).toBe(true);
  } finally { f.done(); }
});
