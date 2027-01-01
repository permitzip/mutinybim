/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";
import { exampleFoldingLeaves } from "@permitzip/bim-kernel";
import { SunCsmController } from "../src/csm-shadows";
import { GameWalkController } from "../src/game-walk";
import { Wardrobe } from "../src/walk-avatars";
import { LOW_POLY_LOOKS, lowPolyFor } from "../src/walk-low-poly";
import { WalkTogether, type Walker } from "../src/walk-together";
import { drawnPoints } from "./drawn-points";

const peer = (id: string, x = 0, eyeHeight = 1.65): Walker => ({
  id, name: id, pose: { x, y: 0, z: -8, yaw: 1.2, pitch: -0.35, eyeHeight, stance: eyeHeight === 1.15 ? "air" : "crouch" },
});

function room(wardrobe?: Wardrobe) {
  const camera = new THREE.PerspectiveCamera(60, 2, 0.01, 100);
  camera.position.y = 1;
  const scene = new THREE.Scene();
  const walk = new WalkTogether(scene, jest.fn(), jest.fn(), undefined, undefined, wardrobe);
  const controller = new GameWalkController();
  // Exercise Three's render-list culling path without a WebGL context.
  const draws = () => {
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const instances: THREE.InstancedMesh[] = [];
    scene.traverseVisible((object) => {
      if (!object.layers.test(camera.layers) || !(object instanceof THREE.Mesh) || !object.intersectsFrustum(view)) return;
      if (object instanceof THREE.InstancedMesh) instances.push(object);
      else if (object.material instanceof THREE.MeshStandardMaterial) throw new Error("A body piece drew separately");
    });
    return instances;
  };
  const step = () => walk.step(controller, camera, 0.35, 350);
  return { walk, camera, scene, draws, step };
}

const pieces = (draws: THREE.InstancedMesh[]) => draws.reduce((sum, draw) => sum + draw.count, 0);
/** One id for each low-poly worker, and more who are as the first of them. */
const looks = Object.keys(LOW_POLY_LOOKS);
const idsOf = (look: string, count: number) => Array.from({ length: 200 }, (_, i) => `p${i}`).filter((id) => lowPolyFor(id) === look).slice(0, count);

/** Where the shader puts a corner of one instance, by what was given to it. */
function bentBy(draw: THREE.InstancedMesh, row: number, vertex: number): THREE.Vector3 {
  const { uniforms } = compiled(draw.material);
  const { data, width } = (uniforms.crowdJoints?.value as THREE.DataTexture).image as { data: Float32Array; width: number };
  const raw = new THREE.Vector3().fromBufferAttribute(draw.geometry.getAttribute("position"), vertex), sum = new THREE.Vector3();
  for (const k of [0, 1]) {
    const joint = draw.geometry.getAttribute("skinIndex").getComponent(vertex, k), weight = draw.geometry.getAttribute("skinWeight").getComponent(vertex, k);
    sum.addScaledVector(raw.clone().applyMatrix4(new THREE.Matrix4().fromArray(data, (row * width + joint * 4) * 4)), weight);
  }
  const at = new THREE.Matrix4();
  draw.getMatrixAt(row, at);
  return sum.applyMatrix4(at).applyMatrix4(draw.matrixWorld);
}

function compiled(material: THREE.Material | THREE.Material[]) {
  const shader = { vertexShader: "#include <skinning_pars_vertex>\n#include <skinnormal_vertex>\n#include <skinning_vertex>", fragmentShader: "", uniforms: {} as Record<string, THREE.IUniform> };
  if (Array.isArray(material)) throw new Error("one finish each");
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
  return shader;
}

it("draws everyone at their actual pose in two draws for each low-poly worker, each in their own colour", () => {
  const { walk, draws, camera, step, scene } = room();
  const site = 1_000_000;
  camera.position.x = site;
  const heights = [0.5, 0.8, 1.15, 2, 1.65, 1.3];
  const ids = looks.flatMap((look) => idsOf(look, 2));
  heights.forEach((height, i) => walk.receive(String(i), peer(ids[i] ?? "", site - 2.5 + i, height), 0));
  step();
  expect(draws()).toHaveLength(0);
  walk.group.visible = true;
  const all = draws();
  expect(all).toHaveLength(2 * looks.length);
  expect(pieces(all)).toBe(2 * heights.length);
  const tints = new Set<number>();
  for (const root of walk.group.children.slice(0, heights.length)) {
    for (const name of ["Worker", "Vest"]) {
      const part = root.getObjectByName(name);
      if (!(part instanceof THREE.SkinnedMesh) || !(part.material instanceof THREE.MeshStandardMaterial)) throw new Error(name);
      const draw = all.find((one) => one.geometry === part.geometry);
      if (!draw || !(draw.material instanceof THREE.MeshStandardMaterial)) throw new Error("Missing " + name);
      const at = new THREE.Matrix4();
      const row = Array.from({ length: draw.count }, (_, i) => i).find((i) => {
        draw.getMatrixAt(i, at);
        return Math.abs(new THREE.Vector3().setFromMatrixPosition(at).applyMatrix4(draw.matrixWorld).x - root.position.x) < 0.01;
      });
      if (row === undefined) throw new Error("Nobody stands there");
      const want = drawnPoints(part);
      for (let v = 0; v < want.length; v += 97) expect(bentBy(draw, row, v).distanceTo(want[v] ?? new THREE.Vector3(Infinity))).toBeLessThan(1e-3);
      expect(draw.material.roughness).toBe(part.material.roughness);
      expect(draw.material.vertexColors).toBe(true);
      const tint = draw.material.color.clone();
      if (draw.instanceColor) draw.getColorAt(row, tint);
      expect(tint.getHex()).toBe(part.material.color.getHex());
      if (name === "Vest") tints.add(tint.getHex());
    }
  }
  expect(tints.size).toBeGreaterThan(1);
  const ray = new THREE.Raycaster(camera.position, new THREE.Vector3(0, 0, -1));
  expect(ray.intersectObject(scene)).toHaveLength(0);
  // A different pass without stepping again must use its own frustum.
  camera.rotation.y = Math.PI;
  expect(draws()).toHaveLength(0);
  camera.rotation.y = 0;
  expect(pieces(draws())).toBe(2 * heights.length);
  walk.group.visible = false;
  expect(draws()).toHaveLength(0);
  walk.dispose();
});

it("keeps peers first, releases resized buffers and removes a departure and a changed outfit in the same frame", () => {
  const type = exampleFoldingLeaves();
  const wardrobe = new Wardrobe({ definition: () => null, types: () => [], meshes: () => [], skins: () => [], material: () => new THREE.MeshBasicMaterial() });
  jest.spyOn(wardrobe, "wearable").mockImplementation((id) => id === "other" ? type : null);
  jest.spyOn(wardrobe, "known").mockImplementation((id) => id === "other" || id in LOW_POLY_LOOKS);
  jest.spyOn(wardrobe, "claim").mockReturnValue(() => {});
  jest.spyOn(wardrobe, "figure").mockImplementation(() => {
    const root = new THREE.Group();
    return { root, touches: [], topM: 1, spread: { across: 1, along: 1, ahead: 0 }, step: () => {}, dispose: () => root.removeFromParent() };
  });
  const { walk, step, draws } = room(wardrobe);
  walk.group.visible = true;
  const ids = idsOf(looks[0] ?? "", 8);
  const one = (i: number) => peer(ids[i] ?? "", i);
  walk.receive("0", one(0), 0);
  const start = draws();
  const released = jest.fn();
  for (const draw of start) draw.addEventListener("dispose", released);
  for (let i = 1; i < 8; i++) walk.receive(String(i), one(i), 0);
  expect(pieces(draws())).toBe(8 * 2);
  expect(released).toHaveBeenCalledTimes(2);
  const stillHere = walk.group.children[4];
  const changing = one(4);
  walk.receive("3", null);
  walk.receive("4", { ...changing, pose: { ...changing.pose, avatar: "other" } }, 200);
  step();
  expect(walk.group.children[3]).toBe(stillHere);
  expect(stillHere?.getObjectByName("Vest")).toBeUndefined();
  expect(pieces(draws())).toBe(6 * 2);
  walk.receive("4", changing, 300);
  step();
  expect(pieces(draws())).toBe(7 * 2);
  for (let i = 1; i < 8; i++) walk.receive(String(i), null);
  const last = draws();
  expect(pieces(last)).toBe(2);
  const free = jest.fn();
  for (const draw of last) draw.addEventListener("dispose", free);
  for (const material of new Set(last.map((draw) => draw.material))) {
    if (material instanceof THREE.Material) material.addEventListener("dispose", free);
  }
  walk.receive("0", null);
  expect(free).toHaveBeenCalledTimes(4);
  expect(walk.group.children).toHaveLength(0);
  walk.dispose();
  wardrobe.shadows.dispose();
});

it("casts the near people's shadows, off camera too, and draws none of them in the picture", () => {
  const { walk, step, draws, scene } = room();
  walk.group.visible = true;
  const [ahead = "", behind = "", far = ""] = idsOf(looks[0] ?? "", 3);
  walk.receive("ahead", peer(ahead), 0);
  walk.receive("behind", { ...peer(behind), pose: { ...peer(behind).pose, z: 12 } }, 0);
  walk.receive("far", { ...peer(far), pose: { ...peer(far).pose, z: -90 } }, 0);
  step();
  const casting = () => {
    scene.updateMatrixWorld(true);
    const out: THREE.InstancedMesh[] = [];
    scene.traverseVisible((o) => { if (o instanceof THREE.InstancedMesh && o.castShadow) out.push(o); });
    return out;
  };
  expect(casting()).toHaveLength(0);

  const lit = new Set<THREE.Material>();
  walk.castNear(new THREE.Vector3(), (material) => lit.add(material));
  const shadows = casting();
  expect(shadows).toHaveLength(2);
  expect(pieces(shadows)).toBe(2 * 2);
  const shaded = draws().filter((draw) => !draw.castShadow);
  expect(shaded.every((draw) => draw.receiveShadow && lit.has(draw.material as THREE.Material))).toBe(true);
  // Bent as they are in the picture, for the sun and for a lamp.
  for (const shadow of shadows) for (const material of [shadow.customDepthMaterial, shadow.customDistanceMaterial]) {
    if (!material) throw new Error("No shadow material");
    const { vertexShader, uniforms } = compiled(material);
    expect(vertexShader).not.toContain("#include");
    expect(uniforms.crowdJoints?.value).toBeInstanceOf(THREE.DataTexture);
  }
  // Three calls these round a mesh in the picture, and not in a shadow map.
  const [one] = shadows;
  if (!one) throw new Error("No shadow");
  const before = one.count;
  const args = [undefined, scene, undefined, one.geometry, one.material, null] as unknown as Parameters<typeof one.onBeforeRender>;
  one.onBeforeRender(...args);
  expect(one.count).toBe(0);
  one.onAfterRender(...args);
  expect(one.count).toBe(before);

  const freed = jest.fn(), lost = jest.fn();
  const finishes = () => new Set(casting().flatMap(({ customDepthMaterial, customDistanceMaterial }) => [customDepthMaterial, customDistanceMaterial]));
  const built = finishes();
  for (const shadow of shadows) shadow.addEventListener("dispose", freed);
  for (const finish of built) finish?.addEventListener("dispose", lost);
  walk.castNear(new THREE.Vector3(), null);
  expect(casting()).toHaveLength(0);
  expect(freed).toHaveBeenCalledTimes(2);
  expect(draws().some((draw) => draw.receiveShadow)).toBe(false);
  // Nobody waits for a shader that was built before: whoever casts next, and a fifth who does, are drawn with the same one.
  walk.castNear(new THREE.Vector3(), (material) => lit.add(material));
  expect(finishes()).toEqual(built);
  for (const id of idsOf(looks[0] ?? "", 9).slice(3)) walk.receive(id, peer(id), 0);
  step();
  walk.castNear(new THREE.Vector3(), (material) => lit.add(material));
  expect(pieces(casting())).toBe(2 * 8);
  expect(finishes()).toEqual(built);
  expect(lost).not.toHaveBeenCalled();
  walk.dispose();
  expect(lost).toHaveBeenCalledTimes(built.size);
});

it("keeps the crowd's own bend once the sun's cascades light it", () => {
  const { walk } = room();
  walk.receive("0", peer("0"), 0);
  const sun = new SunCsmController();
  sun.sync({ scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000), sunDirection: new THREE.Vector3(1, 2, 0.5), sunColorHex: 0xffffff, sunIntensity: 2, cascades: 3, maxFarM: 120, shadowMapSize: 1024, enabled: true });
  const lit: THREE.Material[] = [];
  walk.castNear(new THREE.Vector3(), (material) => { sun.setupMaterial(material); lit.push(material); });
  expect(lit).toHaveLength(2);
  for (const material of lit) {
    const shader = compiled(material);
    expect(shader.vertexShader).toContain("mat3(crowdBend()) * objectNormal");
    expect(shader.uniforms).toHaveProperty("CSM_cascades");
  }
  sun.dispose();
  walk.dispose();
});
