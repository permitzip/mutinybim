/**
 * @jest-environment jsdom
 *
 * How close the 3D camera starts to draw. The limit moves out with the nearest thing in view, so
 * a roof's thin layers stay apart in the depth buffer from far away. It may never cut anything off.
 */
import * as THREE from "three";
import { IdlePace } from "../src/idle-pace";
import { CLOSEST_NEAR_M, drawWithNearLimit, nearLimit } from "../src/near-limit";
import { ModelViewer3D } from "../src/viewer";

const noop = () => undefined;
const plain = new THREE.MeshBasicMaterial();

function cameraAt(eye: THREE.Vector3Tuple, target: THREE.Vector3Tuple = [0, 0, 0], aspect = 1.5): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, aspect, CLOSEST_NEAR_M, 3000);
  camera.position.set(...eye);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  return camera;
}

function box(size: THREE.Vector3Tuple, at: THREE.Vector3Tuple = [0, 0, 0]): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), plain);
  mesh.position.set(...at);
  return mesh;
}

function sceneOf(...objects: THREE.Object3D[]): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(...objects);
  scene.updateMatrixWorld();
  return scene;
}

describe("the viewer's own frame", () => {
  /** One frame of the viewer: the near limit each pass was drawn with. */
  function frame(camera: THREE.Camera, scene: THREE.Scene, more: object = {}): number[] {
    const drawnWith: number[] = [];
    const render = (_: THREE.Scene, cam: THREE.PerspectiveCamera) => { drawnWith.push(cam.near); };
    let now = 0;
    const view = Object.assign(Object.create(ModelViewer3D.prototype) as object, {
      mode: "3d", visualStyle: "shaded", activeBackend: null, realisticStyle: null, pace: new IdlePace(undefined, () => (now += 1000)), renderDirty: true, referenceMaterialFrames: 0,
      controls: { update: noop, getTarget: noop }, stepWalk: noop, camera: () => camera, perspective: camera, size: () => ({ width: 800, height: 600 }), scene,
      origin: { visible: false, position: new THREE.Vector3() }, originAxes: {}, cropOutline: { object: { visible: true } }, planarReflectionController: { activePlaneCount: () => 0 },
      lastRenderedCamPos: new THREE.Vector3(), lastRenderedCamQuat: new THREE.Quaternion(), lastRenderedZoom: 1,
      toneNewReferenceMaterials: noop, fpsWindow: [], frameCount: 0, options: {}, renderer: { render, info: { reset: noop }, clippingPlanes: [] }, ...more,
    });
    (view as unknown as { tick(): void }).tick();
    return drawnWith;
  }
  const roof = () => sceneOf(box([24, 0.2, 16]));

  it("draws a roof seen from 60 m with the limit well out, and everything after it as before", () => {
    const camera = cameraAt([0, 40, 45]);
    const [model, cropOutline] = frame(camera, roof());
    expect(model).toBeGreaterThan(3);
    // The crop box outline is drawn over the model, and may be nearer than any of it.
    expect(cropOutline).toBe(CLOSEST_NEAR_M);
    // Picking and linked models read the camera between frames.
    expect(camera.near).toBe(CLOSEST_NEAR_M);
    expect(camera.projectionMatrix.equals(cameraAt([0, 40, 45]).projectionMatrix)).toBe(true);
  });

  it("draws a moved object in its new place in the same frame, with its matrices worked out once", () => {
    const part = box([1, 1, 1]);
    const camera = cameraAt([0, 40, 45]);
    const scene = sceneOf(new THREE.Group().add(part));
    const drawn: object[] = [];
    const render = (what: THREE.Scene, { near }: THREE.PerspectiveCamera) => {
      if (what === scene) drawn.push({ x: part.matrixWorld.elements[12], again: scene.matrixWorldAutoUpdate, atTheClosest: near === CLOSEST_NEAR_M });
    };
    const more = { overlayScene: new THREE.Scene(), renderer: { render, info: { reset: noop }, clippingPlanes: [] } };
    frame(camera, scene, more);
    part.position.set(7, 39.5, 44);
    camera.position.x = 7;
    frame(camera, scene, more);
    expect(drawn).toEqual([{ x: 0, again: false, atTheClosest: false }, { x: 7, again: false, atTheClosest: true }]);
    expect(scene.matrixWorldAutoUpdate).toBe(true);
  });

  it("keeps the closest limit in first person, where the hands are", () => {
    const walk = { gameWalkOn: true, gameWalk: { step: noop }, walkPlay: { step: noop }, avatars: { step: noop, group: {} } };
    expect(frame(cameraAt([0, 40, 45]), roof(), walk)[0]).toBe(CLOSEST_NEAR_M);
  });

  it("leaves a parallel view alone", () => {
    const camera = new THREE.OrthographicCamera(-50, 50, 50, -50, -5000, 5000);
    expect(frame(camera, roof())).toEqual([-5000, -5000]);
  });
});

it("puts the camera's own limit back when a drawing fails", () => {
  const camera = cameraAt([0, 0, 60]);
  expect(() => drawWithNearLimit(sceneOf(box([1, 1, 1])), camera, () => { throw new Error("lost"); })).toThrow("lost");
  expect(camera.near).toBe(CLOSEST_NEAR_M);
});

describe("what holds the limit in", () => {
  const far = () => box([10, 10, 10]);
  const near = (scene: THREE.Scene, camera = cameraAt([0, 0, 60])) => nearLimit(scene, camera);
  const away = near(sceneOf(far()));

  it("goes out for a far model", () => {
    expect(away).toBeGreaterThan(5);
  });

  it.each<[string, () => THREE.Object3D]>([
    ["a wall close by", () => box([1, 1, 0.2], [0, 0, 59])],
    ["a room around the camera", () => box([40, 3, 200])],
    ["a marker close by", () => { const sprite = new THREE.Sprite(); sprite.position.set(0, 0, 59.2); return sprite; }],
    ["a line that runs past the camera", () => new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0.1, 0.1, -800), new THREE.Vector3(0.1, 0.1, 800)]), new THREE.LineBasicMaterial())],
    ["a dot", () => new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 59.5)]), new THREE.PointsMaterial())],
    ["one tree of many", () => {
      const trees = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), plain, 2);
      trees.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -40));
      trees.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, 59));
      return trees;
    }],
    ["a small part inside a scaled and turned group", () => {
      const group = new THREE.Group();
      group.position.set(0, 0, 59);
      group.rotation.set(0.3, 0.7, 0.2);
      group.scale.set(0.01, 0.02, 0.01);
      return group.add(new THREE.Group().add(box([50, 20, 50])));
    }],
  ])("%s", (_, object) => {
    expect(near(sceneOf(far(), object()))).toBe(CLOSEST_NEAR_M);
  });

  it("the ground under the camera", () => {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), plain);
    ground.rotation.x = -Math.PI / 2;
    const limit = nearLimit(sceneOf(ground), cameraAt([0, 16, 60]));
    expect(limit).toBeGreaterThan(1);
    expect(limit).toBeLessThan(16 / 4);
  });

  it("nothing hidden, behind the camera, out of view or empty, and not the sky", () => {
    const hidden = new THREE.Group().add(box([1, 1, 1], [0, 0, 59]));
    hidden.visible = false;
    const sky = box([1, 1, 1]);
    sky.scale.setScalar(450_000);
    sky.userData.isPhysicalSky = true;
    const others = [hidden, sky, box([1, 1, 1], [0, 0, 62]), box([1, 1, 1], [30, 0, 58]), new THREE.Mesh(new THREE.BufferGeometry(), plain)];
    expect(near(sceneOf(far(), ...others))).toBe(away);
    expect(near(sceneOf(...others))).toBe(CLOSEST_NEAR_M);
  });

  it("room for a highlight, which marks what it touches 0.75 m nearer", () => {
    for (let gap = 0.9; gap < 20; gap += 0.05) expect(near(sceneOf(box([0.1, 0.1, 0.1], [0, 0, 60 - gap - 0.05])))).toBeLessThanOrEqual(gap - 0.75 + 1e-9);
  });
});

it("cuts nothing off, wherever the camera is", () => {
  let seed = 7;
  const random = (low: number, high: number) => { seed = (seed * 48271) % 2147483647; return low + (seed / 2147483647) * (high - low); };
  const point = new THREE.Vector3();
  let seen = 0, moved = 0;
  for (let round = 0; round < 400; round++) {
    const spread = random(2, 80);
    const solids = Array.from({ length: 6 }, () => {
      const mesh = box([random(0.1, 20), random(0.1, 4), random(0.1, 20)], [random(-spread, spread), random(-spread, spread) / 4, random(-spread, spread)]);
      mesh.rotation.set(random(-1, 1), random(-3, 3), random(-1, 1));
      mesh.scale.set(random(0.5, 2), random(0.5, 2), random(0.5, 2));
      return mesh;
    });
    const scene = sceneOf(...solids);
    const camera = cameraAt([random(-100, 100), random(-5, 60), random(-100, 100)], [random(-spread, spread), 0, random(-spread, spread)], random(0.5, 3));
    const limit = nearLimit(scene, camera);
    if (limit > CLOSEST_NEAR_M) moved++;
    for (const solid of solids) for (let i = 0; i < 60; i++) {
      // A point on one of the box's faces, as it lands on screen.
      point.set(random(-0.5, 0.5), random(-0.5, 0.5), random(-0.5, 0.5));
      point.setComponent(i % 3, i % 2 ? 0.5 : -0.5);
      const { width, height, depth } = (solid.geometry as THREE.BoxGeometry).parameters;
      point.multiply(new THREE.Vector3(width, height, depth)).applyMatrix4(solid.matrixWorld);
      const deep = -point.clone().applyMatrix4(camera.matrixWorldInverse).z;
      point.project(camera);
      if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) continue;
      seen++;
      if (deep < limit * 2) throw new Error(`round ${round}: something ${deep} m deep, limit ${limit}`);
    }
  }
  expect(seen).toBeGreaterThan(5000);
  expect(moved).toBeGreaterThan(200);
});
