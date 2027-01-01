/** @jest-environment jsdom */
import * as THREE from "three";
import { SCAN_LIMITS } from "@permitzip/bim-kernel";
import { ScanDisplay, type ScanOverlay } from "../src/scan-overlay";
import { isPoints } from "../src/scene-objects";
import { ModelViewer3D } from "../src/viewer";
import { headlessViewer } from "./headless-viewer";
import { AHEAD, leave, walkIn } from "./wall-walk";

jest.mock("three", () => (jest.requireActual("./headless-viewer") as typeof import("./headless-viewer")).headlessThree(jest.requireActual("three")));
jest.mock("@thatopen/fragments", () => (jest.requireActual("./headless-viewer") as typeof import("./headless-viewer")).headlessFragments());

const sample: ScanOverlay = { pointsMm: Object.freeze([1000, 2000, 3000, -500, -250, 125]), sizePx: 3, opacity: 0.7, xray: false };

function fixture() {
  const { viewer, pass, dispose } = headlessViewer(ModelViewer3D);
  const frames: THREE.Points[] = [];
  const render = jest.spyOn(viewer.renderer, "render").mockImplementation((scene) => {
    if (scene !== viewer.scene) return;
    for (const object of scene.children) if (isPoints(object)) frames.push(object);
  });
  const draw = () => {
    frames.length = 0;
    render.mockClear();
    pass(1 / 60);
    expect(render).toHaveBeenCalled();
    expect(viewer.scene.children.filter(isPoints)).toHaveLength(0);
    return frames;
  };
  const points = () => {
    expect(draw()).toHaveLength(1);
    const frame = frames[0];
    if (!frame) throw new Error("Expected a scan frame");
    return frame;
  };
  return { viewer, dispose, draw, points };
}

test("the interactive camera draws one unpickable sample in scene metres using the model's clipping planes", () => {
  const { viewer, dispose, points, draw } = fixture();
  try {
    viewer.setScanOverlay(sample);
    const cloud = points();
    const position = cloud.geometry.getAttribute("position");
    expect(Array.from(position.array)).toEqual([1, 3, -2, -0.5, 0.125, 0.25]);
    expect(cloud.material).toMatchObject({ size: 3, sizeAttenuation: false, opacity: 0.7, transparent: true, depthTest: true, depthWrite: false });
    const ray = new THREE.Raycaster(new THREE.Vector3(1, 3, 0), new THREE.Vector3(0, 0, -1));
    expect(ray.intersectObject(cloud)).toEqual([]);
    viewer.setSectionBox(new THREE.Box3(new THREE.Vector3(0, 0, -5), new THREE.Vector3(5, 5, 0)));
    viewer.setCropBox({ center: { x: 1000, y: 2000, z: 3000 }, halfSize: { x: 800, y: 900, z: 1000 }, rotationDeg: 30 }, { crop: true, show: true });
    viewer.setScanOverlay({ ...sample, sizePx: 7, opacity: 0.4, xray: true });
    const changed = points();
    expect(changed).toBe(cloud);
    expect(changed.geometry.getAttribute("position")).toBe(position);
    expect(changed.material).toMatchObject({ size: 7, opacity: 0.4, depthTest: false, depthWrite: false });
    expect(viewer.renderer.clippingPlanes).toHaveLength(12);
    expect(viewer.renderer.clippingPlanes.every(p => p.distanceToPoint(new THREE.Vector3(1, 3, -2)) > 0)).toBe(true);
    viewer.setScanOverlay(null);
    expect(draw()).toHaveLength(0);
  } finally {
    dispose();
  }
});

test("the sample stays off plans and walks and returns to the same 3D view", () => {
  const { viewer, dispose, points, draw } = fixture();
  try {
    viewer.setScanOverlay(sample);
    const initial = points();
    viewer.setWalk(true);
    expect(viewer.walking()).toBe(true);
    expect(draw()).toHaveLength(0);
    viewer.setWalk(false);
    viewer.setMode("plan", 1200);
    expect(draw()).toHaveLength(0);
    viewer.setMode("3d");
    expect(points()).toBe(initial);
  } finally {
    dispose();
  }
});

test("an asynchronous scan arriving during a walk never enters the live frame or a walk photo", async () => {
  const { viewer, pass, canvas } = walkIn([0, 0], [0, 5000], "metric", AHEAD);
  try {
    const render = jest.spyOn(viewer.renderer, "render").mockImplementation(scene => {
      expect(scene.getObjectByName("Scan sample")).toBeUndefined();
    });
    viewer.setScanOverlay(sample);
    pass(0.1);
    expect(render).toHaveBeenCalled();
    render.mockClear();
    const png = new Blob(["photo"], { type: "image/png" });
    jest.spyOn(canvas, "toBlob").mockImplementation(save => save(png));
    await expect(viewer.captureWalkPhoto()).resolves.toBe(png);
    expect(render).toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
    leave();
  }
});

test("replacement, clearing and closing release each buffer and material once", () => {
  const { viewer, dispose, points } = fixture();
  const watches: jest.SpyInstance[] = [];
  try {
    for (const offset of [0, 10, 20]) {
      viewer.setScanOverlay({ ...sample, pointsMm: [offset, 0, 0] });
      const cloud = points();
      if (Array.isArray(cloud.material)) throw new Error("Expected one scan material");
      watches.push(jest.spyOn(cloud.geometry, "dispose"), jest.spyOn(cloud.material, "dispose"));
      if (offset === 10) viewer.setScanOverlay(null);
    }
  } finally {
    dispose();
  }
  for (const watch of watches) expect(watch).toHaveBeenCalledTimes(1);
});

test("a full sample shares its buffer across display changes and detaches even when the draw fails", () => {
  const scene = new THREE.Scene(), ink = new THREE.Color();
  const pointsMm = new Array<number>(SCAN_LIMITS.samplePoints * 3).fill(10);
  const display = ScanDisplay.update(null, { ...sample, pointsMm });
  if (!display) throw new Error("Expected the full sample");
  try {
    expect(() => display.draw(scene, ink, () => {
      expect(scene.children).toHaveLength(1);
      const cloud = scene.children[0];
      if (!cloud || !isPoints(cloud)) throw new Error("Expected one point buffer");
      expect(cloud.geometry.getAttribute("position").array.byteLength).toBe(720_000);
      throw new Error("Draw failed");
    })).toThrow("Draw failed");
    expect(scene.children).toHaveLength(0);
    expect(ScanDisplay.update(display, { ...sample, pointsMm, xray: true })).toBe(display);
    for (const bad of [[1, 2], [1, NaN, 2], [0, 0, SCAN_LIMITS.extentMm + 1], [...pointsMm, 0, 0, 0]]) {
      expect(() => ScanDisplay.update(display, { ...sample, pointsMm: bad })).toThrow(RangeError);
    }
    expect(() => ScanDisplay.update(display, { ...sample, opacity: NaN })).toThrow(RangeError);
    expect(() => ScanDisplay.update(display, { ...sample, sizePx: 0 })).toThrow(RangeError);
    expect(ScanDisplay.update(display, { ...sample, pointsMm })).toBe(display);
  } finally {
    display.dispose();
  }
});
