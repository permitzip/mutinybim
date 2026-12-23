// SPDX-License-Identifier: Apache-2.0
import { derivedId, elementTypeValue, lineMeetingsOf, OPENING_SILL_KEY, openingSillMm, wallBodyProfile, type BimElement, type Vec2 } from "@permitzip/bim-kernel";
import { frameWall, type FramingEnd, type FramingFinding, type FramingMember, type FramingOpeningInput, type FramingResult, type FramingSettings, type FramingTee } from "./wall-framing-members";
import { isWallFraming, readFramingSettings, WALL_FRAMING_CLASS, type ReadFramingSettings } from "./wall-framing-settings";

/**
 * A framing set read against the model it sits in: its wall, the wall's
 * openings, what the wall meets at each end and on its faces, and the
 * members `frameWall` works out from them, each with a stable id and its
 * corners in plan. Every reader (3D, plan, cut list, checks, save) goes
 * through `wallFramingOf`, so they all see the same members.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** A member placed in the model: its stable id, its four plan corners and its height range above the level's floor. */
export interface PlacedMember extends FramingMember {
  readonly id: string;
  readonly outline: readonly Vec2[];
  /** Above the level's floor (add the floor elevation for world z). */
  readonly zBottom: number;
  readonly zTop: number;
}

export interface WallFramingRead {
  readonly framingId: string;
  readonly wallId: string | null;
  readonly settings: ReadFramingSettings;
  readonly members: readonly PlacedMember[];
  readonly findings: readonly FramingFinding[];
  readonly assumptions: readonly string[];
  /** A short digest of everything the members were worked out from: changes whenever the members could. */
  readonly signature: string;
}

const PERPENDICULAR_COS = Math.sin((1 * Math.PI) / 180);

/** The id a derived member keeps: the framing set's id and the member's key. */
export function framingMemberId(framingId: string, key: string): string {
  return derivedId(`${framingId}~${key}`);
}

/** Every framing set in the model by the wall it frames. A wall framed twice keeps both: a finding says so. */
export function framingSetsByWall(elements: Elements): Map<string, BimElement[]> {
  const out = new Map<string, BimElement[]>();
  for (const el of Object.values(elements)) {
    if (!isWallFraming(el)) continue;
    const wallId = readFramingSettings(el).wallId;
    if (!wallId) continue;
    const list = out.get(wallId);
    if (list) list.push(el);
    else out.set(wallId, [el]);
  }
  return out;
}

const index = new WeakMap<Elements, Map<string, BimElement[]>>();
function setsByWall(elements: Elements): Map<string, BimElement[]> {
  let hit = index.get(elements);
  if (!hit) {
    hit = framingSetsByWall(elements);
    index.set(elements, hit);
  }
  return hit;
}

/** The stud depth another wall is framed with, or null when it has no framing set that states one. */
function framedDepth(elements: Elements, wallId: string): number | null {
  const set = setsByWall(elements).get(wallId)?.[0];
  if (!set) return null;
  return readFramingSettings(set).settings.studSize?.depthMm ?? null;
}

const dirOf = (w: BimElement & { kind: "wall" }) => {
  const dx = w.end.x - w.start.x;
  const dy = w.end.y - w.start.y;
  const l = Math.hypot(dx, dy);
  return l > 0 ? { x: dx / l, y: dy / l, l } : null;
};

function wallOf(elements: Elements, id: string | null): (BimElement & { kind: "wall" }) | null {
  const w = id ? elements[id] : undefined;
  return w?.kind === "wall" ? (w as BimElement & { kind: "wall" }) : null;
}

/** What each end of `wall` meets, and the tees on its faces, from the kernel's join solve. */
function joinsOf(elements: Elements, wall: BimElement & { kind: "wall" }, own: FramingSettings): { start: FramingEnd; end: FramingEnd; tees: FramingTee[] } {
  const meetings = lineMeetingsOf(elements, wall.id);
  const me = dirOf(wall)!;
  const myDepth = own.studSize?.depthMm ?? wall.thickness;
  const ends: Record<"start" | "end", FramingEnd> = { start: { kind: "free" }, end: { kind: "free" } };
  for (const which of ["start", "end"] as const) {
    const at = (meetings?.atEnds ?? []).filter((m) => m.end === which);
    if (at.length === 0) continue;
    if (at.length > 1) {
      ends[which] = { kind: "unsupported", reason: `${at.length} walls meet there (${at.map((m) => m.otherId).join(", ")})` };
      continue;
    }
    const m = at[0]!;
    const other = wallOf(elements, m.otherId);
    const od = other ? dirOf(other) : null;
    if (!other || !od) {
      ends[which] = { kind: "unsupported", reason: `it meets ${m.otherId}, which is not a straight wall` };
      continue;
    }
    if (Math.abs(me.x * od.x + me.y * od.y) > PERPENDICULAR_COS) {
      ends[which] = { kind: "unsupported", reason: `it meets ${m.otherId} at an angle other than 90°` };
      continue;
    }
    const otherDepth = framedDepth(elements, other.id);
    if (m.otherEnd === null) {
      // This end stops on the other wall's face (a tee): butt into it.
      ends[which] = { kind: "butt", otherId: other.id, trimMm: (otherDepth ?? other.thickness) / 2, lapMm: otherDepth ?? 0, otherFramed: otherDepth !== null };
      continue;
    }
    if (otherDepth === null) {
      ends[which] = { kind: "butt", otherId: other.id, trimMm: other.thickness / 2, lapMm: 0, otherFramed: false };
      continue;
    }
    // Two framed walls at a corner: the one whose id sorts first runs through. Both sides read the same rule.
    if (wall.id < other.id) ends[which] = { kind: "through", otherId: other.id, extendMm: otherDepth / 2, lapGapMm: otherDepth };
    else ends[which] = { kind: "butt", otherId: other.id, trimMm: myDepth / 2, lapMm: myDepth, otherFramed: true };
  }
  // A butt end's upper top plate laps over the through wall: trimmed by half the through wall's depth, it runs on by the whole depth.
  for (const which of ["start", "end"] as const) {
    const e = ends[which];
    if (e.kind === "butt" && e.otherFramed) ends[which] = { ...e, lapMm: e.trimMm * 2 };
  }
  const tees: FramingTee[] = [];
  for (const f of meetings?.onFace ?? []) {
    const other = wallOf(elements, f.otherId);
    if (!other) continue;
    const p = f.otherEnd === "start" ? other.start : other.end;
    const atMm = (p.x - wall.start.x) * me.x + (p.y - wall.start.y) * me.y;
    const otherDepth = framedDepth(elements, other.id);
    tees.push({ otherId: other.id, atMm, otherDepthMm: otherDepth ?? other.thickness, otherFramed: otherDepth !== null });
  }
  tees.sort((a, b) => a.atMm - b.atMm);
  return { start: ends.start, end: ends.end, tees };
}

function openingsOf(elements: Elements, wall: BimElement & { kind: "wall" }): FramingOpeningInput[] {
  const out: FramingOpeningInput[] = [];
  for (const el of Object.values(elements)) {
    if (el.kind !== "opening" || el.hostId !== wall.id) continue;
    const stated = elementTypeValue(elements, el, OPENING_SILL_KEY);
    out.push({
      id: el.id,
      type: String(el.openingType),
      mark: el.mark ?? "",
      centerMm: el.offset,
      widthMm: el.width,
      heightMm: el.height,
      sillMm: openingSillMm(el, elements),
      sillDefaulted: !(typeof stated === "number" && Number.isFinite(stated)),
    });
  }
  return out.sort((a, b) => a.centerMm - b.centerMm || a.id.localeCompare(b.id));
}

/** A short, stable digest of a string (FNV-1a, 32 bits, hex). Not a security digest: it only tells two inputs apart. */
function digest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const memo = new WeakMap<BimElement, { readonly elements: Elements; readonly read: WallFramingRead }>();

/** The framing a framing set describes in this model, or null when `el` is not a framing set. Never throws. */
export function wallFramingOf(elements: Elements, el: BimElement): WallFramingRead | null {
  if (!isWallFraming(el)) return null;
  const hit = memo.get(el);
  if (hit && hit.elements === elements) return hit.read;
  const read = computeWallFraming(elements, el);
  memo.set(el, { elements, read });
  return read;
}

function computeWallFraming(elements: Elements, el: BimElement): WallFramingRead {
  const settings = readFramingSettings(el);
  const base = { framingId: el.id, wallId: settings.wallId, settings, assumptions: [] as string[] };
  const fail = (code: string, message: string): WallFramingRead => ({ ...base, members: [], findings: [{ code, severity: "error", message }], signature: digest(`${code}|${message}`) });
  if (!settings.wallId) return fail("no-wall", "This wall framing names no wall (struct.framing_wall_id).");
  const wall = wallOf(elements, settings.wallId);
  if (!wall) return fail("wall-missing", `The wall ${settings.wallId} this framing frames is not in the model. Delete the framing or point it at a wall.`);
  const dir = dirOf(wall);
  if (!dir) return fail("no-geometry", `Wall ${wall.id} has no length.`);
  const placement = wall.placement;
  if (placement && placement.kind !== "line") return fail("unsupported-wall", `Wall ${wall.id} is not a straight wall placed on a line: not framed.`);
  const profile = wallBodyProfile(wall);
  if (profile && profile.some((p) => Math.abs(p.baseMm - profile[0]!.baseMm) > 0.5 || Math.abs(p.topMm - profile[0]!.topMm) > 0.5)) {
    return fail("unsupported-profile", `Wall ${wall.id} has a sloped or stepped top or base: not framed yet. Frame it by hand.`);
  }
  const baseMm = profile ? profile[0]!.baseMm : 0;
  const heightMm = profile ? profile[0]!.topMm - profile[0]!.baseMm : wall.height;
  const findings: FramingFinding[] = settings.problems.map((p) => ({ code: "bad-setting", severity: "error" as const, message: `A stored framing setting can't be read: ${p}.` }));
  const twins = setsByWall(elements).get(wall.id) ?? [];
  if (twins.length > 1) findings.push({ code: "framed-twice", severity: "error", message: `Wall ${wall.id} has ${twins.length} framing sets (${twins.map((t) => t.id).join(", ")}): delete all but one.` });
  const openings = openingsOf(elements, wall);
  const known = new Set(openings.map((o) => o.id));
  for (const id of Object.keys(settings.settings.openings)) {
    if (!known.has(id)) findings.push({ code: "orphan-override", severity: "warning", openingId: id, message: `The override for opening ${id} names an opening that is no longer in wall ${wall.id}. Remove it or point it at the opening that replaced it.` });
  }
  const joins = joinsOf(elements, wall, settings.settings);
  const input = { lengthMm: dir.l, heightMm, thicknessMm: wall.thickness, openings, start: joins.start, end: joins.end, tees: joins.tees, settings: settings.settings };
  const result: FramingResult = frameWall(input);
  const n = { x: -dir.y, y: dir.x };
  const at = (u: number, v: number): Vec2 => ({ x: wall.start.x + dir.x * u + n.x * v, y: wall.start.y + dir.y * u + n.y * v });
  const members: PlacedMember[] = result.members.map((m) => ({
    ...m,
    id: framingMemberId(el.id, m.key),
    outline: [at(m.u0, m.v0), at(m.u1, m.v0), at(m.u1, m.v1), at(m.u0, m.v1)],
    zBottom: baseMm + m.z0,
    zTop: baseMm + m.z1,
  }));
  const signature = digest(JSON.stringify([wall.start, wall.end, wall.thickness, heightMm, baseMm, openings, joins, settings.settings, settings.problems]));
  return { ...base, members, findings: [...findings, ...result.findings], assumptions: result.assumptions, signature };
}

export { WALL_FRAMING_CLASS };
