/** @jest-environment node */
import * as THREE from "three";
import { ModelViewer3D } from "../src/viewer";

test("moving the origin marker updates its overlay without saying the camera moved", () => {
  const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  Object.assign(viewer, {
    mode: "3d", origin: new THREE.Object3D(), originAxes: new THREE.Object3D(),
    cameraListeners: new Set(), cameraSettledListeners: new Set(), resizeListeners: new Set(),
  });
  // The editor's rule: the camera moves from the first change until it settles. Nothing settles after a marker move.
  let still = true;
  const overlay = jest.fn();
  viewer.onCameraChange(() => { still = false; });
  viewer.onCameraSettled(() => { still = true; });
  viewer.onProjectionChange(overlay);
  viewer.setOriginGizmo([1, 2, 3], true);
  expect(overlay).toHaveBeenCalledTimes(1);
  expect(still).toBe(true);
});
