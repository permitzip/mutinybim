// SPDX-License-Identifier: Apache-2.0
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from "three";
import { asElementId, createFlythroughSampler, flythroughSchema } from "@permitzip/bim-kernel";
import { checkLanding, doorPassage, finishSweep } from "../src/storyboard-scene";
import type { WalkTarget } from "../src/walk-use";

const approach = flythroughSchema.parse({
  fps: 24, sceneEffect: { kind: "arrival", openingId: "door" },
  shots: [-5000, 1200].map((y, i) => ({
    timeSec: i * 8, eyeMm: { x: 0, y, z: 1550 }, targetMm: { x: 0, y: y + 4000, z: 1520 }, fovDeg: 55,
  })),
});

function entrance() {
  const leaf = new Mesh(new BoxGeometry(1, 2.1, 0.05));
  leaf.position.y = 1.05;
  const floor = new Mesh(new BoxGeometry(8, 0.1, 10));
  const restore = jest.fn(() => { leaf.position.x = 0; });
  const target: WalkTarget = {
    id: asElementId("door"), kind: "door", point: new Vector3(0, 1.4, 0), mark: "", visible: () => true, standoff: 0.1,
    open: () => ({ door: { step: f => { leaf.position.x = f; } }, restore }),
  };
  return { leaf, floor, target, restore };
}

test("opens before crossing, seeks back by pose, and returns the native leaf on stop", () => {
  const { leaf, floor, target, restore } = entrance();
  const scene = doorPassage(approach, target, () => ({ fixed: [floor], pieces: [leaf] }), jest.fn());
  const path = createFlythroughSampler(approach);
  expect(leaf.position.x).toBe(0);
  scene.apply(path.sample(7));
  expect(leaf.position.x).toBe(1);
  scene.apply(path.sample(0));
  expect(leaf.position.x).toBe(0);
  scene.apply(path.sample(8));
  scene.restore();
  expect(restore).toHaveBeenCalledTimes(1);
  expect(leaf.position.x).toBe(0);
});

test("refuses a closed, missing, hidden or obstructed entrance before playback", () => {
  const { leaf, floor, target, restore } = entrance();
  const wall = new Mesh(new BoxGeometry(5, 4, 0.2));
  const begin = (door: WalkTarget, solids = [floor], pieces = [leaf]) =>
    doorPassage(approach, door, () => ({ fixed: solids, pieces }), jest.fn());
  expect(() => begin({ ...target, visible: () => false })).toThrow(/cannot open/);
  expect(() => begin(target, [floor], [])).toThrow(/visible leaf/);
  expect(() => begin(target, [floor, wall])).toThrow(/obstructed/);
  expect(() => begin({ ...target, open: () => ({ door: { step: () => {} }, restore }) })).toThrow(/obstructed/);
  expect(restore).toHaveBeenCalledTimes(3);
});

test.each([0, 90])("finish plane follows the saved view at %i degrees and restores shared material hooks", angle => {
  const cropBox3d = { center: { x: 2000, y: -3000, z: 1200 }, halfSize: { x: 5000, y: 9000, z: 1200 }, rotationDeg: 0 };
  const story = flythroughSchema.parse({
    fps: 30, sceneEffect: { kind: "material_sweep" },
    shots: approach.shots.map((s, i) => ({ ...s, cropBox3d, finishReveal: i,
      targetMm: angle ? { ...s.eyeMm, x: 4000 } : s.targetMm })),
  });
  const { floor } = entrance();
  expect(() => checkLanding(story, [floor])).not.toThrow();
  expect(() => checkLanding(story, [new Mesh(new BoxGeometry(6, 4, 0.15))])).toThrow(/cannot descend/);
  const root = new Group(), mat = new MeshStandardMaterial();
  root.add(new Mesh(new BoxGeometry(), mat), new Mesh(new BoxGeometry(), mat));
  const before = [mat.onBeforeCompile, mat.customProgramCacheKey];
  const scene = finishSweep(story, root);
  const shader = { uniforms: {}, vertexShader: "#include <project_vertex>", fragmentShader: "#include <color_fragment>" };
  const compile = mat.onBeforeCompile.bind(mat);
  compile(...[shader, {}] as unknown as Parameters<typeof compile>);
  expect(shader.vertexShader).toContain("mvPosition");
  expect(shader.fragmentShader).toContain("finishWeight");
  const { finishPlane, finishWidth } = shader.uniforms as { finishPlane: { value: { toArray(): number[] } }; finishWidth: { value: number } };
  const { pose } = createFlythroughSampler(story).sample(0);
  scene.apply({ pose, finishReveal: 0.675 });
  const [x, , z, w] = finishPlane.value.toArray();
  expect(x).toBe(angle ? 0 : 1);
  expect(z).toBe(angle ? 1 : 0);
  expect(w).toBeCloseTo(angle ? -3 : -2);
  expect(finishWidth.value).toBeCloseTo((angle ? 9 : 5) * 0.009);
  scene.restore();
  expect([mat.onBeforeCompile, mat.customProgramCacheKey]).toEqual(before);
});
