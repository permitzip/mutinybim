import {
  DEFAULT_SETTINGS,
  architecturalOcclusionOf,
  architecturalSurfaceIndexOf,
  asElementId,
  builtinPartType,
  executeCommand,
  hexColorToLrv,
  isGlazingMaterial,
  materialDiffuseReflectance,
  materialVisibleTransmittance,
  pointInPolygon2D,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from "../src/index";

const FT = 304.8;

function runCmds(initial: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let m = initial;
      for (const cmd of commands) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
        m = res.model;
      }
      return m;
    },
  );
}

function baseModel(): ModelState {
  return runCmds(
    {
      modelId: "spatial-occlusion-test",
      revision: 0 as Revision,
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    },
    [{ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }],
  );
}

describe("bim-kernel spatial-occlusion primitive", () => {
  it("carries architecturalOcclusionOf and architecturalSurfaceIndexOf in O(1) across non-architectural edits and invalidates on wall edits", () => {
    const troffer = builtinPartType("builtin:troffer-2x4-led@1")!;
    const m1 = runCmds(baseModel(), [
      { type: "save_part_types", types: [{ typeId: troffer.id, definition: troffer.definition }] },
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          { wallId: "w-mid", start: { x: 10 * FT, y: 0 }, end: { x: 10 * FT, y: 20 * FT }, thicknessMm: 150, heightMm: 3000 },
        ],
        rooms: [],
        openings: [],
        casework: [],
      },
      {
        type: "place_part",
        partId: "f-1",
        typeId: troffer.id,
        levelId: "L1",
        position: { x: 5 * FT, y: 10 * FT },
        offsetMm: 9 * FT,
        mark: "F-1",
      },
    ]);

    const occ1 = architecturalOcclusionOf(m1);
    const surf1 = architecturalSurfaceIndexOf(m1);

    // Moving a luminaire must NOT invalidate architectural occlusion or surface indexes
    const m2 = runCmds(m1, [{ type: "move_elements", ids: [asElementId("f-1")], delta: { x: 300, y: 0 } }]);
    expect(architecturalOcclusionOf(m2)).toBe(occ1);
    expect(architecturalSurfaceIndexOf(m2)).toBe(surf1);

    // Adding a wall MUST invalidate both indexes
    const m3 = runCmds(m2, [
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          { wallId: "w-extra", start: { x: 20 * FT, y: 0 }, end: { x: 20 * FT, y: 20 * FT }, thicknessMm: 150, heightMm: 3000 },
        ],
        rooms: [],
        openings: [],
        casework: [],
      },
    ]);
    const occ3 = architecturalOcclusionOf(m3);
    const surf3 = architecturalSurfaceIndexOf(m3);
    expect(occ3).not.toBe(occ1);
    expect(surf3).not.toBe(surf1);
    expect(occ3.walls.length).toBe(2);
    expect(surf3.walls.length).toBe(2);
  });

  it("isBoxOccludedFromPoint is exact: culls behind solid full-height opaque walls and never false-culls openings, glazing, stub walls, or knee walls", () => {
    // 1. Solid full-height opaque wall at x = 10 ft, y in [0, 20 ft], height = 3000 mm
    const solidModel = runCmds(baseModel(), [
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          { wallId: "w-solid", start: { x: 10 * FT, y: 0 }, end: { x: 10 * FT, y: 20 * FT }, thicknessMm: 150, heightMm: 3000 },
        ],
        rooms: [],
        openings: [],
        casework: [],
      },
    ]);
    const occSolid = architecturalOcclusionOf(solidModel);
    // Box in Room A ([1 ft, 9 ft] x [2 ft, 18 ft], z = 762 mm) vs source in Room B at (15 ft, 10 ft, 2743 mm)
    expect(occSolid.isBoxOccludedFromPoint(1 * FT, 9 * FT, 2 * FT, 18 * FT, 762, 762, 15 * FT, 10 * FT, 2743)).toBe(true);
    // Source inside Room A cannot be occluded by wall outside the box
    expect(occSolid.isBoxOccludedFromPoint(1 * FT, 9 * FT, 2 * FT, 18 * FT, 762, 762, 5 * FT, 10 * FT, 2743)).toBe(false);
    // Verify every corner ray actually has transmittance === 0
    for (const cx of [1 * FT, 9 * FT]) {
      for (const cy of [2 * FT, 18 * FT]) {
        expect(occSolid.rayTransmittance(cx, cy, 762, 15 * FT, 10 * FT, 2743)).toBe(0);
      }
    }

    // 2. Same wall with a window opening punched into it -> MUST NOT cull
    const windowModel = runCmds(baseModel(), [
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          { wallId: "w-win", start: { x: 10 * FT, y: 0 }, end: { x: 10 * FT, y: 20 * FT }, thicknessMm: 150, heightMm: 3000 },
        ],
        rooms: [],
        openings: [
          { openingId: "win-1", wallId: "w-win", kind: "window", offsetMm: 10 * FT, widthMm: 1200, heightMm: 1500 },
        ],
        casework: [],
      },
    ]);
    const occWin = architecturalOcclusionOf(windowModel);
    expect(occWin.isBoxOccludedFromPoint(1 * FT, 9 * FT, 2 * FT, 18 * FT, 762, 762, 15 * FT, 10 * FT, 2743)).toBe(false);
    expect(occWin.rayTransmittance(5 * FT, 10 * FT, 1500, 15 * FT, 10 * FT, 1500)).toBeGreaterThan(0.5);

    // 3. Glazed curtain wall -> MUST NOT cull
    const glassModel = runCmds(baseModel(), [
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          {
            wallId: "w-glass",
            start: { x: 10 * FT, y: 0 },
            end: { x: 10 * FT, y: 20 * FT },
            thicknessMm: 150,
            heightMm: 3000,
            wallType: "Exterior Curtain Wall",
          },
        ],
        rooms: [],
        openings: [],
        casework: [],
      },
    ]);
    const occGlass = architecturalOcclusionOf(glassModel);
    expect(occGlass.isBoxOccludedFromPoint(1 * FT, 9 * FT, 2 * FT, 18 * FT, 762, 762, 15 * FT, 10 * FT, 2743)).toBe(false);
    expect(occGlass.rayTransmittance(5 * FT, 10 * FT, 762, 15 * FT, 10 * FT, 2743)).toBeGreaterThan(0.5);

    // 4. Partial-length stub wall (ends at y = 10 ft so top corner can see around it) -> MUST NOT cull
    const stubModel = runCmds(baseModel(), [
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          { wallId: "w-stub", start: { x: 10 * FT, y: 0 }, end: { x: 10 * FT, y: 10 * FT }, thicknessMm: 150, heightMm: 3000 },
        ],
        rooms: [],
        openings: [],
        casework: [],
      },
    ]);
    expect(
      architecturalOcclusionOf(stubModel).isBoxOccludedFromPoint(1 * FT, 9 * FT, 2 * FT, 18 * FT, 762, 762, 15 * FT, 10 * FT, 2743),
    ).toBe(false);

    // 5. Low knee wall (height = 1200 mm < source z = 2743 mm) -> MUST NOT cull
    const kneeModel = runCmds(baseModel(), [
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          { wallId: "w-knee", start: { x: 10 * FT, y: 0 }, end: { x: 10 * FT, y: 20 * FT }, thicknessMm: 150, heightMm: 1200 },
        ],
        rooms: [],
        openings: [],
        casework: [],
      },
    ]);
    expect(
      architecturalOcclusionOf(kneeModel).isBoxOccludedFromPoint(1 * FT, 9 * FT, 2 * FT, 18 * FT, 762, 762, 15 * FT, 10 * FT, 2743),
    ).toBe(false);
  });

  it("exposes shared optical material helpers, pointInPolygon2D, and local surface wall queries", () => {
    expect(hexColorToLrv("#ffffff")).toBe(0.92);
    expect(hexColorToLrv("#000000")).toBe(0.04);
    expect(isGlazingMaterial({ id: "m.glass", name: "Clear Glass", category: "glazing", color: "#cde8f5" })).toBe(true);
    expect(
      materialVisibleTransmittance({
        id: "m.glass",
        name: "Clear Glass",
        category: "glazing",
        color: "#cde8f5",
        visibleTransmittance: 0.78,
      }),
    ).toBe(0.78);
    expect(
      materialDiffuseReflectance({ id: "m.paint", name: "White Paint", category: "finish", color: "#ffffff", reflectance: 0.85 }, 0.5),
    ).toBe(0.85);
    const square = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 1000 },
      { x: 0, y: 1000 },
    ];
    expect(pointInPolygon2D(500, 500, square)).toBe(true);
    expect(pointInPolygon2D(1500, 500, square)).toBe(false);

    const m = runCmds(baseModel(), [
      {
        type: "add_architecture",
        levelId: "L1",
        walls: [
          { wallId: "w-near", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thicknessMm: 150, heightMm: 3000 },
          { wallId: "w-far", start: { x: 50_000, y: 50_000 }, end: { x: 54_000, y: 50_000 }, thicknessMm: 150, heightMm: 3000 },
        ],
        rooms: [],
        openings: [],
        casework: [],
      },
    ]);
    const surfaces = architecturalSurfaceIndexOf(m);
    const near = surfaces.queryWallsInBox(-500, 4500, -500, 500);
    expect(near.map((w) => w.id)).toEqual(["w-near"]);
  });
});
