import {
  applyMat4, inFrame, modelShapeParams, mountPoint, partBaseMm, partPoser, partToWorld, resolveDim, resolvePartModel, type ModelState, type PartInstance, type PartTypeDefinition, type ResolvedBody,
} from "@permitzip/bim-kernel";
import { loftConvex, p3, type Convex } from "@permitzip/bim-lint";
import { isConvexQuad, savedMechanism } from "./move-parked-part";

type Outline = readonly (readonly [number, number])[];

/** One solid feature where the saved joints hold it. */
export interface HeldPiece {
  readonly solid: Convex;
  /** Its outline is a circle, filled in if it is a ring. `solid` has only the drawn corners of it: the true round reaches past its flats. */
  readonly round: boolean;
  /** What people call it: the body it moves with, or its own name on the body that stays put. */
  readonly name: string;
  /** The body it moves with, by id. */
  readonly body: string;
  /** The feature it is, by id. */
  readonly feature: string;
}

/** A solid as drawn, before its body's joints move it: its two ends, in the part's own frame. */
interface DrawnPiece extends Omit<HeldPiece, "solid"> {
  readonly start: readonly Vec3Tuple[];
  readonly end: readonly Vec3Tuple[];
}
type Vec3Tuple = ReturnType<typeof inFrame>;

/** A hole that reaches past its circle may be drawn as more solid, not less. */
function liesInRound(hole: Outline, circle: Outline): boolean {
  const mean = (i: 0 | 1) => circle.reduce((sum, p) => sum + p[i], 0) / circle.length;
  const u = mean(0), v = mean(1), from = ([x, y]: Outline[number]) => Math.hypot(x - u, y - v);
  return Math.max(...hole.map(from)) <= Math.min(...circle.map(from));
}

/**
 * A part made of several bodies (a forklift: truck, mast, forks) as one rigid whole, its joints held where they are
 * saved. One piece per feature, unpadded: a straight-sided extrusion carried by its body's rigid pose is the authored
 * solid itself. Null when any feature is cut, hidden, imported or curved in another way, so no body is ever left out.
 *
 * `only` reads just these bodies, by id and by the same rules, whatever the others are made of. It says nothing about
 * the others: use it for those bodies, never for what the part as a whole meets.
 */
export function moveHeldPieces(m: ModelState, part: PartInstance, def: PartTypeDefinition, only?: ReadonlySet<string>): readonly HeldPiece[] | null {
  const read = readHeld(m, part, def, only);
  return read && posedPieces(m, part, read.pieces, read.bodies);
}

/** A body goes back and forth between a few poses while a control finds its stop. */
const POSES_KEPT = 12;

/**
 * `moveHeldPieces` for a part posed again and again, as when someone works its controls. Reading a few hundred sketches and
 * solids takes far longer than a frame, so they are read once, and only the bodies that moved are carried. A body that is
 * where it was gives the same pieces, by reference. A value that changes a shape is read afresh.
 */
export function heldPoser(m: ModelState, part: PartInstance, def: PartTypeDefinition): (values: PartInstance["values"]) => readonly HeldPiece[] | null {
  const read = readHeld(m, part, def), poses = read && partPoser(def, "fine", part.values), shape = modelShapeParams(def);
  const byBody = new Map<string, HeldPiece[]>(), known = new Map<string, Map<string, readonly HeldPiece[]>>();
  const drawnAt = (corners: readonly Vec3Tuple[]) => corners.map(([x, y, z]) => p3(x, y, z));
  for (const { start, end, ...piece } of read?.pieces ?? []) {
    const held = { ...piece, solid: loftConvex(drawnAt(start), drawnAt(end), { preserveDirections: !piece.round }) };
    byBody.set(piece.body, [...byBody.get(piece.body) ?? [], held]);
  }
  return (values) => {
    const now = { ...part, values: { ...part.values, ...values } };
    if (!read || !poses || [...shape].some((name) => now.values[name] !== part.values[name])) return moveHeldPieces(m, now, def);
    const bodies = poses(now.values);
    if (!bodies) return null;
    const out: HeldPiece[] = [];
    for (const [body, drawn] of byBody) {
      const move = bodies.find(({ id }) => id === body)?.transform;
      if (!move) return null;
      const key = move.join(), kept = known.get(body) ?? new Map<string, readonly HeldPiece[]>();
      known.set(body, kept);
      const placed = kept.get(key) ?? drawn.map(({ solid, ...piece }) => ({ ...piece, solid: carriedSolid(m, part, solid, move) }));
      kept.delete(key);
      kept.set(key, placed);
      if (kept.size > POSES_KEPT) kept.delete(kept.keys().next().value ?? key);
      out.push(...placed);
    }
    return out;
  };
}

/** A solid of the part as drawn, moved rigidly by its body's joints and set where the part stands. */
function carriedSolid(m: ModelState, part: PartInstance, { points, normals, edges }: Convex, move: ResolvedBody["transform"]): Convex {
  const base = partBaseMm(m, part), nowhere = { position: { x: 0, y: 0 }, rotationDeg: part.rotationDeg };
  const [ox, oy, oz] = applyMat4(move, [0, 0, 0]);
  const point = ({ x, y, z }: Convex["points"][number]) => {
    const [u, v, w] = mountPoint(part.mount, applyMat4(move, [x, y, z])), at = partToWorld(part, { x: u, y: v });
    return p3(at.x, at.y, base + w);
  };
  const way = ({ x, y, z }: Convex["points"][number]) => {
    const [a, b, c] = applyMat4(move, [x, y, z]), [u, v, w] = mountPoint(part.mount, [a - ox, b - oy, c - oz]), at = partToWorld(nowhere, { x: u, y: v });
    return p3(at.x, at.y, w);
  };
  return { points: points.map(point), normals: normals.map(way), edges: edges.map(way) };
}

function posedPieces(m: ModelState, part: PartInstance, pieces: readonly DrawnPiece[], bodies: readonly Pick<ResolvedBody, "id" | "transform">[]): readonly HeldPiece[] | null {
  const base = partBaseMm(m, part), moves = new Map(bodies.map(({ id, transform }) => [id, transform]));
  const out: HeldPiece[] = [];
  for (const { start, end, round, name, body, feature } of pieces) {
    const move = moves.get(body);
    if (!move) return null;
    const placed = (corners: readonly Vec3Tuple[]) => corners.map((corner) => {
      const [x, y, z] = mountPoint(part.mount, applyMat4(move, corner));
      const at = partToWorld(part, { x, y });
      return p3(at.x, at.y, base + z);
    });
    out.push({ round, name, body, feature, solid: loftConvex(placed(start), placed(end), { preserveDirections: !round }) });
  }
  return out;
}

function readHeld(m: ModelState, part: PartInstance, def: PartTypeDefinition, only?: ReadonlySet<string>): { readonly pieces: readonly DrawnPiece[]; readonly bodies: readonly ResolvedBody[] } | null {
  const model = savedMechanism(m, part, def);
  if (!model) return null;
  const mine = only && new Set(model.bodies.flatMap(b => (only.has(b.id) ? b.features : [])));
  const bodyNames = new Map(model.bodies.flatMap(b => b.features.map(id => [id, b.name] as const)));
  const unread = new Map<string, { round: boolean; name: string }>();
  for (const f of model.features) {
    if (mine && !mine.has(f.id)) continue;
    if (f.kind !== "extrude" || f.operation !== "join" || f.visibility || unread.has(f.id)) return null;
    const profile = model.profiles.find(p => p.id === f.profile);
    const sketch = model.sketches.find(s => s.id === profile?.sketch);
    if (!profile || !sketch) return null;
    const drawn = profile.outer.edges.map(id => sketch.entities.find(e => e.id === id)?.kind);
    const round = drawn.length === 1 && drawn[0] === "circle";
    if (!round && profile.holes?.length) return null;
    if (!round && !drawn.every(kind => kind === "line") && !(drawn.length === 1 && drawn[0] === "rectangle")) return null;
    unread.set(f.id, { round, name: (bodyNames.get(f.id) ?? f.name).replaceAll("_", " ") });
  }

  const pose = resolvePartModel(model, d => resolveDim(def, part.values, d), { detail: "fine" });
  if (pose.issues.length || pose.unloaded?.length || !pose.bodies) return null;
  // A smooth surface that follows one of them is part of it, wherever it is listed.
  if (only && pose.skins?.some(s => s.bodies.some(id => only.has(id)))) return null;
  const pieces: DrawnPiece[] = [];
  for (const body of pose.bodies) {
    if (only && !only.has(body.id)) continue;
    for (const { id, op, operation, transform } of body.program.steps) {
      const feature = unread.get(id), [loop, ...holes] = op.kind === "extrude" ? op.loops : [];
      if (!feature || !loop || op.kind !== "extrude" || operation !== "join" || transform || !(op.end - op.start > 1e-6)) return null;
      if (feature.round ? !holes.every(hole => liesInRound(hole, loop)) : holes.length || !isConvexQuad(loop)) return null;
      unread.delete(id);
      const end = (along: number) => loop.map(([u, v]) => inFrame(op.frame, u, v, along));
      pieces.push({ ...feature, body: body.id, feature: id, start: end(op.start), end: end(op.end) });
    }
  }
  return unread.size === 0 ? { pieces, bodies: pose.bodies } : null;
}
