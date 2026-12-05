import { canonicalize as canonicalJson, sha256HexOf } from "../authorship/canonical";
import type { ElementId, Vec2 } from "../types";

export interface DrawingReviewFrame {
  readonly modelId: string;
  readonly levelId: string;
}

export interface DrawingRevisionPin {
  readonly source: { readonly key: string; readonly revision: string; readonly digest: string; readonly format?: "dxf" | "pdf" };
  readonly receiptId: string;
  readonly coordinateSetupId: string;
  readonly frame: DrawingReviewFrame;
}

export interface DrawingReviewPoint extends Vec2 {
  readonly z: number;
}

/** Straight normalized linework in the target model's millimetres. Parser sequence is not identity. */
export interface DrawingReviewFeature {
  readonly id: string;
  readonly localKey: string;
  readonly handle?: string;
  readonly layer: string | null;
  readonly kind: "line" | "polyline" | "unavailable";
  readonly points: readonly DrawingReviewPoint[];
  readonly closed: boolean;
}

export interface DrawingRevisionForReview extends DrawingRevisionPin {
  readonly features: readonly DrawingReviewFeature[];
}

export interface DrawingFeatureRef {
  readonly receiptId: string;
  readonly featureId: string;
  readonly localKey: string;
  readonly handle?: string;
}

export interface DrawingImpactEnvelope {
  readonly min: DrawingReviewPoint;
  readonly max: DrawingReviewPoint;
}

/** An explicit native element dependency or a candidate structural/installation envelope, not a clash certification. */
export interface DrawingImpactTarget {
  readonly frame: DrawingReviewFrame;
  readonly elementId: ElementId;
  readonly elementVersion: number;
  readonly role: "structural" | "installation";
  readonly drawingInputs?: readonly DrawingFeatureRef[];
  readonly envelope?: DrawingImpactEnvelope;
}

export type DrawingImpactReason = "pinned_input" | "intersects_before" | "intersects_after";

export interface DrawingImpact {
  readonly ref: Omit<DrawingImpactTarget, "drawingInputs" | "envelope">;
  readonly reasons: readonly DrawingImpactReason[];
}

export interface DrawingRevisionChange {
  readonly id: string;
  readonly kind: "added" | "removed" | "moved" | "geometry_changed" | "layer_changed" | "ambiguous";
  readonly evidence: "stable_handle" | "different_handle" | "unmatched_geometry" | "missing_identity" | "duplicate_handle" | "unavailable_geometry";
  readonly before: readonly DrawingFeatureRef[];
  readonly after: readonly DrawingFeatureRef[];
  readonly translationMm?: DrawingReviewPoint;
  readonly layerChanged?: true;
  readonly impacts: readonly DrawingImpact[];
}

export interface DrawingRevisionReview {
  readonly id: string;
  readonly before: DrawingRevisionPin;
  readonly after: DrawingRevisionPin;
  /** The caller's chosen precision. Rounding is for matching only, not for impact intersections. */
  readonly gridMm: number;
  readonly unchanged: number;
  readonly changes: readonly DrawingRevisionChange[];
}

type Point = readonly [number, number, number];
type Geometry = { readonly fixed: string; readonly shape: string; readonly anchor: Point };
type Feature = { readonly record: DrawingReviewFeature; readonly ref: DrawingFeatureRef; readonly handle: string | null; readonly geometry: Geometry | null };

const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const sameFrame = (a: DrawingReviewFrame, b: DrawingReviewFrame) => a.modelId === b.modelId && a.levelId === b.levelId;
const pointMm = (p: DrawingReviewPoint): Point => [p.x, p.y, p.z];
const pointOrder = (a: Point, b: Point) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const subtract = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const digest = (value: unknown) => `sha256:${sha256HexOf(canonicalJson(value))}`;

function exactPin(rev: DrawingRevisionPin): DrawingRevisionPin {
  const { key, revision, digest } = rev.source;
  const { modelId, levelId } = rev.frame;
  return { source: { key, revision, digest, ...(rev.source.format ? { format: rev.source.format } : {}) },
    receiptId: rev.receiptId, coordinateSetupId: rev.coordinateSetupId, frame: { modelId, levelId } };
}

function segments<T>(points: readonly T[], closed: boolean): [T, T][] {
  const pairs: [T, T][] = [];
  for (let i = 1; i < points.length; i++) pairs.push([points[i - 1]!, points[i]!]);
  if (closed && points.length > 2) pairs.push([points[points.length - 1]!, points[0]!]);
  return pairs;
}

function geometryOf(f: DrawingReviewFeature, gridMm: number): Geometry | null {
  if (f.kind === "unavailable" || f.points.length < (f.closed ? 3 : 2)) return null;
  const points = f.points.map((p): Point => [Math.round(p.x / gridMm), Math.round(p.y / gridMm), Math.round(p.z / gridMm)]);
  // Exact integer differences in the chosen grid, including when coordinates cross its origin.
  if (points.some((p) => p.some((n) => !Number.isSafeInteger(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER / 2))) return null;
  const anchor = points.reduce((a, b) => pointOrder(a, b) <= 0 ? a : b);
  const edges = segments(points, f.closed).filter(([a, b]) => pointOrder(a, b) !== 0);
  if (!edges.length || (f.closed && new Set(points.map((p) => p.join(","))).size < 3)) return null;
  // An edge multiset ignores path direction and the start vertex on a closed loop.
  const shape = edges.map(([a, b]) => {
    const [from, to] = pointOrder(a, b) <= 0 ? [a, b] : [b, a];
    return `${subtract(from, anchor).join(",")}>${subtract(to, anchor).join(",")}`;
  }).sort(cmp).join(";");
  return { fixed: `${anchor.join(",")}|${shape}`, shape, anchor };
}

function featuresOf(rev: DrawingRevisionForReview, gridMm: number): Feature[] {
  const seen = new Set<string>();
  return [...rev.features].sort((a, b) => cmp(a.id, b.id)).map((record) => {
    if (!record.id || !record.localKey || seen.has(record.id)) throw new Error("Drawing features must have distinct, non-empty record IDs and a local key.");
    seen.add(record.id);
    const handle = record.handle?.trim().toUpperCase() || null;
    const ref = { receiptId: rev.receiptId, featureId: record.id, localKey: record.localKey, ...(handle ? { handle } : {}) };
    return { record, ref, handle, geometry: geometryOf(record, gridMm) };
  });
}

function groupsOf(rows: Feature[], keyOf: (f: Feature) => string | null): Map<string, Feature[]> {
  const grouped = new Map<string, Feature[]>();
  for (const f of rows) {
    const key = keyOf(f);
    if (key === null) continue;
    const list = grouped.get(key);
    if (list) list.push(f);
    else grouped.set(key, [f]);
  }
  return grouped;
}

/** Segment against a closed model envelope. Uses the same parameter interval in all three axes. */
function segmentIntersects(a: Point, b: Point, low: Point, high: Point): boolean {
  let first = 0;
  let last = 1;
  for (const axis of [0, 1, 2] as const) {
    const d = b[axis] - a[axis];
    if (d === 0) {
      if (a[axis] < low[axis] || a[axis] > high[axis]) return false;
    } else {
      const start = (low[axis] - a[axis]) / d;
      const end = (high[axis] - a[axis]) / d;
      first = Math.max(first, Math.min(start, end));
      last = Math.min(last, Math.max(start, end));
      if (first > last) return false;
    }
  }
  return true;
}

function contains2d(points: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (const [a, b] of segments(points, true)) {
    if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}

function intersects(f: Feature, envelope: DrawingImpactEnvelope | undefined): boolean {
  if (!envelope || !f.geometry) return false;
  const low = pointMm(envelope.min);
  const high = pointMm(envelope.max);
  const points = f.record.points.map(pointMm);
  if (segments(points, f.record.closed).some(([a, b]) => segmentIntersects(a, b, low, high))) return true;
  // A planar closed outline can completely surround an envelope with no edge crossing it.
  const z = points[0]?.[2];
  return f.record.closed && z !== undefined && z >= low[2] && z <= high[2] && points.every((p) => p[2] === z) && contains2d(points, low[0], low[1]);
}

function impactsOf(frame: DrawingReviewFrame, before: Feature[], after: Feature[], targets: DrawingImpactTarget[]): DrawingImpact[] {
  const refs = new Set([...before, ...after].map((f) => canonicalJson([f.ref.receiptId, f.ref.featureId])));
  return targets.flatMap(({ drawingInputs, envelope, ...target }) => {
    const reasons: DrawingImpactReason[] = [];
    if (drawingInputs?.some((ref) => refs.has(canonicalJson([ref.receiptId, ref.featureId])))) reasons.push("pinned_input");
    if (sameFrame(frame, target.frame)) {
      if (before.some((f) => intersects(f, envelope))) reasons.push("intersects_before");
      if (after.some((f) => intersects(f, envelope))) reasons.push("intersects_after");
    }
    return reasons.length ? [{ ref: { ...target, frame: { ...target.frame } }, reasons }] : [];
  });
}

function reviewDigest(review: Omit<DrawingRevisionReview, "id">): string {
  return digest(["drawing-revision-review-v1", review.before, review.after, review.gridMm, review.unchanged, review.changes]);
}

/** Read-only review of two exact receipts mapped into the same model and level. */
export function reviewDrawingRevision(before: DrawingRevisionForReview, after: DrawingRevisionForReview, options: { readonly gridMm: number; readonly targets?: readonly DrawingImpactTarget[] }): DrawingRevisionReview {
  const grid = options.gridMm;
  if (!(Number.isFinite(grid) && grid > 0)) throw new Error("Choose a positive drawing comparison grid in millimetres.");
  const a = exactPin(before);
  const b = exactPin(after);
  for (const pin of [a, b]) if (![pin.source.key, pin.source.revision, pin.source.digest, pin.receiptId, pin.coordinateSetupId, pin.frame.modelId, pin.frame.levelId].every((v) => v.trim())) throw new Error("Pin both drawing receipts, source revisions, content and coordinate setups before review.");
  if (a.source.key !== b.source.key || !sameFrame(a.frame, b.frame)) throw new Error("Review two versions of the same drawing in one model and level frame.");
  if (a.receiptId === b.receiptId || a.source.revision === b.source.revision) throw new Error("Review two distinct source revisions with distinct receipts.");
  const targets = [...(options.targets ?? [])].sort((x, y) => cmp(canonicalJson([x.frame.modelId, x.elementId]), canonicalJson([y.frame.modelId, y.elementId])));
  const targetKeys = new Set<string>();
  for (const target of targets) {
    const key = canonicalJson([target.frame.modelId, target.elementId]);
    if (targetKeys.has(key) || !Number.isSafeInteger(target.elementVersion) || target.elementVersion < 0) throw new Error("Each impact target needs one valid, versioned native element reference.");
    targetKeys.add(key);
    if (target.envelope) {
      const low = pointMm(target.envelope.min);
      const high = pointMm(target.envelope.max);
      if (low.some((n, i) => !Number.isFinite(n) || !Number.isFinite(high[i]) || n > high[i]!)) throw new Error("An impact envelope needs finite, ordered model coordinates.");
    }
  }
  const from = featuresOf(before, grid);
  const to = featuresOf(after, grid);
  const left = new Set(from);
  const right = new Set(to);
  const changes: DrawingRevisionChange[] = [];
  let unchanged = 0;
  function take(x: Feature[], y: Feature[]): void {
    x.forEach((f) => left.delete(f));
    y.forEach((f) => right.delete(f));
  }
  function add(x: Feature[], y: Feature[], kind: DrawingRevisionChange["kind"], evidence: DrawingRevisionChange["evidence"], extra: Pick<DrawingRevisionChange, "translationMm" | "layerChanged"> = {}): void {
    take(x, y);
    const prior = x.map((f) => f.ref);
    const next = y.map((f) => f.ref);
    const id = digest([kind, evidence, prior, next]);
    changes.push({ id, kind, evidence, before: prior, after: next, ...extra, impacts: impactsOf(a.frame, x, y, targets) });
  }

  const oldHandles = groupsOf(from, (f) => f.handle);
  const newHandles = groupsOf(to, (f) => f.handle);
  for (const key of [...new Set([...oldHandles.keys(), ...newHandles.keys()])].sort(cmp)) {
    const x = oldHandles.get(key) ?? [];
    const y = newHandles.get(key) ?? [];
    if (x.length > 1 || y.length > 1) add(x, y, "ambiguous", "duplicate_handle");
    else if (x[0] && y[0]) {
      const geometry = x[0].geometry;
      const next = y[0].geometry;
      const layerChanged = x[0].record.layer !== y[0].record.layer ? { layerChanged: true as const } : {};
      if (!geometry || !next) add(x, y, "ambiguous", "unavailable_geometry", layerChanged);
      else if (geometry.fixed === next.fixed) {
        if (layerChanged.layerChanged) add(x, y, "layer_changed", "stable_handle", layerChanged);
        else { take(x, y); unchanged++; }
      } else if (geometry.shape === next.shape) {
        const [dx, dy, dz] = subtract(next.anchor, geometry.anchor);
        add(x, y, "moved", "stable_handle", { ...layerChanged, translationMm: { x: dx * grid, y: dy * grid, z: dz * grid } });
      } else add(x, y, "geometry_changed", "stable_handle", layerChanged);
    }
  }

  // A handle-free vector ordinal can change when a PDF is regenerated. Only unique identical linework is an unchanged match.
  function pairUnidentified(keyOf: (f: Feature) => string | null, sameGeometry: boolean): void {
    const old = groupsOf([...left], keyOf);
    const next = groupsOf([...right], keyOf);
    for (const key of [...old.keys()].sort(cmp)) {
      const x = old.get(key) ?? [];
      const y = next.get(key) ?? [];
      if (!y.length || [...x, ...y].every((f) => f.handle)) continue;
      if (sameGeometry && x.length === 1 && y.length === 1) { take(x, y); unchanged++; }
      else add(x, y, "ambiguous", "missing_identity");
    }
  }
  pairUnidentified((f) => f.geometry ? canonicalJson([f.record.layer, f.geometry.fixed]) : null, true);
  pairUnidentified((f) => canonicalJson([f.record.layer, f.record.kind]), false);
  for (const f of left) add([f], [], "removed", f.handle ? "different_handle" : "unmatched_geometry");
  for (const f of right) add([], [f], "added", f.handle ? "different_handle" : "unmatched_geometry");

  changes.sort((x, y) => cmp(x.id, y.id));
  const review = { before: a, after: b, gridMm: grid, unchanged, changes };
  return { ...review, id: reviewDigest(review) };
}

export interface DrawingReplacementDecision {
  readonly reviewId: string;
  readonly decidedBy: string;
  readonly decidedAt: string;
  readonly note: string;
}

export interface DrawingReplacementState {
  readonly current: DrawingRevisionPin;
  readonly history: readonly { readonly decision: DrawingReplacementDecision; readonly review: DrawingRevisionReview }[];
}

/** A host can persist this pointer only after an explicit acceptance. No model element is written. */
export function acceptDrawingReplacement(state: DrawingReplacementState, review: DrawingRevisionReview, acceptance: DrawingReplacementDecision): DrawingReplacementState {
  if (acceptance.reviewId !== review.id || review.id !== reviewDigest(review)) throw new Error("Accept the exact drawing review that was shown.");
  if (canonicalJson(state.current) !== canonicalJson(review.before)) throw new Error("The referenced drawing changed. Review the current revision before replacing it.");
  if (![acceptance.decidedBy, acceptance.decidedAt, acceptance.note].every((v) => v.trim())) throw new Error("Record who accepted the drawing replacement, when and why.");
  // History is independent of the returned preview values. A caller editing a preview cannot rewrite a recorded decision.
  const storedReview = JSON.parse(canonicalJson(review)) as DrawingRevisionReview;
  return { current: exactPin(review.after), history: [...state.history, { decision: { ...acceptance }, review: storedReview }] };
}
