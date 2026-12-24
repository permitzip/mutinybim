/**
 * @jest-environment node
 *
 * Someone who joins a walk late is told once where everything stands.
 */
import * as THREE from "three";
import { MAX_WALK_STATES, presenceSchema, type WalkState } from "@permitzip/bim-sync";
import { GameWalkController } from "../src/game-walk";
import { WalkTogether, type WalkPose } from "../src/walk-together";

const camera = new THREE.PerspectiveCamera();
camera.position.set(0, 1.65, 0);
const actor = { id: "avery", name: "Avery", kind: "human" as const };

function share(states: () => readonly WalkState[], told = jest.fn()) {
  const controller = new GameWalkController();
  controller.start(camera, null, () => []);
  const sent: (WalkPose | null)[] = [];
  const together = new WalkTogether(new THREE.Scene(), (pose) => sent.push(pose), jest.fn(), undefined, undefined, undefined, undefined, states, told);
  return { together, sent, told, step: (at: number) => together.step(controller, camera, 0.01, at), done: () => { together.dispose(); controller.stop(); } };
}

it("sends them with the next pose when someone appears, once, and never on a heartbeat", () => {
  const open = [{ id: "door-1", use: "door", value: 1 }];
  const here = share(() => open);
  const joiner = share(() => []);
  here.step(0);
  expect(here.sent[0]).not.toHaveProperty("states");
  const pose = here.sent[0];
  if (!pose) throw new Error("no pose");
  here.together.receive("joiner", { id: "jordan", name: "Jordan", pose }, 10);
  here.step(100);
  const message = here.sent[1];
  expect(message?.states).toEqual(open);
  // As it arrives over the wire.
  const read = presenceSchema.parse(JSON.parse(JSON.stringify({ actor, activity: { kind: "idle", walk: message } }))).activity;
  if (read.kind !== "idle" || !read.walk) throw new Error("no walk");
  joiner.together.receive("avery", { id: "avery", name: "Avery", pose: read.walk }, 110);
  expect(joiner.told).toHaveBeenCalledWith(open);
  // Having used nothing, the joiner has nothing to say back.
  joiner.step(120);
  expect(joiner.sent.every((p) => p?.states === undefined)).toBe(true);
  here.together.receive("joiner", { id: "jordan", name: "Jordan", pose }, 1100);
  here.step(1200);
  expect(here.sent).toHaveLength(3);
  expect(here.sent[2]).not.toHaveProperty("states");
  here.done();
  joiner.done();
});

it("sends no more than one message holds", () => {
  const here = share(() => Array.from({ length: MAX_WALK_STATES + 50 }, (_, i) => ({ id: `door-${i}`, use: "door", value: 1 })));
  here.step(0);
  const pose = here.sent[0];
  if (!pose) throw new Error("no pose");
  here.together.receive("joiner", { id: "jordan", name: "Jordan", pose }, 10);
  here.step(100);
  expect(here.sent[1]?.states).toHaveLength(MAX_WALK_STATES);
  here.done();
});
