import type { OneLineItem, Pen, Vec2 } from "@permitzip/bim-kernel";

const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });

function penRank(weight: Pen): number {
  switch (weight) {
    case "heavy":
      return 300;
    case "wide":
      return 250;
    case "medium":
      return 200;
    case "thin":
    default:
      return 100;
  }
}

function segmentPriority(a: Vec2, b: Vec2, weight: Pen, dashed: boolean): number {
  const horiz = Math.abs(a.y - b.y) < 0.05;
  const vert = Math.abs(a.x - b.x) < 0.05;
  return penRank(weight) + (dashed ? 0 : 50) + (horiz ? 10 : vert ? 0 : 5);
}

function interiorCross(p0: Vec2, p1: Vec2, q0: Vec2, q1: Vec2): { t: number; u: number; pt: Vec2 } | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const ex = q1.x - q0.x;
  const ey = q1.y - q0.y;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-6) return null;
  const wx = q0.x - p0.x;
  const wy = q0.y - p0.y;
  const t = (wx * ey - wy * ex) / den;
  const u = (wx * dy - wy * dx) / den;
  if (t <= 0.02 || t >= 0.98 || u <= 0.02 || u >= 0.98) return null;
  return { t, u, pt: { x: p0.x + t * dx, y: p0.y + t * dy } };
}

function samePt(a: Vec2, b: Vec2, tol = 0.35): boolean {
  return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
}

function splitByGaps(a: Vec2, b: Vec2, len: number, cuts: ReadonlyArray<readonly [number, number]>): Array<readonly [Vec2, Vec2]> {
  if (cuts.length === 0 || len < 1e-6) return [[a, b]];
  const sorted = [...cuts].sort((x, y) => x[0] - y[0]);
  const merged: Array<[number, number]> = [];
  for (const [lo, hi] of sorted) {
    const cLo = Math.max(0, lo);
    const cHi = Math.min(len, hi);
    if (cHi <= cLo) continue;
    const last = merged[merged.length - 1];
    if (last && cLo <= last[1] + 0.05) last[1] = Math.max(last[1], cHi);
    else merged.push([cLo, cHi]);
  }
  const out: Array<readonly [Vec2, Vec2]> = [];
  let cursor = 0;
  const lerp = (s: number): Vec2 => round({ x: a.x + ((b.x - a.x) * s) / len, y: a.y + ((b.y - a.y) * s) / len });
  for (const [lo, hi] of merged) {
    if (lo - cursor > 0.25) out.push([lerp(cursor), lerp(lo)]);
    cursor = hi;
  }
  if (len - cursor > 0.25) out.push([lerp(cursor), b]);
  return out;
}

/**
 * Automatic ASPE/NCS pipe crossing line breaks for riser diagrams:
 * detects non-connected interior crossings between pipe segments (`nodeId`
 * starting with `"pipe:"`) and opens a clean drafting break gap (`gapMm`,
 * default 1.8 mm paper space) in the lower-priority/crossed segment while
 * preserving every `nodeId` so interactive click/selection lighting still
 * highlights all split sub-segments together.
 */
export function applyRiserCrossingBreaks(
  items: readonly OneLineItem[],
  gapMm = 1.8,
  ranges?: Record<string, readonly [number, number]>,
): OneLineItem[] {
  const halfGap = gapMm / 2;

  // Collect tee junction dot centers (small heavy closed squares) so connected tees never get cut.
  const teeDots: Vec2[] = [];
  for (const it of items) {
    if (it.shape === "polyline" && it.closed && it.weight === "heavy" && it.points.length === 4) {
      const xs = it.points.map((p) => p.x);
      const ys = it.points.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs);
      const h = Math.max(...ys) - Math.min(...ys);
      if (w <= 2.2 && h <= 2.2) {
        teeDots.push({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 });
      }
    }
  }

  interface PipeLineEntry {
    readonly itemIndex: number;
    readonly item: Extract<OneLineItem, { shape: "line" }>;
    readonly a: Vec2;
    readonly b: Vec2;
    readonly len: number;
    readonly priority: number;
  }

  const pipeLines: PipeLineEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || it.shape !== "line" || !it.nodeId.startsWith("pipe:")) continue;
    const [a, b] = it.points;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < gapMm * 1.6) continue;
    pipeLines.push({
      itemIndex: i,
      item: it,
      a,
      b,
      len,
      priority: segmentPriority(a, b, it.weight, it.dashed === true),
    });
  }

  if (pipeLines.length < 2) return [...items];

  const cutsByEntry: Array<Array<readonly [number, number]>> = pipeLines.map(() => []);
  const nearTee = (pt: Vec2): boolean => teeDots.some((t) => Math.abs(t.x - pt.x) <= 1.1 && Math.abs(t.y - pt.y) <= 1.1);

  for (let i = 0; i < pipeLines.length; i++) {
    const si = pipeLines[i]!;
    for (let j = i + 1; j < pipeLines.length; j++) {
      const sj = pipeLines[j]!;
      if (si.item.nodeId === sj.item.nodeId) continue;
      if (samePt(si.a, sj.a) || samePt(si.a, sj.b) || samePt(si.b, sj.a) || samePt(si.b, sj.b)) continue;
      const hit = interiorCross(si.a, si.b, sj.a, sj.b);
      if (!hit) continue;
      if (nearTee(hit.pt)) continue;
      // Lower-priority segment breaks cleanly; higher-priority stays continuous.
      if (si.priority < sj.priority) {
        const s = hit.t * si.len;
        cutsByEntry[i]!.push([s - halfGap, s + halfGap]);
      } else {
        const s = hit.u * sj.len;
        cutsByEntry[j]!.push([s - halfGap, s + halfGap]);
      }
    }
  }

  const replacementByIndex = new Map<number, OneLineItem[]>();
  for (let i = 0; i < pipeLines.length; i++) {
    const cuts = cutsByEntry[i]!;
    if (cuts.length === 0) continue;
    const entry = pipeLines[i]!;
    const pieces = splitByGaps(entry.a, entry.b, entry.len, cuts);
    if (pieces.length <= 1 && pieces.length > 0 && samePt(pieces[0]![0], entry.a, 0.01) && samePt(pieces[0]![1], entry.b, 0.01)) {
      continue;
    }
    replacementByIndex.set(
      entry.itemIndex,
      pieces.map(([pa, pb]) => ({ ...entry.item, points: [pa, pb] })),
    );
  }

  if (replacementByIndex.size === 0) return [...items];

  const out: OneLineItem[] = [];
  const startOf = new Array<number>(items.length);
  const endOf = new Array<number>(items.length);
  for (let i = 0; i < items.length; i++) {
    startOf[i] = out.length;
    const rep = replacementByIndex.get(i);
    if (rep) out.push(...rep);
    else out.push(items[i]!);
    endOf[i] = out.length;
  }
  if (ranges) {
    for (const [k, [s, e]] of Object.entries(ranges)) {
      if (s < 0 || e <= s || s >= items.length) continue;
      const clampedEnd = Math.min(e, items.length) - 1;
      ranges[k] = [startOf[s] ?? s, endOf[clampedEnd] ?? e];
    }
  }
  return out;
}

/**
 * Clean 90° orthogonal segments connecting `a` to `b` when a dragged node has moved
 * off-axis from its adjacent port/header.
 */
export function orthogonalSegments(a: Vec2, b: Vec2, mode: "z_horiz" | "z_vert" | "l_hv" | "l_vh" = "z_horiz"): Array<readonly [Vec2, Vec2]> {
  const pa = round(a);
  const pb = round(b);
  if (Math.abs(pa.x - pb.x) < 0.05 && Math.abs(pa.y - pb.y) < 0.05) return [];
  if (Math.abs(pa.x - pb.x) < 0.05 || Math.abs(pa.y - pb.y) < 0.05) return [[pa, pb]];
  if (mode === "l_hv") {
    const corner = round({ x: pb.x, y: pa.y });
    return [
      [pa, corner],
      [corner, pb],
    ];
  }
  if (mode === "l_vh") {
    const corner = round({ x: pa.x, y: pb.y });
    return [
      [pa, corner],
      [corner, pb],
    ];
  }
  if (mode === "z_vert") {
    const midY = (pa.y + pb.y) / 2;
    const c1 = round({ x: pa.x, y: midY });
    const c2 = round({ x: pb.x, y: midY });
    return [
      [pa, c1],
      [c1, c2],
      [c2, pb],
    ];
  }
  const midX = (pa.x + pb.x) / 2;
  const c1 = round({ x: midX, y: pa.y });
  const c2 = round({ x: midX, y: pb.y });
  return [
    [pa, c1],
    [c1, c2],
    [c2, pb],
  ];
}
