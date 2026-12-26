import { DEFAULT_DRIVE_FORWARD_DEG, driveOf, elementsOfKind, mountPoint, partToWorld, type DrivePose, type ModelState, type PartInstance } from "@permitzip/bim-kernel";
import { aabbOfPoints, aabbOverlap, growAabb, p3, type Aabb, type Convex, type P3 } from "@permitzip/bim-lint";
import { moveHeldPieces } from "./move-held-part";
import { bodyReader, nonphysical } from "./moves";
import { slideContactInterval } from "./slide-contact";
import { poseContact, sweepTurn } from "./turn-contact";

/** What a step meets first. `share` of the step is proven free of it. */
export interface DriveStop { readonly obstacleId: string; readonly piece: string; readonly share: number }
/**
 * Someone at the wheel of a part, asked step by step while they drive. Poses are from where the part was placed, as the
 * kernel's drive has them. A stop is proven: an exact piece goes into an exact solid. Null says nothing at all, least of
 * all "clear": what can't be read exactly, and anything not named in `nearIds`, is left to the caller's own check.
 */
export interface DriveCheck {
  step(from: DrivePose, to: DrivePose, values: PartInstance["values"], upMm: number, nearIds: Iterable<string>): DriveStop | null;
}

/** Pressed in less than this, two faces only touch. Tires and boxes stand on floors and slide along walls. */
const TOUCH_MM = 0.01;
/** In something by more than this already: it was put there, so it may drive out. */
const INSIDE_MM = 1;
/** How far short of the contact it stops. */
const SHORT_MM = 0.001;
/** How far past a contact to look for whether it goes in or only grazes. */
const PAST_MM = 1;
const UP = p3(0, 0, 1);
const ORIGIN = p3(0, 0, 0);

interface Piece { readonly name: string; readonly solid: Convex }
interface Placed extends Piece { readonly box: Aabb }

/** Turned about the vertical through `about`, then moved. */
function carried(c: Convex, about: P3, deg: number, by: P3): Convex {
  const t = deg * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t);
  const turned = ({ x, y, z }: P3) => p3(cos * x - sin * y, sin * x + cos * y, z);
  return {
    points: c.points.map((p) => {
      const { x, y, z } = turned(p3(p.x - about.x, p.y - about.y, p.z));
      return p3(about.x + x + by.x, about.y + y + by.y, z + by.z);
    }),
    normals: c.normals.map(turned), edges: c.edges.map(turned),
  };
}

/** How far into `b` the piece is once it has gone `share` of the way. Negative while they are apart. */
type DepthAt = (share: number) => number;

/** The share of the step after which it goes into the solid. Null when it doesn't. `meets` finds where they first touch, and where to look closer. */
function goesIn(depthAt: DepthAt, lengthMm: number, meets: () => readonly [number, number] | null): number | null {
  const parked = depthAt(0), past = Math.min(1, PAST_MM / lengthMm);
  if (parked > INSIDE_MM) return null;
  // Touching already: it may slide along or drive away, but go no deeper.
  if (parked > -SHORT_MM * 2) return [past, 0.25, 0.5, 0.75, 1].some((share) => { const depth = depthAt(share); return depth > TOUCH_MM && depth > parked; }) ? 0 : null;
  const met = meets();
  if (!met || ![met[1], Math.min(1, met[0] + past), 1].some((share) => depthAt(share) > TOUCH_MM)) return null;
  return Math.max(0, met[0] - SHORT_MM / lengthMm);
}

/** Read a placed part to drive in this model. Null when it can't be driven or isn't upright. Each thing near it is read once, when it is first near. */
export function openDrive(model: ModelState, partId: string): DriveCheck | null {
  const part = model.elements[partId], type = part?.kind === "part" ? model.elements[part.typeId] : undefined;
  if (part?.kind !== "part" || type?.kind !== "part_type") return null;
  const { definition } = type, drive = driveOf(definition), up = mountPoint(part.mount, [0, 0, 1]);
  if (!drive || up[2] !== 1) return null;
  const read = bodyReader(model, elementsOfKind(model.elements, "level"));

  const forward = (drive.forwardDeg ?? DEFAULT_DRIVE_FORWARD_DEG) * Math.PI / 180;
  const [fx, fy] = mountPoint(part.mount, [Math.cos(forward), Math.sin(forward), 0]);
  const ahead = partToWorld({ position: { x: 0, y: 0 }, rotationDeg: part.rotationDeg }, { x: fx, y: fy });
  const about = p3(part.position.x, part.position.y, 0);
  const inWorld = (x: number, y: number) => p3(ahead.x * x - ahead.y * y, ahead.y * x + ahead.x * y, 0);

  let held: { readonly key: string; readonly pieces: readonly Piece[] } | null = null;
  /** The exact solids it is made of with its joints at these values. Rounded ones only bound it, so they never stop it. */
  const piecesAt = (values: PartInstance["values"]): readonly Piece[] => {
    const key = JSON.stringify(values);
    if (held?.key === key) return held.pieces;
    const now = { ...part, values: { ...part.values, ...values } };
    const saved = definition.model ? moveHeldPieces(model, now, definition) : null;
    const whole = saved ? null : read(now, false);
    const pieces = saved ? saved.filter((p) => !p.round).map(({ name, solid }) => ({ name, solid }))
      : whole?.grade === "exact" ? whole.pieces.map((solid) => ({ name: drive.name, solid })) : [];
    held = { key, pieces };
    return pieces;
  };

  const solids = new Map<string, readonly { readonly solid: Convex; readonly box: Aabb }[]>();
  const solidsOf = (id: string) => {
    let known = solids.get(id);
    if (!known) {
      const e = model.elements[id], body = e && !nonphysical.has(e.kind) ? read(e, true) : null;
      known = body?.grade === "exact" ? body.pieces.map((solid) => ({ solid, box: aabbOfPoints(solid.points) })) : [];
      solids.set(id, known);
    }
    return known;
  };

  return {
    step(from, to, values, upMm, nearIds) {
      const turnDeg = to.headingDeg - from.headingDeg, turn = turnDeg * Math.PI / 180;
      const start = inWorld(from.xMm, from.yMm), by = inWorld(to.xMm - from.xMm, to.yMm - from.yMm);
      const distance = Math.hypot(by.x, by.y);
      if (distance === 0 && turnDeg === 0) return null;
      const pieces = piecesAt(values).map(({ name, solid }): Placed => {
        const now = carried(solid, about, from.headingDeg, p3(start.x, start.y, upMm));
        return { name, solid: now, box: aabbOfPoints(now.points) };
      });
      // Any level move with a turn in it is one turn, about a centre square to the middle of the way.
      const here = p3(about.x + start.x, about.y + start.y, 0), k = turn === 0 ? 0 : 0.5 / Math.tan(turn / 2);
      const centre = p3(here.x + by.x / 2 - k * by.y, here.y + by.y / 2 + k * by.x, 0);
      const direction = distance > 0 ? p3(by.x / distance, by.y / distance, 0) : ORIGIN;

      let first: DriveStop | null = null;
      const near = [...new Set(nearIds)].filter((id) => id !== partId).map((id) => [id, solidsOf(id)] as const);
      for (const piece of pieces) {
        const reach = Math.max(...piece.solid.points.map((p) => Math.hypot(p.x - here.x, p.y - here.y)));
        const lengthMm = distance + reach * Math.abs(turn);
        const moved = (share: number) => (turnDeg === 0 ? carried(piece.solid, ORIGIN, 0, p3(by.x * share, by.y * share, 0)) : carried(piece.solid, centre, turnDeg * share, ORIGIN));
        const swept = growAabb(aabbOfPoints([...piece.solid.points, ...moved(1).points]), 1 + lengthMm * Math.abs(turn));
        for (const [obstacleId, bodies] of near) for (const { solid, box } of bodies) {
          if (!aabbOverlap(box, swept)) continue;
          const share = goesIn((at) => poseContact(moved(at), solid).overlapMm, lengthMm, () => {
            if (turnDeg === 0) {
              const span = slideContactInterval(piece.solid, solid, direction, distance);
              return span && [span[0] / distance, (span[0] + span[1]) / 2 / distance];
            }
            const met = sweepTurn(piece.solid, solid, centre, UP, 0, turnDeg, 0);
            if (met.state === "clear") return null;
            return met.state === "blocked" ? [Math.min(met.loDeg / turnDeg, met.hiDeg / turnDeg), met.atDeg / turnDeg] : [met.travelDeg / Math.abs(turnDeg), 0.5];
          });
          if (share !== null && share < (first?.share ?? Infinity)) first = { obstacleId, piece: piece.name, share };
        }
      }
      return first;
    },
  };
}
