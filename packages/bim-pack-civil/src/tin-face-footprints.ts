interface PlanPoint {
  readonly easting: number;
  readonly northing: number;
}

interface FaceCorners {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

/**
 * Refuse repeated positive-area footprints, independent of elevation, point
 * IDs, and winding. Both callers have validated point references. Exact XY
 * equality is deliberate: nearby triangles or shared edges are not duplicates.
 */
export function duplicateTinFootprint(
  points: readonly PlanPoint[],
  faces: readonly FaceCorners[],
  sourceFaceNumbers?: readonly number[],
): string | null {
  const firstByFootprint = new Map<string, number>();
  for (const [index, face] of faces.entries()) {
    const pa = points[face.a];
    const pb = points[face.b];
    const pc = points[face.c];
    if (!pa || !pb || !pc) continue;
    const corners: [PlanPoint, PlanPoint, PlanPoint] = [pa, pb, pc];
    corners.sort((a, b) => a.easting - b.easting || a.northing - b.northing);
    const [a, b, c] = corners;
    const twiceArea = (b.easting - a.easting) * (c.northing - a.northing)
      - (c.easting - a.easting) * (b.northing - a.northing);
    if (!(Math.abs(twiceArea) > 0)) continue;
    const key = corners.map((p) => `${p.easting},${p.northing}`).join(";");
    const first = firstByFootprint.get(key);
    if (first !== undefined) {
      const firstNumber = sourceFaceNumbers?.[first] ?? first + 1;
      const duplicateNumber = sourceFaceNumbers?.[index] ?? index + 1;
      return `faces ${firstNumber} and ${duplicateNumber} cover the same triangle in plan. Check the source TIN and keep one correct face.`;
    }
    firstByFootprint.set(key, index);
  }
  return null;
}

/**
 * Two triangles overlap here when a circle of this radius, in metres, fits in both.
 * Rounding a point to 0.1 m moves it by 71 mm at most, so rounding alone can't
 * make triangles that only touch overlap by this much.
 */
const OVERLAP_RADIUS_M = 0.075;

/**
 * Refuse two triangles on the same side of an edge they share. They cover some
 * of the same ground, so its area and volume would count twice. Points are in
 * metres. Triangles that overlap without sharing an edge are not looked for.
 */
export function overlappingTinFaces(
  points: readonly PlanPoint[],
  faces: readonly FaceCorners[],
  sourceFaceNumbers?: readonly number[],
): string | null {
  // Points at the same place count as one, whatever their ids.
  const firstAt = new Map<string, number>();
  const place = points.map((p, index) => {
    const key = `${p.easting},${p.northing}`;
    const first = firstAt.get(key) ?? index;
    if (first === index) firstAt.set(key, index);
    return first;
  });
  // Every triangle runs counter-clockwise, so two that share a directed edge are on the same side of it.
  const facesOnEdge = new Map<number, { readonly face: number; readonly apex: PlanPoint }[]>();
  for (const [index, face] of faces.entries()) {
    const pa = points[face.a];
    const pb = points[face.b];
    const pc = points[face.c];
    const ia = place[face.a];
    const ib = place[face.b];
    const ic = place[face.c];
    if (!pa || !pb || !pc || ia === undefined || ib === undefined || ic === undefined) continue;
    const twiceArea = (pb.easting - pa.easting) * (pc.northing - pa.northing)
      - (pc.easting - pa.easting) * (pb.northing - pa.northing);
    // A triangle too thin to hold the circle can't share one. Skipping it also keeps a pile of slivers on one edge quick.
    const perimeter = distance(pa, pb) + distance(pb, pc) + distance(pc, pa);
    if (!(Math.abs(twiceArea) > OVERLAP_RADIUS_M * perimeter)) continue;
    const [q, r, iq, ir] = twiceArea > 0 ? [pb, pc, ib, ic] : [pc, pb, ic, ib];
    const edges = [
      { from: pa, to: q, apex: r, key: ia * points.length + iq },
      { from: q, to: r, apex: pa, key: iq * points.length + ir },
      { from: r, to: pa, apex: q, key: ir * points.length + ia },
    ];
    for (const { from, to, apex, key } of edges) {
      const others = facesOnEdge.get(key);
      if (!others) {
        facesOnEdge.set(key, [{ face: index, apex }]);
        continue;
      }
      for (const other of others) {
        if (sharedRadius(from, to, apex, other.apex) <= OVERLAP_RADIUS_M) continue;
        const firstNumber = sourceFaceNumbers?.[other.face] ?? other.face + 1;
        const secondNumber = sourceFaceNumbers?.[index] ?? index + 1;
        return `faces ${firstNumber} and ${secondNumber} cover some of the same ground. Check the source TIN and keep one set of triangles there.`;
      }
      others.push({ face: index, apex });
    }
  }
  return null;
}

function distance(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(b.easting - a.easting, b.northing - a.northing);
}

/**
 * Radius of the largest circle in the ground two triangles share, when both
 * stand on the left of the edge from → to. That ground is a triangle on the
 * same edge, with the flatter of the two angles at each end.
 */
function sharedRadius(from: PlanPoint, to: PlanPoint, apexA: PlanPoint, apexB: PlanPoint): number {
  const ex = to.easting - from.easting;
  const ey = to.northing - from.northing;
  const base = distance(from, to);
  // How far along the edge each apex leans for every metre it rises, from either end.
  const lean = (p: PlanPoint): readonly [number, number] => {
    const px = p.easting - from.easting;
    const py = p.northing - from.northing;
    const rise = (ex * py - ey * px) / base;
    const run = (ex * px + ey * py) / base;
    return rise > 0 ? [run / rise, (base - run) / rise] : [Infinity, Infinity];
  };
  const [fromA, toA] = lean(apexA);
  const [fromB, toB] = lean(apexB);
  const left = Math.max(fromA, fromB);
  const right = Math.max(toA, toB);
  const height = base / (left + right);
  if (!(height > 0)) return 0;
  // Twice the area over the perimeter.
  return (base * height) / (base + Math.hypot(left * height, height) + Math.hypot(right * height, height));
}
