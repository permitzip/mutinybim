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
  type Vec2,
} from "@permitzip/bim-kernel";
import { parseCadFile } from "../src/read-cad";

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

function wallBetween(x1: number, y1: number, x2: number, y2: number, id = "w"): Command {
  return {
    type: "create_element",
    elementId: id,
    kind: "wall",
    levelId: "L1",
    placement: { kind: "line", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } },
    size: { thicknessMm: WALL_T, heightMm: 3000 },
  };
}

function underlayWith(segments: ReadonlyArray<readonly [number, number, number, number, number]>): Command {
  return {
    type: "place_underlay",
    underlayId: "cad",
    levelId: "L1",
    source: { format: "dxf", provider: "local.cad", ref: "synthetic.dxf", name: "synthetic.dxf" },
    placement: { kind: "level", levelId: "L1" },
    calibration: { method: "cad_units", unit: "mm" },
    vectors: {
      cadUnit: "mm",
      layers: [
        { name: "A-WALL", visible: true },
        { name: "A-GRID", visible: true },
      ],
      segments,
      bounds: { minX: -500, minY: -2000, maxX: 3500, maxY: 2000 },
    },
    displayMode: "background",
    colorMode: "halftone",
    opacityPct: 45,
  };
}

function modelWith(
  segments: ReadonlyArray<readonly [number, number, number, number, number]>,
  wall: Command = wallBetween(0, 0, WALL_LEN, 0),
): ModelState {
  const m: ModelState = {
    modelId: "wall-align",
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  return runAll(m, [{ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }, underlayWith(segments), wall]);
}

function modelWithDxfLine(start: Vec2, end: Vec2): ModelState {
  const fileName = "wall-alignment.dxf";
  const dxf =
    [
      [0, "SECTION"],
      [2, "HEADER"],
      [9, "$ACADVER"],
      [1, "AC1015"],
      [9, "$INSUNITS"],
      [70, 4],
      [0, "ENDSEC"],
      [0, "SECTION"],
      [2, "ENTITIES"],
      [0, "LINE"],
      [8, "0"],
      [10, start.x],
      [20, start.y],
      [30, 0],
      [11, end.x],
      [21, end.y],
      [31, 0],
      [0, "ENDSEC"],
      [0, "EOF"],
    ]
      .map((pair) => pair.join("\n"))
      .join("\n") + "\n";
  const cad = parseCadFile(Buffer.from(dxf), { fileName });
  expect(cad.cadUnit).toBe("mm");
  expect(cad.vectors.segments).toHaveLength(1);

  const m: ModelState = {
    modelId: "wall-alignment",
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  return runAll(m, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    wallBetween(0, 0, WALL_LEN, 0, "wall"),
    {
      type: "place_underlay",
      underlayId: "cad",
      levelId: "L1",
      source: { format: "dxf", provider: "local.cad", ref: fileName, name: fileName },
      placement: { kind: "level", levelId: "L1" },
      calibration: { method: "cad_units", unit: "mm" },
      vectors: cad.vectors,
    },
  ]);
}

describe("underlay alignment is whole-element, parallel-only, and shifts the nearest face", () => {
  it("rejects perpendicular gridlines (single or spanning all check points) as unmatched", () => {
    const singleGrid = modelWith([[1500, -2000, 1500, 2000, 1]]);
    const singleItem = checkUnderlayAlignment(singleGrid, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(singleItem?.status).toBe("unmatched");

    // Three perpendicular gridlines crossing start, mid, and end must STILL be unmatched (perpendicular != parallel).
    const threeGrids = modelWith([
      [0, -2000, 0, 2000, 1],
      [1500, -2000, 1500, 2000, 1],
      [3000, -2000, 3000, 2000, 1],
    ]);
    const threeItem = checkUnderlayAlignment(threeGrids, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(threeItem?.status).toBe("unmatched");
  });

  it("rejects short collinear stubs (at an end or midpoint) as unmatched", () => {
    const endStub = modelWith([[0, 0, 100, 0, 0]]);
    const endItem = checkUnderlayAlignment(endStub, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(endItem?.status).toBe("unmatched");
    expect(endItem?.hint).toMatch(/Only 1 of 3 check points/);

    const midStub = modelWithDxfLine({ x: 1450, y: 0 }, { x: 1550, y: 0 });
    const midItem = checkUnderlayAlignment(midStub, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(midItem?.status).toBe("unmatched");
  });

  it("aligns with a full-length DXF line on the wall face and marks distant lines unmatched", () => {
    const onFace = modelWithDxfLine({ x: 0, y: 100 }, { x: 3000, y: 100 });
    expect(checkUnderlayAlignment(onFace, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0]).toMatchObject({
      status: "aligned",
      offsetMm: 0,
    });

    const distant = modelWithDxfLine({ x: 0, y: 1000 }, { x: 3000, y: 1000 });
    expect(checkUnderlayAlignment(distant, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0]?.status).toBe("unmatched");
  });

  it("suggests the signed nearest-face shift via move_elements (inside and outside wall thickness, even with cross-walls)", () => {
    // End-to-end DXF: wall centred at Y=0, CAD line at Y=+60 -> nearest (+Y) face is 40 mm away, so shift is -40 mm.
    const dxfModel = modelWithDxfLine({ x: 0, y: 60 }, { x: 3000, y: 60 });
    const before = checkUnderlayAlignment(dxfModel, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(before?.status).toBe("shifted");
    expect(before?.offsetMm).toBeCloseTo(40, 1);
    expect(before?.deltaMm?.y).toBeCloseTo(-40, 1);

    const delta = before!.deltaMm!;
    const moved = runAll(dxfModel, [{ type: "move_elements", ids: [asElementId("wall")], delta: { x: delta.x, y: delta.y }, dzMm: delta.z }]);
    const after = checkUnderlayAlignment(moved, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(after).toMatchObject({ status: "aligned", offsetMm: 0 });

    // Perpendicular end cross-walls must not mask the parallel shift.
    const withCrossWalls = modelWith([
      [-500, 60, 3500, 60, 0],
      [0, -1000, 0, 1000, 0],
      [3000, -1000, 3000, 1000, 0],
    ]);
    const crossItem = checkUnderlayAlignment(withCrossWalls, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(crossItem?.status).toBe("shifted");
    expect(crossItem?.deltaMm?.y).toBeCloseTo(-40, 1);

    // CAD line outside wall thickness (Y=+140 -> +Y face is 40 mm away, shift is +40 mm).
    const outside = modelWithDxfLine({ x: 0, y: 140 }, { x: 3000, y: 140 });
    const outBefore = checkUnderlayAlignment(outside, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(outBefore?.status).toBe("shifted");
    expect(outBefore?.deltaMm?.y).toBeCloseTo(40, 1);
    const outMoved = runAll(outside, [{ type: "move_elements", ids: [asElementId("wall")], delta: { x: outBefore!.deltaMm!.x, y: outBefore!.deltaMm!.y }, dzMm: outBefore!.deltaMm!.z }]);
    expect(checkUnderlayAlignment(outMoved, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0]).toMatchObject({
      status: "aligned",
      offsetMm: 0,
    });
  });

  it("flags a skewed wall (one end aligned, other end off by 40 mm) as shifted rather than aligned or unmatched", () => {
    const skewed = modelWith([[-500, 0, 3500, 0, 0]], wallBetween(0, 0, WALL_LEN, 40));
    const item = checkUnderlayAlignment(skewed, asElementId("cad"), { kinds: ["wall"], toleranceMm: 10, searchRadiusMm: 600 }).items[0];
    expect(item?.status).toBe("shifted");
    expect(item?.offsetMm).toBeCloseTo(40, 1);
    expect(item?.deltaMm).not.toBeNull();
  });
});
