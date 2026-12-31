/** @jest-environment node */
import * as THREE from "three";
import { GameWalkController } from "../src/game-walk";
import { followWalkMap } from "../src/walk-map";
import { WalkTogether } from "../src/walk-together";

it("uses feet, plan north and heading, ignores heartbeats and forgets departed walkers", () => {
  const camera = new THREE.PerspectiveCamera();
  const walk = new GameWalkController();
  const pose = { x: 1, y: 4, z: -3, yaw: -Math.PI / 2, pitch: 0, eyeHeight: 1.65 };
  jest.spyOn(walk, "pose").mockReturnValue(pose);
  const report = jest.fn();
  const step = followWalkMap(report);
  const share = new WalkTogether(new THREE.Scene(), jest.fn(), jest.fn());
  const person = { id: "a", name: "Avery Lee (guest)", guest: true, pose: { ...pose, x: -5 } };
  share.receive("guest", person, 0);
  step(.1, undefined, walk, share);
  expect(report).toHaveBeenCalledWith({
    plan: null, heading: 90, at: { x: 1000, y: 3000, z: 4000 },
    others: [{ connection: "guest", name: person.name, guest: true, floor: null, at: { x: -5000, y: 3000, z: 4000 } }],
  });
  share.receive("guest", person, 1000);
  step(.1, undefined, walk, share);
  expect(report).toHaveBeenCalledTimes(1);
  share.receive("guest", { ...person, pose }, 1100);
  step(.1, undefined, walk, share);
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ others: [expect.objectContaining({ at: { x: 1000, y: 3000, z: 4000 } })] }));
  share.step(walk, camera, .1, 60000);
  step(.1, undefined, walk, share);
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ others: [] }));
  share.dispose();
});

it("keeps empty storeys distinct on the map and refreshes a renamed landing without movement", () => {
  const walk = new GameWalkController();
  const pose = { x: 1, y: 0, z: -3, yaw: 0, pitch: 0, eyeHeight: 1.65 };
  jest.spyOn(walk, "pose").mockReturnValue(pose);
  const report = jest.fn();
  const step = followWalkMap(report);
  const share = new WalkTogether(new THREE.Scene(), jest.fn(), jest.fn());
  share.receive("peer", { id: "a", name: "Avery", pose: { ...pose, y: 4 } }, 0);
  const level = (id: string, name: string, elevationMm: number) => ({ kind: "level", id, name, elevationMm });
  const model = (upper: string) => ({
    elements: { lobby: level("lobby", "Lobby", 0), upper: level("upper", upper, 4000) },
  }) as unknown as Parameters<typeof step>[1];
  const first = model("Landing");
  step(.1, first, walk, share);
  expect(report).toHaveBeenCalledWith(expect.objectContaining({
    plan: null, level: expect.objectContaining({ name: "Lobby", elevationMm: 0 }),
    others: [expect.objectContaining({ floor: null, level: expect.objectContaining({ name: "Landing", elevationMm: 4000 }) })],
  }));
  step(.1, first, walk, share);
  expect(report).toHaveBeenCalledTimes(1);
  step(.1, model("Mezzanine"), walk, share);
  expect(report).toHaveBeenCalledTimes(2);
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({
    others: [expect.objectContaining({ level: expect.objectContaining({ name: "Mezzanine" }) })],
  }));
  share.dispose();
});
