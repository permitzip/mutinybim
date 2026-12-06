import { describe, expect, it } from "@jest/globals";
import {
  asElementId,
  asRevision,
  checkUnderlayAlignment,
  DEFAULT_SETTINGS,
  executeCommand,
  withUpgradePolicy,
  type Command,
  type ModelState,
} from "@permitzip/bim-kernel";

function runAll(base: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () => {
    let m = base;
    for (const cmd of commands) {
      const res = executeCommand(m, cmd);
      if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.message}`);
      m = { ...res.model, revision: asRevision(m.revision + 1) };
    }
    return m;
  });
}

const WALL_LEN = 3000;
const WALL_T = 200;

function wallAt(y: number, id = "w"): Command {
  return {
    type: "create_element",
    elementId: id,
    kind: "wall",
    levelId: "L1",
    placement: { kind: "line", start: { x: 0, y }, end: { x: WALL_LEN, y } },
    size: { thicknessMm: WALL_T, heightMm: 3000 },
  };
}

function underlayWith(segments: [number, number, number, number, number][]): Command {
  return {
    type: "place_underlay",
    underlayId: "cad",
    levelId: "L1",
    source: { format: "dxf", provider: "local.cad", ref: "synthetic.dxf", name: "synthetic.dxf" },
    placement: { kind: "level", levelId: "L1" },
    calibration: { method: "cad_units", unit: "mm" },
    vectors: {
      layers: [{ name: "A-WALL" }, { name: "A-GRID" }],
      segments,
      bounds: { minX: -500, minY: -2000, maxX: 3500, maxY: 2000 },
    },
    displayMode: "background",
    colorMode: "halftone",
    opacityPct: 45,
  } as unknown as Command;
}

function base(segments: [number, number, number, number, number][], wallY = 0): ModelState {
  const m: ModelState = { modelId: "wall-align", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return runAll(m, [{ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }, underlayWith(segments), wallAt(wallY)]);
}

describe("underlay alignment is whole-element and shifts the nearest face", () => {
  it("does not call a point-only match aligned, and the suggested shift brings the wall within tolerance", () => {
    // A perpendicular gridline crossing only the wall midpoint is a point match, not whole-wall alignment.
    const grid = base([[1500, -2000, 1500, 2000, 1]]);
    const gridItem = checkUnderlayAlignment(grid, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(gridItem?.status).not.toBe("aligned");

    // A 100 mm collinear stub covers only one end of the wall.
    const stub = base([[0, 0, 100, 0, 0]]);
    const stubItem = checkUnderlayAlignment(stub, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(stubItem?.status).not.toBe("aligned");

    // Wall centred at Y=0, full-length CAD line at Y=+60, tolerance 10: the wall's +Y face is 40 mm away, so the shift is -40 mm.
    const line = base([[-500, 60, 3500, 60, 0]]);
    const report = checkUnderlayAlignment(line, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 });
    const item = report.items[0];
    expect(item?.status).toBe("shifted");
    expect(item?.deltaMm?.y).toBeCloseTo(-40, 1);

    // Applying the suggested shift brings the same wall within tolerance.
    const dy = item?.deltaMm?.y ?? 0;
    const moved = base([[-500, 60, 3500, 60, 0]], dy);
    const after = checkUnderlayAlignment(moved, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(after?.status).toBe("aligned");
    expect(after?.offsetMm ?? Infinity).toBeLessThanOrEqual(10);
  });
});
