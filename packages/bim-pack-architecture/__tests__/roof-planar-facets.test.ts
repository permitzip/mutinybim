/** @jest-environment node */
import {
  clipPolygonToPieces,
  decomposePolygonConvex,
  DEFAULT_SETTINGS,
  executeCommand,
  signedPolygonArea,
  surfaceFaceRow,
  withUpgradePolicy,
  type ModelState,
  type Revision,
  type Vec2,
} from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK, ROOF_KIND } from "../src";

const packs = PackSet.create([ARCHITECTURE_PACK]);
const outline: readonly Vec2[] = [
  { x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 5000, y: 6000 },
  { x: 5000, y: 2800 }, { x: 3000, y: 2800 }, { x: 3000, y: 6000 }, { x: 0, y: 6000 },
];

function roofModel(footprint: readonly Vec2[], values: Record<string, number | string>): ModelState {
  return withUpgradePolicy(() => true, () => withPackSet(packs, () => {
    const model: ModelState = { modelId: "roof-facets", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const level = executeCommand(model, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 1250 });
    if (!level.ok) throw new Error(level.error.message);
    const created = executeCommand(level.model, {
      type: "create_element", elementId: "roof", kind: ROOF_KIND, levelId: "L1",
      placement: { kind: "area", outline: footprint }, values,
    });
    if (!created.ok) throw new Error(created.error.message);
    return created.model;
  }));
}

const cases: readonly { name: string; values: Record<string, number | string>; count: number; scaleX: number }[] = [
  { name: "legacy flat", values: {}, count: 1, scaleX: 1 },
  { name: "legacy shed", values: { "architecture.slope_rise": 0.3 }, count: 1, scaleX: 1 },
  { name: "rotated gable", values: { "architecture.roof_form": "gable", "architecture.slope_direction_deg": 31 }, count: 2, scaleX: 1 },
  { name: "wide hip", values: { "architecture.roof_form": "hip" }, count: 4, scaleX: 1 },
  { name: "square hip", values: { "architecture.roof_form": "hip" }, count: 4, scaleX: 0.75 },
  { name: "tall hip", values: { "architecture.roof_form": "hip" }, count: 4, scaleX: 0.5 },
];

it.each(cases)(
  "provides affine domains covering a concave $name roof",
  ({ values, count, scaleX }) => {
    const footprint = outline.map(({ x, y }) => ({ x: x * scaleX, y }));
    const { elements } = roofModel(footprint, values);
    const roof = elements.roof!;
    const row = surfaceFaceRow(ROOF_KIND, packs)!;
    const facets = row.planarFacets?.(roof, elements)!;
    expect(facets).toHaveLength(count);
    const pieces = decomposePolygonConvex(footprint);
    let coveredArea = 0;
    for (const facet of facets) {
      coveredArea += clipPolygonToPieces(facet, pieces).reduce((sum, poly) => sum + Math.abs(signedPolygonArea(poly)), 0);
      const n = facet.length;
      const center = facet.reduce((p, q) => ({ x: p.x + q.x / n, y: p.y + q.y / n }), { x: 0, y: 0 });
      const elevations = facet.map((p) => row.faceAt(roof, elements, p)!);
      const pair = row.faceAt(roof, elements, center)!;
      for (const face of ["top", "underside"] as const) {
        const average = elevations.reduce((sum, e) => sum + e[face] / n, 0);
        expect(pair[face]).toBeCloseTo(average, 8);
      }
    }
    expect(coveredArea / Math.abs(signedPolygonArea(footprint))).toBeCloseTo(1, 10);
  },
);

// 0.1 + 6000 leaves the two ridge ends a rounding step apart; 4 ft + 24 ft (1219.2 + 7315.2) swaps them.
it.each([{ x0: 0.1, size: 6000 }, { x0: 1219.2, size: 7315.2 }])(
  "gives a square hip roof at x $x0 one apex shared by its four faces",
  ({ x0, size }) => {
    const square = [{ x: x0, y: 0 }, { x: x0 + size, y: 0 }, { x: x0 + size, y: size }, { x: x0, y: size }];
    const { elements } = roofModel(square, { "architecture.roof_form": "hip" });
    const facets = surfaceFaceRow(ROOF_KIND, packs)!.planarFacets?.(elements.roof!, elements)!;
    expect(facets).toHaveLength(4);
    const key = ({ x, y }: Vec2) => `${x},${y}`;
    const corners = new Set(square.map(key));
    const apexes = new Set(facets.flat().map(key).filter((point) => !corners.has(point)));
    expect([...apexes]).toHaveLength(1);
  },
);

it("reuses one record's facets while reading replacement roofs and level elevations from each revision", () => {
  const original = roofModel(outline, { "architecture.roof_form": "gable" });
  const row = surfaceFaceRow(ROOF_KIND, packs)!;
  const roof = original.elements.roof!;
  const level = original.elements.L1;
  if (level?.kind !== "level") throw new Error("Expected the fixture's level");
  const point = { x: 4000, y: 1000 };
  const facets = row.planarFacets?.(roof, original.elements);
  expect(facets).toHaveLength(2);
  expect(row.faceAt(roof, original.elements, point)?.underside).toBeCloseTo(1750);

  const raised = { ...original.elements, L1: { ...level, elevationMm: 2050 } };
  expect(row.planarFacets?.(roof, raised)).toBe(facets);
  expect(row.faceAt(roof, raised, point)?.underside).toBeCloseTo(2550);

  const edited = roofModel(outline.map(p => ({ x: p.x + 100, y: p.y })), { "architecture.base_offset_mm": 450 });
  const replacement = edited.elements.roof!;
  expect(replacement.id).toBe(roof.id);
  expect(row.footprint(replacement, edited.elements)?.[0]?.x).toBe(100);
  expect(row.planarFacets?.(replacement, edited.elements)).toHaveLength(1);
  expect(row.faceAt(replacement, edited.elements, point)?.underside).toBeCloseTo(1700);
  expect(row.faceAt(roof, original.elements, point)?.underside).toBeCloseTo(1750);
});
