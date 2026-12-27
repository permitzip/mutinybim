/**
 * @jest-environment jsdom
 *
 * A finish has a real size: 1.5 m of a floor holds one tile of a pattern that
 * covers 1.5 m, however large the floor is and however it is drawn.
 */
import * as THREE from "three";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { KeptDraws } from "../src/kept-draws";
import { DEFAULT_ELEVATIONS } from "../src/native-geometry";
import { clearPbrTextureCache } from "../src/pbr-textures";
import { clearProceduralTextureCache, layPrimitiveAtRealSize } from "../src/procedural-textures";
import { SolidBatch } from "../src/solid-batch";
import { ModelViewer3D } from "../src/viewer";
import { ViewerPalette } from "../src/viewer-colors";
import { buildProceduralGlb, glbToDataUri, VisualAssetManager, type FinishById } from "../src/visual-assets";

installFirstPartyAddOns();

const context = new Proxy({}, {
  get: (_target, name) => (name === "createImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => undefined),
  set: () => true,
});
beforeEach(() => {
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context) as unknown as HTMLCanvasElement["getContext"]);
});
afterEach(() => {
  clearProceduralTextureCache();
  clearPbrTextureCache();
  jest.restoreAllMocks();
});

/** Meters covered by one whole u and v, over the longest edge of a shape as it stands. */
function metersPerTile(geometry: THREE.BufferGeometry, matrix = new THREE.Matrix4()): number {
  const { position, uv } = geometry.attributes;
  const at = [new THREE.Vector3(), new THREE.Vector3()] as const, lay = [new THREE.Vector2(), new THREE.Vector2()] as const;
  let longest = 0, tile = 0;
  const count = geometry.index?.count ?? position!.count;
  for (let i = 0; i < count; i++) {
    [i, i - (i % 3) + ((i + 1) % 3)].forEach((corner, k) => {
      const v = geometry.index?.getX(corner) ?? corner;
      at[k as 0 | 1].fromBufferAttribute(position!, v).applyMatrix4(matrix);
      lay[k as 0 | 1].fromBufferAttribute(uv as THREE.BufferAttribute, v);
    });
    const length = at[0].distanceTo(at[1]);
    if (length > longest) [longest, tile] = [length, length / lay[0].distanceTo(lay[1])];
  }
  return tile;
}

/** The real authored draw of one 12 × 9 m floor, without a WebGL context. */
function floor(visualStyle: "realistic" | "shaded", groupSolids: boolean): number {
  const m = twoLevels("floor");
  m.ok({
    type: "create_element", elementId: "floor", kind: "slab", levelId: "L1", size: { thicknessMm: 200 }, values: { "material.id": "architecture.terrazzo" },
    placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 9000 }, { x: 0, y: 9000 }] },
  });
  const view = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const nativeRoot = new THREE.Group();
  const noop = () => undefined;
  Object.assign(view, {
    options: { groupSolids }, nativeRoot, materials: new Map(), authoredDraw: 0, selectedRoot: new THREE.Group(), groupRoot: new THREE.Group(), travelGhostRoot: new THREE.Group(), mode: "3d", visualStyle,
    nativeEntries: [], nativeEntriesByElement: new Map(), piecesByElement: new Map(), keptDraws: new KeptDraws(), solidsById: new Map(),
    palette: new ViewerPalette(), referencePickRoot: new THREE.Group(), elevations: DEFAULT_ELEVATIONS, hiddenGroups: new Set(), hiddenElements: new Set(), fragments: { update: noop },
    markPlanFootprintsStale: noop, drawHighlight: noop, drawPlanSymbols: noop, drawCadUnderlays: noop, invalidateShadows: noop, refreshOrbitFallback: noop,
  });
  view.setAuthored(m.head);
  const [drawn] = nativeRoot.children;
  if (drawn instanceof SolidBatch) return metersPerTile(drawn.geometry, drawn.getMatrixAt(0, new THREE.Matrix4()));
  return metersPerTile((drawn as THREE.Mesh).geometry);
}

it.each([true, false])("has a Realistic floor's finish at its real size (drawn together: %s), and leaves the Shaded one as it was", (together) => {
  expect(floor("realistic", together)).toBeCloseTo(1.5, 2);
  expect(floor("shaded", together)).toBeGreaterThan(10);
});

it("lays pipes at real size too", () => {
  const pipe = new THREE.CylinderGeometry(0.3, 0.3, 6, 24);
  layPrimitiveAtRealSize(pipe);
  expect(metersPerTile(pipe)).toBeCloseTo(1.5, 1);
});

describe("an asset file whose mesh names a finish", () => {
  const box = new THREE.BoxGeometry(3, 0.05, 0.6);
  const look = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.5 } as const;
  const shape = {
    positions: new Float32Array(box.attributes.position!.array), normals: new Float32Array(box.attributes.normal!.array), indices: new Uint32Array(box.index!.array),
  };
  const uri = glbToDataUri(buildProceduralGlb([
    { name: "top", ...shape, material: { name: "wood", ...look, finish: "studio.elm" } },
    { name: "legs", ...shape, material: { name: "steel", ...look } },
    { name: "unknown", ...shape, material: { name: "other", ...look, finish: "studio.gone" } },
  ]));
  const elm = new THREE.MeshStandardMaterial();

  async function mounted(finishById?: FinishById): Promise<THREE.Mesh[]> {
    const manager = new VisualAssetManager();
    const root = new THREE.Group();
    await new Promise<void>((done) => {
      manager.mount(root, "table", { format: "glb", uri, scale: 2 }, { position: [0, 0, 0], yawRad: 0 }, done, undefined, finishById);
    });
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => { if (o instanceof THREE.Mesh) meshes.push(o); });
    return meshes;
  }

  it("wears it at real size, with the grain along a top's length, and leaves the other meshes alone", async () => {
    const [top, legs, unknown] = await mounted((id) => (id === "studio.elm" ? elm : undefined));
    expect(top!.material).toBe(elm);
    expect(metersPerTile(top!.geometry, new THREE.Matrix4().makeScale(2, 2, 2))).toBeCloseTo(1.5, 2);
    const { position, uv, normal } = top!.geometry.attributes;
    for (let i = 0; i < position!.count; i++) if (normal!.getY(i) > 0.9) expect(uv!.getY(i)).toBeCloseTo((position!.getX(i) * 2) / 1.5, 4);
    expect((legs!.material as THREE.Material).name).toBe("steel");
    expect((unknown!.material as THREE.Material).name).toBe("other");
    expect(legs!.geometry.attributes.uv).toBeUndefined();
  });

  it("keeps the file's own look in the other styles", async () => {
    const [top] = await mounted();
    expect((top!.material as THREE.Material).name).toBe("wood");
    expect(top!.geometry.attributes.uv).toBeUndefined();
  });
});
