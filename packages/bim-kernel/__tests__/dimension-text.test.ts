/** @jest-environment node */
/**
 * Dimension text that can be moved by hand and can hide what is behind it, on every dimension kind, and extension
 * lines that stay inside a cropped view. All of it is drawn by `drawDimension`, so a plan, a section, a detail and a
 * 3D view, on screen and in print, agree.
 */
import { buildViewScene, DIMENSION_TEXT_FEATURE, dimensionParts, drawDimension, modelToPaper, type DimSpec, type DrawingItem, type Primitive, type Vec2 } from "../src";
import { twoLevels } from "./a13a-fixtures";

type TextPrim = Extract<Primitive, { kind: "text" }>;
type LinePrim = Extract<Primitive, { kind: "line" }>;

const item = (dim: DimSpec, points: Vec2[]): DrawingItem => ({ id: "d", kind: "drawing_item", shape: "dimension", ownerId: "v", points, dim, version: 1, authoredRev: {} }) as unknown as DrawingItem;
/** Drawn at 1:1 with paper y down, as a sheet draws. */
function drawn(dim: DimSpec, points: Vec2[]) {
  const prims: Primitive[] = [];
  const ctx = { model: { elements: {} }, view: null, toPaper: (p: Vec2) => ({ x: p.x, y: -p.y }), scale: 1 };
  const boxes = drawDimension({ ...ctx, prims }, item(dim, points));
  return { boxes, prims, parts: dimensionParts(ctx, item(dim, points)), texts: prims.filter((p): p is TextPrim => p.kind === "text"), others: prims.filter((p) => p.kind !== "text") };
}
const flat = (x: number, y = 0): Vec2 => ({ x, y });

/** On an arc round 0,0, away is straight out from the centre to where the text prints, and along is up beside it. */
const roundArc = ({ x, y }: Vec2): Vec2 => {
  const r = Math.hypot(x, y);
  return { x: (4 * x + 10 * y) / r, y: (4 * y - 10 * x) / r };
};

/** Every kind whose text can be moved: its spec, its points, and where `along: 10, off: 4` takes its text on paper (y down). */
const KINDS: readonly [string, DimSpec, Vec2[], Vec2 | ((textAt: Vec2) => Vec2)][] = [
  ["horizontal", { kind: "linear", offsetMm: -8 }, [flat(0), flat(60)], { x: 10, y: -4 }],
  ["horizontal, drawn right to left", { kind: "linear", offsetMm: -8 }, [flat(60), flat(0)], { x: 10, y: -4 }],
  ["horizontal below what it measures", { kind: "linear", offsetMm: 8 }, [flat(0), flat(60)], { x: 10, y: -4 }],
  ["vertical, text on its left", { kind: "linear", direction: "vertical", offsetMm: 8 }, [flat(0), flat(0, 60)], { x: -4, y: -10 }],
  ["vertical, text on its right", { kind: "linear", direction: "vertical", offsetMm: -8 }, [flat(0), flat(0, 60)], { x: 4, y: -10 }],
  ["aligned at 3-4-5", { kind: "aligned", offsetMm: -8 }, [flat(0), flat(40, 30)], { x: 10 * 0.8 - 4 * 0.6, y: -10 * 0.6 - 4 * 0.8 }],
  ["angular", { kind: "angular", offsetMm: 20 }, [flat(0), flat(30, -30), flat(30, 30)], roundArc],
  ["arc length", { kind: "arc_length", offsetMm: 5 }, [flat(0), flat(30, -30), flat(30, 30)], roundArc],
  ["radial", { kind: "radial", offsetMm: 0 }, [flat(0), flat(30)], { x: 10, y: -4 }],
  ["diameter", { kind: "diameter", offsetMm: 0 }, [flat(0), flat(30)], { x: 10, y: -4 }],
];

describe.each(KINDS)("%s dimension text", (_name, spec, points, move) => {
  it("moves along the line and away from it, on its own", () => {
    const before = drawn(spec, points);
    const after = drawn({ ...spec, textMoves: [{ along: 10, off: 4 }] }, points);
    const by = typeof move === "function" ? move(before.texts[0]!.at) : move;
    expect(after.texts).toHaveLength(1);
    expect(after.texts[0]!.at.x - before.texts[0]!.at.x).toBeCloseTo(by.x, 6);
    expect(after.texts[0]!.at.y - before.texts[0]!.at.y).toBeCloseTo(by.y, 6);
    expect(after.boxes[0]!.min.x - before.boxes[0]!.min.x).toBeCloseTo(by.x, 6);
    expect(after.boxes[0]!.max.y - before.boxes[0]!.max.y).toBeCloseTo(by.y, 6);
    expect(after.others).toEqual(before.others);
  });

  it("hides what is behind it only when asked", () => {
    expect(drawn(spec, points).texts[0]!.mask).toBeUndefined();
    const masked = drawn({ ...spec, mask: true }, points);
    expect(masked.texts[0]!.mask).toBe(true);
    // Large text's background reaches the dimension's own line, so it prints under it.
    expect(masked.prims[0]).toBe(masked.texts[0]);
    expect(masked.others).toEqual(drawn(spec, points).others);
  });
});

describe("a chain's text", () => {
  const points = [flat(0), flat(30), flat(40), flat(90)];
  it.each(["continuous", "baseline"] as const)("moves one measurement of a %s chain, in the order they read, and leaves the rest", (chain) => {
    const spec: DimSpec = { kind: "linear", chain, offsetMm: -8 };
    const before = drawn(spec, points).texts;
    const after = drawn({ ...spec, textMoves: [null, { off: 6 }] }, points).texts;
    expect(after.map((t, i) => [t.at.x - before[i]!.at.x, t.at.y - before[i]!.at.y].map((v) => Math.round(v * 1e6) / 1e6 + 0))).toEqual([[0, 0], [0, -6], [0, 0]]);
  });

  it("reports each measurement's line and text as they print", () => {
    const { parts, boxes } = drawn({ kind: "linear", chain: "continuous", offsetMm: -8 }, points);
    expect(parts.map((p) => p.line?.map((q) => Math.round(q.x)))).toEqual([[0, 30], [30, 40], [40, 90]]);
    expect(parts.map((p) => p.text)).toEqual(boxes);
  });
});

/** Two grids 6 m apart and 20 m long, and a column 150 mm off grid 1, in a small detail around the column. */
function grids(crop?: { min: Vec2; max: Vec2 }) {
  const m = twoLevels("dimension-text");
  m.ok({ type: "create_element", kind: "grid", elementId: "g1", label: "1", levelId: "L1", placement: { kind: "line", start: { x: 0, y: -3000 }, end: { x: 0, y: 17_000 } } });
  m.ok({ type: "create_element", kind: "grid", elementId: "g2", label: "2", levelId: "L1", placement: { kind: "line", start: { x: 6000, y: -3000 }, end: { x: 6000, y: 17_000 } } });
  m.ok({ type: "create_element", kind: "column", elementId: "C1", levelId: "L1", placement: { kind: "point", position: { x: 150, y: 6000 } } });
  m.ok({ type: "create_view", viewId: "v", name: "Column", viewType: "floor_plan", ...(crop ? { crop } : {}), props: { level: "Level 1", scale: 10 } });
  return m;
}
const CROP = { min: { x: -300, y: 5700 }, max: { x: 600, y: 6300 } };
const toGrid = { type: "add_drawing_item", itemId: "d", ownerId: "v", shape: "dimension", points: [{ x: 150, y: 6000 }, { x: 0, y: -3000 }], dim: { kind: "linear", direction: "horizontal", refs: [{ elementId: "C1", anchor: "center" }, { elementId: "g1", anchor: "start" }], offsetMm: 18 } };

function dimLines(m: ReturnType<typeof grids>): { lines: LinePrim[]; paper: (p: Vec2) => Vec2 } {
  const { scene, frame } = buildViewScene(m.head, "v");
  return { lines: scene.primitives.filter((p): p is LinePrim => p.kind === "line" && p.noteId === "d"), paper: (p) => modelToPaper(frame, p) };
}
const upright = (l: LinePrim) => Math.abs(l.a.x - l.b.x) < 1e-6 && Math.abs(l.a.y - l.b.y) > 1;

describe("extension lines in a cropped view", () => {
  it("start at the crop's edge when the measured point is past it", () => {
    const m = grids(CROP);
    m.ok(toGrid);
    const { lines, paper } = dimLines(m);
    const grid = lines.filter((l) => upright(l) && Math.abs(l.a.x - paper({ x: 0, y: 0 }).x) < 1e-6);
    expect(grid).toHaveLength(1);
    // The grid's end is 870 mm below the crop on paper; the line starts at the crop's bottom edge.
    expect(grid[0]!.a.y).toBeCloseTo(paper(CROP.min).y, 6);
  });

  it("run from the crop's edge out to a dimension line below it, never on to the point", () => {
    const m = grids(CROP);
    m.ok({ ...toGrid, dim: { ...toGrid.dim, offsetMm: 40 } });
    const { lines, paper } = dimLines(m);
    const grid = lines.filter((l) => upright(l) && Math.abs(l.a.x - paper({ x: 0, y: 0 }).x) < 1e-6);
    const bottom = paper(CROP.min).y;
    expect(grid.map((l) => [l.a.y - bottom, l.b.y - bottom].map((v) => Math.round(v * 1000) / 1000))).toEqual([[0, 12]]);
  });

  it("keep their place for a grid end that still prints in the margin round the crop", () => {
    // Grid 1 ends 15 mm on paper below this crop.
    const m = grids({ min: { x: -300, y: -2850 }, max: { x: 600, y: 6300 } });
    m.ok({ ...toGrid, dim: { ...toGrid.dim, offsetMm: 20 } });
    const { lines, paper } = dimLines(m);
    const end = paper({ x: 0, y: -3000 });
    const grid = lines.filter((l) => upright(l) && Math.abs(l.a.x - end.x) < 1e-6);
    expect(grid.map((l) => Math.round((end.y - l.a.y) * 1000) / 1000)).toEqual([1.5]);
  });

  it("start at a crop outline's edge too", () => {
    const m = grids(CROP);
    m.ok({ type: "set_view_properties", viewId: "v", props: { cropPolygon: [{ x: -300, y: 5800 }, { x: 600, y: 5800 }, { x: 600, y: 6300 }, { x: -300, y: 6300 }] } });
    m.ok(toGrid);
    const { lines, paper } = dimLines(m);
    const grid = lines.filter((l) => upright(l) && Math.abs(l.a.x - paper({ x: 0, y: 0 }).x) < 1e-6);
    expect(grid.map((l) => Math.round(l.a.y * 1000))).toEqual([Math.round(paper({ x: 0, y: 5800 }).y * 1000)]);
  });

  it.each(["the crop is off", "the point is inside the crop"])("start at the point when %s", (why) => {
    const m = grids(CROP);
    if (why === "the crop is off") {
      m.ok({ type: "set_view_properties", viewId: "v", props: { cropView: false } });
      m.ok(toGrid);
    } else m.ok({ ...toGrid, points: [{ x: 150, y: 6000 }, { x: 300, y: 6100 }], dim: { kind: "linear", direction: "horizontal", offsetMm: 18 } });
    const { lines, paper } = dimLines(m);
    const point = paper(why === "the crop is off" ? { x: 0, y: -3000 } : { x: 300, y: 6100 });
    const line = lines.find((l) => upright(l) && Math.abs(l.a.x - point.x) < 1e-6)!;
    expect(Math.abs(line.a.y - point.y)).toBeCloseTo(1.5, 6);
  });
});

describe("storing dimension text", () => {
  const bays = { type: "add_drawing_item", itemId: "d", ownerId: "v", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }], dim: { kind: "linear", direction: "horizontal", refs: [{ elementId: "g1", anchor: "start" }, { elementId: "g2", anchor: "start" }], offsetMm: 8, textMoves: [{ along: 12 }], mask: true } };

  it("keeps the move and the background, and the printed value still follows the grids", () => {
    const m = grids();
    m.ok(bays);
    const text = () => buildViewScene(m.head, "v").scene.primitives.find((p): p is TextPrim => p.kind === "text" && p.noteId === "d");
    expect(text()).toMatchObject({ mask: true });
    const was = text()!.text;
    m.ok({ type: "update_drawing_item", itemId: "d", dim: { ...bays.dim, refs: undefined, textMoves: undefined, mask: undefined } });
    expect(text()!.text).toBe(was);
    expect(text()!.mask).toBeUndefined();
  });

  it("refuses more moves than measurements, and a move on a spot, in words", () => {
    const m = grids();
    expect(m.refused({ ...bays, dim: { ...bays.dim, textMoves: [null, { along: 3 }] } })).toContain("prints 1 measurement");
    expect(m.refused({ ...bays, dim: { kind: "spot_elevation", offsetMm: 0, textMoves: [{ along: 3 }] } })).toContain("second point");
  });

  it("says an older server can't store it, and still stores a plain dimension there", () => {
    const older = (f: string) => f !== DIMENSION_TEXT_FEATURE;
    const m = grids();
    expect(m.refused(bays, older)).toContain("older version");
    m.ok({ ...bays, dim: { kind: "linear", direction: "horizontal", refs: bays.dim.refs, offsetMm: 8 } }, older);
  });
});
