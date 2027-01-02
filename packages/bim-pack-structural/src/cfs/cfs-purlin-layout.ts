// SPDX-License-Identifier: Apache-2.0
import { derivedId, lengthText, levelOf, planHostHoles, wallBodyProfile, type BimElement, type UnitSystem, type Vec2 } from "@permitzip/bim-kernel";
import { placedBeam, placedColumn } from "../frame";
import { inputDigest } from "../json-parts";
import type { FramingFinding } from "../wood-framing/wall-framing-members";
import { openingsOf } from "../wood-framing/wall-framing-from-model";
import { readRoofHost, roofSupportOf, type RoofLoadedArea } from "../wood-roof/roof-framing-from-model";
import { planeZ, type RoofPlane } from "../wood-roof/roof-framing-members";
import type { Asked } from "./cfs-kept";
import { throughSectionProblem } from "./cfs-purlin-input";
import type { CfsPurlinJoint, CfsPurlinLayout, CfsPurlinSettings } from "./cfs-purlin-settings";
import { pick } from "./plane-frame";
import type { CfsZee } from "./cfs-zee";

/**
 * Lines of Z purlins on a roof, or girts on a wall, laid from the model: the
 * roof's planes or the wall's face, and the frames, walls and columns the
 * engineer names. Nothing here moves a support or picks one. A line bears on the
 * named supports it crosses squarely and touches, and whatever this can't
 * frame is said and left out.
 *
 * Distances up the surface are along it. World mm throughout.
 */

const IN = 25.4;
type Elements = Readonly<Record<string, BimElement>>;
export interface Vec3 { readonly x: number; readonly y: number; readonly z: number }

/** What a line is set out from: along it, up its surface, and out through its panel. */
export interface PurlinAxes { readonly along: Vec3; readonly up: Vec3; readonly out: Vec3 }
export interface PurlinSupport { readonly id: string; readonly kind: "beam" | "wall" | "column"; /** From the line's start. */ readonly atMm: number; readonly widthMm: number | null }
export interface PurlinPiece { readonly key: string; readonly id: string; readonly section: number; readonly fromMm: number; readonly toMm: number }
export interface PurlinLine {
  readonly key: string;
  readonly plane: string;
  /** On the outer face of its outer flange, at the web. */
  readonly start: Vec3;
  readonly lengthMm: number;
  readonly axes: PurlinAxes;
  /** Up the surface from its low edge. */
  readonly upMm: number;
  /** The width of roof or wall whose load it takes. */
  readonly tributaryMm: number;
  readonly slope: number;
  readonly supports: readonly PurlinSupport[];
  readonly spansMm: readonly number[];
  readonly overhangMm: readonly [number, number];
  readonly sections: readonly number[];
  readonly pieces: readonly PurlinPiece[];
}
export interface PurlinLaid {
  readonly role: "purlin" | "girt";
  readonly lines: readonly PurlinLine[];
  readonly findings: readonly FramingFinding[];
  readonly signature: string;
  readonly reads: readonly string[];
  readonly planes: readonly RoofLoadedArea[];
  readonly planePlanes: ReadonlyMap<string, RoofPlane>;
}

/** Steel past its last support no farther than this is its seat. The span is then taken from the steel's own end, so all of the load is on it. */
const SEAT_MM = 305;
const TOUCH_MM = 13;
/** One degree: the slotted holes and bearing the checks count are for steel that crosses squarely. */
const SQUARE = 0.0175;

export const cfsPurlinPieceId = (setId: string, key: string): string => derivedId(`${setId}~${key}`);
const error = (code: string, message: string, extra: Partial<FramingFinding> = {}): FramingFinding => ({ code, severity: "error", message, incomplete: true, ...extra });
const levelMm = (elements: Elements, el: BimElement): number => levelOf(elements, el)?.elevationMm ?? 0;
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;

/** Where lines go up a surface `high` long: as stated, or no more than the spacing apart between the two edges. */
export function purlinStations(l: Pick<CfsPurlinLayout, "spacingMm" | "lowEdgeMm" | "highEdgeMm" | "atMm">, high: number): readonly number[] {
  if (l.atMm) return [...l.atMm].sort((a, b) => a - b);
  const [from, to] = [l.lowEdgeMm, high - l.highEdgeMm];
  if (to < from) return [];
  const n = Math.max(1, Math.ceil((to - from) / l.spacingMm - 1e-6));
  return to - from < 1 ? [from] : Array.from({ length: n + 1 }, (_, k) => from + ((to - from) * k) / n);
}

/** One flat stretch lines are laid on, as a rectangle: `s` along the lines, `h` up its surface. */
interface Face {
  readonly id: string; readonly long: number; readonly high: number; readonly slope: number; readonly axes: PurlinAxes;
  /** The outer flange's outer face at s, h. */
  readonly at: (s: number, h: number) => Vec3;
  readonly holes: readonly { readonly name: string; readonly s: readonly [number, number]; readonly h: readonly [number, number] }[];
  /** The named support where the line at `h` crosses it. */
  readonly cross: (id: string, h: number, deep: readonly number[]) => PurlinSupport | string | null;
}

export function layPurlins(ask: Asked, setId: string, host: BimElement, settings: CfsPurlinSettings, units: UnitSystem | undefined): PurlinLaid {
  const l = settings.layout as CfsPurlinLayout;
  const girt = host.kind === "wall";
  const findings: FramingFinding[] = [];
  const say = (mm: number) => lengthText(mm, units);
  const made = girt ? wallFace(ask, host, settings, findings, say) : roofFaces(ask, host, l, settings, findings, say);
  const { faces, reads, planes, planePlanes } = made;
  const lines: PurlinLine[] = [];
  const used = new Set<string>();
  const refusals = new Map<string, string>();
  const edges = settings.design?.edges;
  const deep = (settings.design?.support.on ?? "flange") === "flange";
  const word = girt ? "Girt" : "Purlin";
  for (const face of faces) {
    const stations = purlinStations(l, face.high);
    const out = stations.filter((h) => h < 0 || h > face.high + 1);
    if (!stations.length || out.length) { findings.push(error("lines-off", `${girt ? "The wall" : `Roof plane ${face.id}`} is ${say(face.high)} up its surface. ${stations.length ? "A line is stated past its edge." : "The edge distances leave no room for a line."}`, { subject: face.id })); continue; }
    stations.forEach((h, k) => {
      const key = girt ? `G${k + 1}` : `${face.id}-P${k + 1}`;
      const below = k === 0 ? h * (edges?.low ? 0.5 : 1) : (h - pick(stations, k - 1)) / 2;
      const above = k === stations.length - 1 ? (face.high - h) * (edges?.high ? 0.5 : 1) : (pick(stations, k + 1) - h) / 2;
      const found: PurlinSupport[] = [];
      for (const id of new Set(l.supports)) {
        const s = face.cross(id, h, l.sections.map((x) => x.depthIn * IN));
        if (typeof s === "string") { refusals.set(id, s); continue; }
        if (!s) continue;
        used.add(id);
        found.push(s);
      }
      found.sort((a, b) => a.atMm - b.atMm);
      const supports = found.filter((s, q) => q === 0 || s.atMm - pick(found, q - 1).atMm > 150);
      const flange = Math.max(...l.sections.map((x) => Math.max(x.topFlangeIn, x.bottomFlangeIn))) * IN;
      const hit = face.holes.filter((o) => h > o.h[0] - flange && h < o.h[1] + flange);
      for (const part of runsPast(supports, hit, face.long)) {
        const name = part.cut === null ? key : `${key}${part.cut}`;
        const line = lineOf(setId, name, face, h, below + above, part, l);
        if ("refused" in line) findings.push(error("line-not-framed", `${word} ${name}: ${line.refused}`, { subject: name }));
        else lines.push(line);
      }
      for (const o of hit) findings.push(error("opening-not-framed", `${o.name} is across ${word.toLowerCase()} ${key}. The span it is in is left out: frame it, and what the opening's edges bear on, by hand.`, { subject: `${key}:${o.name}` }));
    });
  }
  for (const [id, why] of refusals) findings.push(error("support-not-bearing", why, { subject: id }));
  for (const id of new Set(l.supports)) if (!used.has(id) && !refusals.has(id) && faces.length) findings.push({ code: "support-unused", severity: "warning", subject: id, message: `No ${word.toLowerCase()} crosses support ${id}: it carries none of them.` });
  const wide = settings.design?.support.bearingIn;
  const narrow = deep && wide !== undefined ? lines.flatMap((x) => x.supports).find((s) => s.widthMm !== null && wide * IN > s.widthMm + 1) : undefined;
  if (narrow) findings.push(error("bearing-too-long", `The flange is stated to bear on ${wide} in of each support, and ${narrow.id} is ${say(narrow.widthMm ?? 0)} wide. State what it has (design.support.bearingIn, or supportAt for one support).`, { subject: narrow.id }));
  const { supports: _supports, ...shape } = l;
  return { role: girt ? "girt" : "purlin", lines, findings, reads: [...reads, ...l.supports], planes, planePlanes, signature: inputDigest([shape, lines.map((x) => [x.key, x.start, x.lengthMm, x.axes, x.tributaryMm, x.supports]), findings.map((f) => f.message)]) };
}

interface Stretch { readonly cut: string | null; readonly from: number; readonly to: number; readonly supports: readonly PurlinSupport[] }
/** A line whole, or what is left of it on each side of the spans with an opening in them. */
function runsPast(supports: readonly PurlinSupport[], holes: Face["holes"], long: number): Stretch[] {
  if (!holes.length) return [{ cut: null, from: 0, to: long, supports }];
  const edges = [0, ...supports.map((s) => s.atMm), long];
  const open = edges.slice(1).map((b, k) => { const a = pick(edges, k); return holes.some((o) => o.s[1] > a + 1 && o.s[0] < b - 1); });
  const out: Stretch[] = [];
  let from: number | null = null;
  open.forEach((lost, k) => {
    if (!lost && from === null) from = k;
    if (from !== null && (lost || k === open.length - 1)) {
      const last = lost ? k : k + 1;
      const [a, b] = [pick(edges, from), pick(edges, last)];
      const mine = supports.filter((s) => s.atMm >= a - 1 && s.atMm <= b + 1);
      if (mine.length > 1) out.push({ cut: String.fromCharCode(97 + out.length), from: a, to: b, supports: mine });
      from = null;
    }
  });
  return out;
}

function lineOf(setId: string, key: string, face: Face, h: number, tributaryMm: number, part: Stretch, l: CfsPurlinLayout): PurlinLine | { readonly refused: string } {
  const { supports } = part;
  if (supports.length < 2) return { refused: `it crosses ${supports.length === 1 ? `only ${pick(supports, 0).id}` : "none"} of the stated supports. It needs two.` };
  const length = part.to - part.from;
  const at = supports.map((s) => ({ ...s, atMm: s.atMm - part.from }));
  const [left, right] = [pick(at, 0).atMm, length - pick(at, at.length - 1).atMm];
  const overhangMm = [left > SEAT_MM ? left : 0, right > SEAT_MM ? right : 0] as const;
  const marks = at.map((s) => s.atMm);
  if (!overhangMm[0]) marks[0] = 0;
  if (!overhangMm[1]) marks[marks.length - 1] = length;
  const spansMm = marks.slice(1).map((m, k) => m - pick(marks, k));
  const n = spansMm.length;
  if (l.spanSections && l.spanSections.length !== n) return { refused: `it has ${n} spans, and spanSections states ${l.spanSections.length}.` };
  if (Array.isArray(l.joints) && l.joints.length !== n - 1) return { refused: `it has ${n - 1} supports between its ends, and joints states ${l.joints.length}.` };
  const sections = l.spanSections ?? spansMm.map(() => 0);
  if (sections.some((k) => !l.sections[k])) return { refused: "a span names a section that isn't listed." };
  const joint = (k: number): CfsPurlinJoint => (Array.isArray(l.joints) ? pick(l.joints, k) : l.joints);
  for (let k = 0; k < n - 1; k++) {
    const problem = throughSectionProblem(joint(k), sections, k);
    if (problem) return { refused: `Support ${k + 2}: ${problem}` };
  }
  const pieces: PurlinPiece[] = [];
  let from = 0;
  spansMm.forEach((_, k) => {
    const j = k < n - 1 ? joint(k) : "end";
    if (j === "through") return;
    const support = pick(marks, k + 1);
    const to = j === "end" ? length : typeof j === "object" ? support + j.rightFt * 12 * IN : support;
    const name = `${key}:${pieces.length + 1}`;
    pieces.push({ key: name, id: cfsPurlinPieceId(setId, name), section: pick(sections, k), fromMm: from, toMm: to });
    from = typeof j === "object" ? support - j.leftFt * 12 * IN : support;
  });
  return { key, plane: face.id, start: face.at(part.from, h), lengthMm: length, axes: face.axes, upMm: h, tributaryMm, slope: face.slope, supports: at, spansMm, overhangMm, sections, pieces };
}

interface Faces { readonly faces: readonly Face[]; readonly reads: readonly string[]; readonly planes: readonly RoofLoadedArea[]; readonly planePlanes: ReadonlyMap<string, RoofPlane> }
const NO_FACES: Faces = { faces: [], reads: [], planes: [], planePlanes: new Map() };

function roofFaces(ask: Asked, roof: BimElement, l: CfsPurlinLayout, settings: CfsPurlinSettings, findings: FramingFinding[], say: (mm: number) => string): Faces {
  const host = ask.read((m) => { const r = readRoofHost(m, [roof.id]); return "problem" in r ? r : { facets: r.facets, hosted: r.hosted, joined: r.joined }; });
  if ("problem" in host) { findings.push(error("unsupported-roof", host.problem)); return NO_FACES; }
  const rings = ask.read((m) => planHostHoles(m, roof));
  const known = new Set(host.facets.map((f) => f.id));
  for (const id of l.planes ?? []) if (!known.has(id)) findings.push(error("no-plane", `The roof has no plane ${id}. It has ${[...known].join(", ")}.`, { subject: id }));
  const faces: Face[] = [];
  const planes: RoofLoadedArea[] = [];
  const planePlanes = new Map<string, RoofPlane>();
  for (const f of host.facets) {
    if (l.planes && !l.planes.includes(f.id)) continue;
    const { rise } = f.plane;
    const tan = Math.hypot(rise.x, rise.y);
    const flat = tan < 1e-4;
    if (flat && l.directionDeg === undefined) { findings.push(error("no-direction", `Roof plane ${f.id} is flat. State which way its purlins run (directionDeg).`, { subject: f.id })); continue; }
    const turn = ((l.directionDeg ?? 0) * Math.PI) / 180;
    const u: Vec2 = flat ? { x: -Math.sin(turn), y: Math.cos(turn) } : { x: rise.x / tan, y: rise.y / tan };
    // From the end with the lower X, or the lower Y where the line runs with Y: so its number of supports counts the same way on both sides of a ridge.
    const e: Vec2 = { x: u.y, y: -u.x };
    const d: Vec2 = e.x > 1e-6 || (Math.abs(e.x) <= 1e-6 && e.y > 0) ? e : { x: -e.x, y: -e.y };
    const [ss, vs] = [f.outline.map((p) => dot(p, d)), f.outline.map((p) => dot(p, u))];
    const [s0, s1, v0, v1] = [Math.min(...ss), Math.max(...ss), Math.min(...vs), Math.max(...vs)];
    const area = Math.abs(f.outline.reduce((sum, p, k) => { const q = pick(f.outline, (k + 1) % f.outline.length); return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;
    if (Math.abs(area - (s1 - s0) * (v1 - v0)) > 0.005 * area) { findings.push(error("unsupported-roof", `Roof plane ${f.id} isn't a rectangle square to its slope (a hip, a valley or a skewed edge). Its purlins would end on lines nothing here checks, so it isn't framed.`, { subject: f.id })); continue; }
    const cos = 1 / Math.hypot(1, flat ? 0 : tan);
    const sin = flat ? 0 : tan * cos;
    const plan = (s: number, h: number): Vec2 => ({ x: d.x * (s0 + s) + u.x * (v0 + h * cos), y: d.y * (s0 + s) + u.y * (v0 + h * cos) });
    const box = (r: readonly Vec2[], name: string) => { const [a, b] = [r.map((p) => dot(p, d) - s0), r.map((p) => (dot(p, u) - v0) / cos)]; return { name, s: [Math.min(...a), Math.max(...a)] as const, h: [Math.min(...b), Math.max(...b)] as const }; };
    const holes = rings.map((r, k) => box(r, `Roof opening ${k + 1}`)).filter((o) => o.s[1] > 1 && o.s[0] < s1 - s0 - 1 && o.h[1] > 1 && o.h[0] < (v1 - v0) / cos - 1);
    const cross: Face["cross"] = (id, h, deep) => {
      const w = ask.read((m) => roofLine(m, id));
      if (typeof w === "string") return w;
      const [a, b] = [w.a, w.b].map((p) => ({ s: dot(p, d) - s0, v: (dot(p, u) - v0) / cos })) as [{ s: number; v: number }, { s: number; v: number }];
      const up = b.v - a.v;
      if (Math.abs(b.s - a.s) > SQUARE * Math.abs(up)) {
        // One that runs with the purlins is on another side of the building, or under a wall: it isn't a mistake in this plane.
        return Math.abs(b.s - a.s) > 50 * Math.abs(up) ? null : `Support ${id} crosses the purlins of plane ${f.id} at an angle that isn't square. Only square crossings are framed.`;
      }
      if (h < Math.min(a.v, b.v) - 50 || h > Math.max(a.v, b.v) + 50) return null;
      const atMm = (a.s + b.s) / 2;
      if (atMm < -SEAT_MM || atMm > s1 - s0 + SEAT_MM) return null;
      const p = plan(Math.min(Math.max(atMm, 0), s1 - s0), h);
      const under = planeZ(f.plane, p);
      const top = w.topAt(p);
      if (top === null) return `Support ${id} has no level or size to bear on.`;
      const seat = supportOf(settings, id).on;
      const gaps = deep.map((mm) => under - mm / cos - top);
      const gap = pick([...gaps].sort((x, y) => Math.abs(x) - Math.abs(y)), 0);
      if (seat === "flange" ? Math.abs(gap) > TOUCH_MM : top > under + TOUCH_MM || top < under - Math.max(...deep) / cos - TOUCH_MM) {
        return `The top of support ${id} is ${say(Math.abs(gap))} ${gap > 0 ? "below" : "above"} the underside of the purlins on plane ${f.id}, so they don't sit on it. Move the frame or the roof, or change the section: nothing is moved here.`;
      }
      return { id, kind: w.kind, atMm: Math.min(Math.max(atMm, 0), s1 - s0), widthMm: w.widthMm };
    };
    faces.push({
      id: f.id, long: s1 - s0, high: (v1 - v0) / cos, slope: flat ? 0 : tan, holes, cross,
      axes: { along: { ...d, z: 0 }, up: { x: u.x * cos, y: u.y * cos, z: sin }, out: { x: -u.x * sin, y: -u.y * sin, z: cos } },
      at: (s, h) => { const p = plan(s, h); return { ...p, z: planeZ(f.plane, p) }; },
    });
    planes.push({ hostId: roof.id, facetId: f.id, loaded: [f.outline], covered: [] });
    planePlanes.set(f.id, f.plane);
  }
  return { faces, reads: [...host.hosted], planes, planePlanes };
}

export const supportOf = (s: CfsPurlinSettings, id: string) => s.design?.supportAt?.[id] ?? s.design?.support ?? { on: "flange" as const, fastened: false };

interface SupportLine { readonly kind: "beam" | "wall"; readonly a: Vec2; readonly b: Vec2; readonly widthMm: number | null; readonly topAt: (p: Vec2) => number | null }
/** A named frame or wall as a line in plan with a top, or why it isn't one. */
function roofLine(elements: Elements, id: string): SupportLine | string {
  const el = elements[id];
  if (!el) return `Support ${id} is not in the model.`;
  if (el.kind === "beam") {
    const b = placedBeam(elements, el);
    if (!b || b.verticalDepthMm === null || b.dropMm === null) return `Beam ${id} has no level or no depth, so where its top is isn't known.`;
    const [dx, dy] = [b.end.x - b.start.x, b.end.y - b.start.y];
    const long = dx * dx + dy * dy || 1;
    const rise = b.verticalDepthMm - b.dropMm;
    return { kind: "beam", a: b.start, b: b.end, widthMm: b.widthMm, topAt: (p) => b.startZMm + rise + (b.endZMm - b.startZMm) * Math.min(1, Math.max(0, ((p.x - b.start.x) * dx + (p.y - b.start.y) * dy) / long)) };
  }
  if (el.kind === "wall") {
    const w = roofSupportOf(elements, id);
    return "error" in w ? `${w.error}.` : { kind: "wall", a: el.start, b: el.end, widthMm: el.thickness, topAt: w.topAt };
  }
  return `Support ${id} is a ${el.kind}. Purlins bear on beams and walls here.`;
}

function wallFace(ask: Asked, wall: Extract<BimElement, { kind: "wall" }>, settings: CfsPurlinSettings, findings: FramingFinding[], say: (mm: number) => string): Faces {
  const base = ask.of((m) => levelMm(m, wall));
  const profile = wallBodyProfile(wall);
  if (profile && new Set(profile.map((p) => Math.round(p.topMm))).size > 1) { findings.push(error("unsupported-wall", `Wall ${wall.id} has a sloped or stepped top. Girts are laid on a wall of one height: split it at the eave, or frame it by hand.`)); return NO_FACES; }
  const long = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  if (long < 1) { findings.push(error("unsupported-wall", `Wall ${wall.id} has no length.`)); return NO_FACES; }
  const d: Vec2 = { x: (wall.end.x - wall.start.x) / long, y: (wall.end.y - wall.start.y) / long };
  const n: Vec2 = { x: -d.y, y: d.x };
  const l = settings.layout as CfsPurlinLayout;
  type Col = NonNullable<ReturnType<typeof placedColumn>>;
  const columns = new Map<string, Col | string>();
  for (const id of new Set(l.supports)) {
    columns.set(id, ask.read((m): Col | string => { const el = m[id]; return !el ? `Support ${id} is not in the model.` : el.kind !== "column" ? `Support ${id} is a ${el.kind}. Girts bear on columns here.` : (placedColumn(m, el) ?? `Column ${id} has no level.`); }));
  }
  const off = (c: Col) => (c.position.x - wall.start.x) * n.x + (c.position.y - wall.start.y) * n.y;
  const sides = [...columns.values()].flatMap((c) => (typeof c === "string" ? [] : [off(c)]));
  if (sides.some((v) => v > 0) && sides.some((v) => v < 0)) { findings.push(error("unsupported-wall", `The named columns stand on both sides of wall ${wall.id}. Name those on one side.`)); return NO_FACES; }
  /** Toward the columns. */
  const side = sides.some((v) => v > 0) ? 1 : -1;
  const inward = { x: n.x * side, y: n.y * side };
  const openings = ask.read((m) => openingsOf(m, wall));
  const face0 = wall.thickness / 2;
  const cross: Face["cross"] = (id, h, deep) => {
    const c = columns.get(id);
    if (c === undefined) return null;
    if (typeof c === "string") return c;
    const atMm = (c.position.x - wall.start.x) * d.x + (c.position.y - wall.start.y) * d.y;
    if (atMm < -SEAT_MM || atMm > long + SEAT_MM) return null;
    if (base + h < c.baseZMm - 1 || base + h > c.topZMm + 1) return null;
    const turn = (c.rotationDeg * Math.PI) / 180;
    const reach = (v: Vec2) => (Math.abs(Math.cos(turn) * v.x + Math.sin(turn) * v.y) * c.sizeMm.x + Math.abs(-Math.sin(turn) * v.x + Math.cos(turn) * v.y) * c.sizeMm.y) / 2;
    const near = Math.abs(off(c)) - reach(n);
    const gap = pick(deep.map((mm) => near - face0 - mm).sort((a, b) => Math.abs(a) - Math.abs(b)), 0);
    const on = supportOf(settings, id).on;
    if (on === "flange" ? Math.abs(gap) > TOUCH_MM : gap > TOUCH_MM) return `Column ${id} stands ${say(Math.abs(gap))} ${gap > 0 ? "away from" : "into"} the girts, which run on the face of wall ${wall.id}. Move the column or the wall, or change the section: nothing is moved here.`;
    return { id, kind: "column", atMm: Math.min(Math.max(atMm, 0), long), widthMm: 2 * reach(d) };
  };
  return {
    planes: [], planePlanes: new Map(), reads: openings.map((o) => o.id),
    faces: [{
      id: "wall", long, high: wall.height, slope: 0, cross,
      axes: { along: { ...d, z: 0 }, up: { x: 0, y: 0, z: 1 }, out: { x: -inward.x, y: -inward.y, z: 0 } },
      at: (s, h) => ({ x: wall.start.x + d.x * s + inward.x * face0, y: wall.start.y + d.y * s + inward.y * face0, z: base + h }),
      holes: openings.map((o) => ({ name: `Opening ${o.mark || o.id}`, s: [o.centerMm - o.widthMm / 2, o.centerMm + o.widthMm / 2] as const, h: [o.sillMm, o.sillMm + o.heightMm] as const })),
    }],
  };
}

// ------------------------------------------------------------------ the steel

/** The flats of a Z in its own plane: `u` up the surface from the web, `n` out from the outer face. Bends are drawn square. */
export function zeePlates(s: Pick<CfsZee, "depthIn" | "topFlangeIn" | "bottomFlangeIn" | "lipIn" | "lipAngleDeg" | "thicknessIn">, up: 1 | -1): readonly (readonly { readonly u: number; readonly n: number }[])[] {
  const [D, t, bt, bb, c] = [s.depthIn * IN, s.thicknessIn * IN, s.topFlangeIn * IN, s.bottomFlangeIn * IN, s.lipIn * IN];
  const a = (s.lipAngleDeg * Math.PI) / 180;
  const h = t / 2;
  const p = (u: number, n: number) => ({ u: u * up, n });
  /** A lip turned in from its flange's tip, as thick as the flange. */
  const lip = (tip: number, from: number, way: 1 | -1) => {
    const [du, dn] = [Math.cos(a) * way, Math.sin(a)];
    const [nu, nn] = [-dn * way, Math.abs(du)];
    const inwardN = from === 0 ? -1 : 1;
    const end = { u: tip + du * c, n: from + inwardN * dn * c };
    return [p(tip, from), p(end.u, end.n), p(end.u + nu * t, end.n + inwardN * nn * t), p(tip + nu * t, from + inwardN * nn * t)];
  };
  return [
    [p(-h, -D), p(h, -D), p(h, 0), p(-h, 0)],
    [p(h, -t), p(bt - h, -t), p(bt - h, 0), p(h, 0)],
    [p(-(bb - h), -D), p(-h, -D), p(-h, -D + t), p(-(bb - h), -D + t)],
    lip(bt - h, 0, 1), lip(-(bb - h), -D, -1),
  ];
}

/** Each flat of a piece swept along its line, as two rings of points. A lapped piece sits one thickness over from the one it is nested in. */
export function pieceLofts(line: PurlinLine, piece: PurlinPiece, s: CfsZee, flange: "upslope" | "downslope", shift: boolean): readonly { readonly r0: readonly Vec3[]; readonly r1: readonly Vec3[] }[] {
  const { along, up, out } = line.axes;
  const move = shift ? s.thicknessIn * IN : 0;
  const at = (x: number, u: number, n: number): Vec3 => ({
    x: line.start.x + along.x * x + up.x * u + out.x * n, y: line.start.y + along.y * x + up.y * u + out.y * n, z: line.start.z + along.z * x + up.z * u + out.z * n,
  });
  return zeePlates(s, flange === "upslope" ? 1 : -1).map((ring) => ({ r0: ring.map((q) => at(piece.fromMm, q.u + move, q.n)), r1: ring.map((q) => at(piece.toMm, q.u + move, q.n)) }));
}
