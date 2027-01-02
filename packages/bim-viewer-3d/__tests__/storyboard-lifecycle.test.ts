/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";
import { asElementId, createFlythroughSampler, flythroughSchema, UsableIndex } from "@permitzip/bim-kernel";
import { DEFAULT_ATMOSPHERE_STATE } from "../src/atmosphere-controller";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { flythroughTimeline } from "../src/flythrough-storyboard";
import { elementSolids, type Solid } from "../src/native-geometry";
import { ModelViewer3D } from "../src/viewer";

installFirstPartyAddOns();

const cropBox3d = { center: { x: 0, y: 0, z: 1200 }, halfSize: { x: 5000, y: 5000, z: 1200 }, rotationDeg: 0 };
const shots = [-3000, 1200].map((y, i) => ({
  timeSec: i * 5, eyeMm: { x: 0, y, z: 1550 }, targetMm: { x: 0, y: y + 4000, z: 1520 }, fovDeg: 55,
}));
const sweep = flythroughSchema.parse({
  fps: 10, sceneEffect: { kind: "material_sweep" }, shots: shots.map((shot, i) => ({ ...shot, cropBox3d, finishReveal: i })),
});
const arrival = flythroughSchema.parse({ fps: 10, shots, sceneEffect: { kind: "arrival", openingId: "door" } });

// Exercise the real mode, plan camera, storyboard and export lifecycle without a GPU or DOM.
function fromPlan() {
  const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const noop = () => {};
  const controls = () => ({
    enabled: true, mouseButtons: {}, touches: {}, dispose: noop, setPointerBlocked: noop,
    getTarget: (v: THREE.Vector3) => v.set(2, 0, -1), setTarget: noop, setLookAt: noop, zoomTo: noop,
  });
  const floor: Solid = { elementId: asElementId("floor"), version: 1, shape: "box", group: "slab", center: [0, 0.58, 0], size: [10, 0.1, 10], yaw: 0 };
  const state = {
    mode: "plan", cutPlane: new THREE.Plane(new THREE.Vector3(0, -1, 0), 4.25),
    projection: "perspective", planUpDeg: 0, controls: controls(), makeControls: controls, pointerClaims: new Set(),
    perspective: new THREE.PerspectiveCamera(), ortho: new THREE.OrthographicCamera(), orthoView: new THREE.OrthographicCamera(),
    last3dTarget: new THREE.Vector3(), atmosphere: DEFAULT_ATMOSPHERE_STATE, visualStyle: "shaded",
    scene: new THREE.Scene(), palette: {}, references: new Map(), fragments: { models: { materials: { list: new Map() } }, update: noop },
    walk: { stop: noop }, releaseCameraMode: noop, setSunCastShadow: noop, setPlanCategoriesVisible: noop,
    sync3dLayerVisibility: noop, syncDrawingState: noop, syncCropCaps: noop, applyClipping: noop, placeMarkers: noop,
    refreshOrbitFallback: noop, drawPlanSymbols: noop, drawCadUnderlays: noop, authoredBox: () => new THREE.Box3(),
    finishDrawing: noop, restoreWalkBuffer: noop, invalidateShadows: noop, resize: noop, captures: 0,
    previewCameraPose: noop, renderScene: noop, size: () => ({ width: 10, height: 10 }),
    renderer: { getSize: () => new THREE.Vector2(10, 10), setSize: noop, domElement: {}, getPixelRatio: () => 1 },
    getCropBoxState: () => ({ box: null }), setCropBox: noop, setVisualStyle: (style: string) => { state.visualStyle = style; },
    nativeRoot: new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())),
    lastSolids: [floor], finishOf: noop, boardCut: () => null, material: () => new THREE.MeshStandardMaterial(),
    usables: new UsableIndex(), walkEffects: { follow: noop },
  };
  Object.assign(viewer, state);
  return { viewer, state, cut: () => Reflect.get(viewer, "cutPlane") as THREE.Plane | null };
}

test.each(["success", "abort", "failed begin", "preview stop"])("restores plan mode and the original cut after %s", async outcome => {
  const { viewer, cut } = fromPlan();
  const before = viewer.planCameraState();
  if (outcome === "preview stop") {
    const effect = viewer.beginStoryboardScene(sweep);
    expect(viewer.getMode()).toBe("3d");
    effect?.restore();
    effect?.restore();
  } else if (outcome === "failed begin") {
    await expect(viewer.recordFlythroughStoryboard(arrival, { mode: "frames" })).rejects.toThrow(/no movable leaf/);
  } else {
    const controller = new AbortController();
    const recording = viewer.recordFlythroughStoryboard(sweep, {
      mode: "frames", signal: controller.signal,
      onFrame: () => {
        expect(viewer.getMode()).toBe("3d");
        if (outcome === "abort") controller.abort();
      },
    });
    if (outcome === "abort") await expect(recording).rejects.toMatchObject({ name: "AbortError" });
    else await expect(recording).resolves.toMatchObject({ frameCount: 50 });
  }
  expect(viewer.getMode()).toBe("plan");
  expect(viewer.planCameraState()).toEqual(before);
  expect(cut()?.constant).toBeCloseTo(4.25);
});

test.each([true, false])("the same fitting only clears the camera when the native mover takes it (fixed=%s)", fixed => {
  const { viewer, state } = fromPlan();
  const m = twoLevels("entrance");
  m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 },
    placement: { kind: "line", start: { x: -3000, y: 0 }, end: { x: 3000, y: 0 } } });
  m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "D", hostId: "wall", s: 3000, side: 1,
    size: { widthMm: 1400, heightMm: 2100 }, values: { "architecture.door_operation": "SINGLE_SWING_LEFT" } });
  const door = elementSolids(m.head.elements.door!, undefined, m.head);
  const fitting: Solid = { elementId: asElementId("bar"), version: 1, shape: "box", group: "generic", center: [0, 1.55, 0], size: [0.6, 0.08, 0.04], yaw: 0 };
  state.lastSolids.push(...door, fitting);
  const elements = fixed ? { ...m.head.elements, bar: { id: "bar", kind: "part", values: { "use.rides": false } } } : m.head.elements;
  const shown = { visible: true };
  Object.assign(viewer, {
    lastAuthored: { view: { ...m.head, elements } }, walkDoorColliders: new THREE.Group(),
    nativeEntriesByElement: new Map([["door", [{ object: shown }]]]), drawnNear: () => new Set(["bar"]),
    gameWalk: { colliderBuild: () => 0, setDoorMovers: () => {} },
    solidsById: new Map([["door", door], ["bar", [fitting]]]),
    hidePartForPreview: (id: string) => {
      if (id === "door") shown.visible = false;
      return [() => { shown.visible = true; }];
    },
  });
  if (fixed) expect(() => viewer.beginStoryboardScene(arrival)).toThrow(/obstructed/);
  else {
    const effect = viewer.beginStoryboardScene(arrival);
    expect(shown.visible).toBe(false);
    effect?.apply(createFlythroughSampler(arrival).sample(4));
    effect?.restore();
  }
  expect(shown.visible).toBe(true);
  expect(state.scene.children).toHaveLength(0);
  expect(viewer.getMode()).toBe("plan");
});

test.each([arrival, sweep])("reduced motion steps both preview and export at the midpoint for $sceneEffect.kind", story => {
  const preview = createFlythroughSampler(story, { reducedMotion: true });
  const exported = flythroughTimeline({ ...story, presentationTheme: { reducedMotion: "prefer_cuts" } });
  for (const t of [2.49, 2.5]) {
    const frame = preview.sample(t);
    const shot = story.shots[t < 2.5 ? 0 : 1]!;
    expect(exported.sample(t)).toEqual(frame);
    expect(frame.pose.eyeMm).toEqual(shot.eyeMm);
    expect(frame.finishReveal).toEqual(shot.finishReveal);
  }
  expect(createFlythroughSampler({ ...story, presentationTheme: { reducedMotion: "full" } }, { reducedMotion: true })
    .sample(2.5).pose.eyeMm).not.toEqual(story.shots[1]?.eyeMm);
});
