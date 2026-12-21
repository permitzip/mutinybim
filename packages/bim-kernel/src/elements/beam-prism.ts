import { perp, sub } from "../geometry";
import { convexPrismMesh } from "../drawing/prism-mesh";
import type { ConvexLoft, KindSolidContext, KindSolidShape } from "../registry/kind-row-faces";
import type { Beam, Vec2 } from "../types";
import { beamDimensions } from "./read";

type PrismBlock = Extract<KindSolidShape, { form: "prisms" }>["blocks"][number];

/** Before roll, rectangular beams have plumb ends. Their depth is measured vertically,
 * even when both faces slope between different placement offsets. */
export function rectangularBeamPrism(beam: Beam, { elements, floorMm }: KindSolidContext): PrismBlock | null {
  const d = sub(beam.end, beam.start);
  const len = Math.hypot(d.x, d.y);
  if (len < 1e-6) return null;
  const u = { x: d.x / len, y: d.y / len };
  const n = perp(u);
  const { widthMm, depthMm: depth } = beamDimensions(elements, beam);
  const halfW = widthMm / 2;
  const p = beam.placement?.kind === "line" ? beam.placement : null;
  const startOff = p?.startOffsetMm ?? 0;
  const endOff = p?.endOffsetMm ?? 0;
  const vAlign = p?.vertical ?? "top";
  const zShift = vAlign === "bottom" ? depth : vAlign === "center" ? depth / 2 : 0;
  const zTopStart = floorMm + startOff + zShift;
  const dz = endOff - startOff;
  const tilt = Math.abs(dz) > 1e-6 ? { at: beam.start, rise: { x: (dz / len) * u.x, y: (dz / len) * u.y } } : undefined;
  const outline = [
    { x: beam.start.x + n.x * halfW, y: beam.start.y + n.y * halfW },
    { x: beam.end.x + n.x * halfW, y: beam.end.y + n.y * halfW },
    { x: beam.end.x - n.x * halfW, y: beam.end.y - n.y * halfW },
    { x: beam.start.x - n.x * halfW, y: beam.start.y - n.y * halfW },
  ];
  return { outline, z0: zTopStart - depth, z1: zTopStart, ...(tilt ? { tilt0: tilt, tilt1: tilt } : {}) };
}

/**
 * Rotate the original plumb-ended solid about the placement line, including
 * its rise. A tilted end ring cannot in general be a vertical prism. Use one
 * convex loft for the whole rectangle so penetration is measured across the
 * complete face, without seams between triangles.
 */
export function rolledBeamLoft(beam: Beam, ctx: KindSolidContext): ConvexLoft | null {
  const p = beam.placement;
  if (p?.kind !== "line" || p.rollDeg === undefined || p.rollDeg % 360 === 0) return null;
  const block = rectangularBeamPrism(beam, ctx);
  if (!block) return null;
  const [left, , , right] = block.outline;
  if (!left || !right) return null;
  const dx = beam.end.x - beam.start.x, dy = beam.end.y - beam.start.y;
  const dz = p.endOffsetMm - p.startOffsetMm;
  const length = Math.hypot(dx, dy, dz);
  const a = dx / length, b = dy / length, c = dz / length;
  const rad = p.rollDeg * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const z0 = ctx.floorMm + p.startOffsetMm;
  // Rodrigues rotation about the unit start-to-end axis (a,b,c).
  const corner = (point: Vec2, height: number) => {
    const x = point.x - beam.start.x, y = point.y - beam.start.y, z = height - z0;
    const along = (a * x + b * y + c * z) * (1 - cos);
    return {
      x: beam.start.x + x * cos + (b * z - c * y) * sin + a * along,
      y: beam.start.y + y * cos + (c * x - a * z) * sin + b * along,
      z: z0 + z * cos + (a * y - b * x) * sin + c * along,
    };
  };
  const r0 = [corner(right, block.z0), corner(left, block.z0), corner(left, block.z1), corner(right, block.z1)];
  return { r0, r1: r0.map(({ x, y, z }) => ({ x: x + dx, y: y + dy, z: z + dz })) };
}

/** The same rings as a closed mesh for sections, 3D and scene export. */
export function rolledBeamMesh(beam: Beam, ctx: KindSolidContext) {
  const loft = rolledBeamLoft(beam, ctx);
  if (!loft) return null;
  const tuples = (ring: ConvexLoft["r0"]) => ring.map(({ x, y, z }) => [x, y, z] as const);
  const mesh = convexPrismMesh([tuples(loft.r0), tuples(loft.r1)]);
  return { positionsMm: Array.from(mesh.positions), indices: Array.from(mesh.indices), convex: [loft] as const };
}
