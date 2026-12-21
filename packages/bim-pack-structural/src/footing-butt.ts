import type { Vec2 } from "@permitzip/bim-kernel";

/**
 * A strip footing that butts to pads: `struct.footing_butts_to` on the strip is `{ "pads": [id, …], "tolMm": n }`.
 *
 * It is an explicit, reversible association between two footings that each keep their own id, type, mark, tags and
 * schedule row. It never merges them. What it changes is how the STRIP's concrete is computed: the part of the strip that
 * lies under a pad is the pad's concrete, so it is taken out of the strip (and counted once, in the pad); where the strip
 * is deeper than the pad, the part below the pad's bottom stays the strip's. Editing the pad (moving, resizing, turning,
 * changing its thickness) changes the strip's termination with no further edit, because nothing is stored but the link.
 *
 * It states nothing about structural continuity, load transfer or a shared design.
 *
 * The geometry here is pure: callers hand in each footing's world outline and depth. A pad or strip whose outline isn't
 * convex, a stepped one, a pad whose top is not within `tolMm` of the strip's, or one that no longer exists leaves that
 * pad out (the strip is then drawn and counted without it) and says why.
 */
export const FOOTING_BUTTS_KEY = "struct.footing_butts_to";
export const BUTTS_MAX = 16;
export const BUTT_TOL_MAX_MM = 50;
const EPS_AREA_MM2 = 1;

export interface Butts {
  readonly pads: readonly string[];
  readonly tolMm: number;
}
export type ButtsRead = { readonly kind: "none" } | { readonly kind: "ok"; readonly butts: Butts } | { readonly kind: "invalid"; readonly reason: string };

export function readFootingButts(values: unknown): ButtsRead {
  const raw = values && typeof values === "object" ? (values as Record<string, unknown>)[FOOTING_BUTTS_KEY] : undefined;
  if (raw === undefined || raw === null || raw === "") return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { kind: "invalid", reason: "the stored butt-to list is not valid JSON" };
  }
  const o = parsed as { pads?: unknown; tolMm?: unknown } | null;
  if (!o || !Array.isArray(o.pads) || !o.pads.every((x) => typeof x === "string" && x.length > 0) || typeof o.tolMm !== "number" || !(o.tolMm >= 0) || o.tolMm > BUTT_TOL_MAX_MM) return { kind: "invalid", reason: `the stored butt-to list is not { pads: [ids], tolMm: 0 to ${BUTT_TOL_MAX_MM} }` };
  const pads = [...new Set(o.pads as string[])];
  if (pads.length === 0) return { kind: "none" };
  if (pads.length > BUTTS_MAX) return { kind: "invalid", reason: `a strip butts to at most ${BUTTS_MAX} footings` };
  return { kind: "ok", butts: { pads, tolMm: o.tolMm } };
}

export const buttsText = (butts: Butts): string => JSON.stringify({ pads: [...new Set(butts.pads)], tolMm: butts.tolMm });

type Pt = Vec2;
const cross = (a: Pt, b: Pt, p: Pt) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
const signedArea = (poly: readonly Pt[]) => poly.reduce((s, q, i) => s + (q.x * poly[(i + 1) % poly.length]!.y - poly[(i + 1) % poly.length]!.x * q.y), 0) / 2;
const area = (poly: readonly Pt[]) => Math.abs(signedArea(poly));

/** Counter-clockwise copy. */
export const ccw = (poly: readonly Pt[]): Pt[] => (signedArea(poly) < 0 ? [...poly].reverse() : [...poly]);

/** Whether a simple polygon is convex (collinear corners allowed). */
export function isConvex(poly: readonly Pt[]): boolean {
  if (poly.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const c = cross(poly[i]!, poly[(i + 1) % poly.length]!, poly[(i + 2) % poly.length]!);
    if (Math.abs(c) < 1e-6) continue;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return sign !== 0;
}

/** The part of a polygon on one side of the line a→b (left when `left`), by Sutherland–Hodgman against one half-plane. */
function clipSide(poly: readonly Pt[], a: Pt, b: Pt, left: boolean): Pt[] {
  const out: Pt[] = [];
  const side = (p: Pt) => (left ? 1 : -1) * cross(a, b, p);
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i]!;
    const prev = poly[(i + poly.length - 1) % poly.length]!;
    const sc = side(cur);
    const sp = side(prev);
    if (sc >= 0) {
      if (sp < 0) out.push(cross2(prev, cur, sp, sc));
      out.push(cur);
    } else if (sp >= 0 && sp > 0) out.push(cross2(prev, cur, sp, sc));
  }
  return out.filter((q, i) => { const n = out[(i + 1) % out.length]!; return Math.hypot(q.x - n.x, q.y - n.y) > 1e-6; });
}
const cross2 = (p: Pt, q: Pt, sp: number, sq: number): Pt => {
  const t = sp / (sp - sq);
  return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
};

/** `subject` minus a convex `clip`: the pieces outside it (disjoint interiors) and the part inside. Both counter-clockwise. */
export function subtractConvex(subject: readonly Pt[], clip: readonly Pt[]): { readonly outside: Pt[][]; readonly inside: Pt[] | null } {
  const outside: Pt[][] = [];
  let inside: Pt[] = [...subject];
  for (let i = 0; i < clip.length && inside.length >= 3; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const out = clipSide(inside, a, b, false);
    if (out.length >= 3 && area(out) > EPS_AREA_MM2) outside.push(out);
    inside = clipSide(inside, a, b, true);
  }
  return { outside, inside: inside.length >= 3 && area(inside) > EPS_AREA_MM2 ? inside : null };
}

export interface ButtInput {
  /** The strip's world outline, its thickness, and its top elevation (mm). */
  readonly strip: { readonly outline: readonly Pt[]; readonly thicknessMm: number; readonly topMm: number; readonly stepped: boolean };
  readonly pads: readonly { readonly id: string; readonly outline: readonly Pt[] | null; readonly thicknessMm: number | null; readonly topMm: number | null; readonly stepped: boolean; readonly exists: boolean }[];
  readonly tolMm: number;
}
/** A slab of the strip's concrete: a plan polygon between two depths below the strip's top. */
export interface ButtSlab {
  readonly outline: readonly Pt[];
  readonly fromMm: number;
  readonly toMm: number;
}
export interface ButtResult {
  /** The pads that took part. */
  readonly active: readonly string[];
  /** Why each pad left out is not part of it. */
  readonly inactive: readonly { readonly id: string; readonly reason: string }[];
  readonly slabs: readonly ButtSlab[];
  /** The strip's plan area outside every pad, mm². */
  readonly areaMm2: number;
  readonly volumeMm3: number;
}

/** The strip's concrete with the pads taken out of it. With no active pad this is the strip alone, as if it butted to nothing. */
export function computeButt(input: ButtInput): ButtResult {
  const inactive: { id: string; reason: string }[] = [];
  const strip = ccw(input.strip.outline);
  const t = input.strip.thicknessMm;
  const whole = (): ButtResult => ({ active: [], inactive, slabs: [{ outline: strip, fromMm: 0, toMm: t }], areaMm2: area(strip), volumeMm3: area(strip) * t });
  if (input.strip.stepped) {
    for (const p of input.pads) inactive.push({ id: p.id, reason: "the strip has a stepped bottom, which can't butt to a footing" });
    return whole();
  }
  if (!isConvex(strip)) {
    for (const p of input.pads) inactive.push({ id: p.id, reason: "the strip's outline isn't convex" });
    return whole();
  }
  let pieces: Pt[][] = [strip];
  const under: ButtSlab[] = [];
  const active: string[] = [];
  for (const pad of input.pads) {
    const bad = !pad.exists ? "it no longer exists" : !pad.outline || pad.thicknessMm === null || pad.topMm === null ? "it has no usable outline or thickness" : pad.stepped ? "it has a stepped bottom" : !isConvex(pad.outline) ? "its outline isn't convex" : Math.abs(pad.topMm - input.strip.topMm) > input.tolMm ? `its top is ${Math.abs(pad.topMm - input.strip.topMm).toFixed(1)} mm from the strip's, more than the ${input.tolMm} mm tolerance` : null;
    if (bad) {
      inactive.push({ id: pad.id, reason: bad });
      continue;
    }
    const clip = ccw(pad.outline!);
    const next: Pt[][] = [];
    let touched = false;
    for (const piece of pieces) {
      const r = subtractConvex(piece, clip);
      if (r.inside) {
        touched = true;
        // The strip is deeper than the pad: the part below the pad's bottom is still the strip's.
        if (t - pad.thicknessMm! > 0.5) under.push({ outline: r.inside, fromMm: pad.thicknessMm!, toMm: t });
      }
      next.push(...r.outside);
    }
    if (touched) active.push(pad.id);
    pieces = next;
  }
  if (active.length === 0) return whole();
  const slabs: ButtSlab[] = [...pieces.map((outline) => ({ outline, fromMm: 0, toMm: t })), ...under];
  const areaMm2 = pieces.reduce((s, p) => s + area(p), 0);
  const volumeMm3 = slabs.reduce((s, sl) => s + area(sl.outline) * (sl.toMm - sl.fromMm), 0);
  return { active, inactive, slabs, areaMm2, volumeMm3 };
}
