import { DEFAULT_DRIVE_FORWARD_DEG, driveOf, elementsOfKind, mountPoint, partToWorld, type DrivePose, type LoadPlace, type ModelState, type PartInstance } from "@permitzip/bim-kernel";
import { aabbOfPoints, aabbOverlap, growAabb, p3, type Aabb, type Convex, type P3 } from "@permitzip/bim-lint";
import { depthOf, goesDeeper, goesIn, INSIDE_MM, TOUCH_MM } from "./goes-deeper";
import { heldPoser } from "./move-held-part";
import { boxed, loadReader, moved, openForks, placeOf, type DriveForks } from "./move-load";
import { bodyReader, nonphysical } from "./moves";
import { slideContactInterval } from "./slide-contact";
import { sweepTurn } from "./turn-contact";

/** What a step meets first. `share` of the step is proven free of it. When a part meets itself, `own` is the other piece and `obstacleId` the part. `loadId` names a load on its forks that meets the obstacle. */
export interface DriveStop { readonly obstacleId: string; readonly piece: string; readonly share: number; readonly own?: string; readonly loadId?: string }
/**
 * Someone at the wheel of a part, asked step by step while they drive. Poses are from where the part was placed, as the
 * kernel's drive has them. A stop is proven: an exact piece goes into an exact solid. Null says nothing at all, least of
 * all "clear": what can't be read exactly, and anything not named in `nearIds`, is left to the caller's own check.
 * A load on its forks is one more piece of it, and one set down is in the way where it now stands (`loads`, by id).
 */
export interface DriveCheck {
  step(from: DrivePose, to: DrivePose, values: PartInstance["values"], upMm: number, nearIds: Iterable<string>, loads?: ReadonlyMap<string, LoadPlace>): DriveStop | null;
  /** Null when it has no forks that can be read exactly: then it lifts nothing. */
  readonly forks: DriveForks | null;
  /**
   * The same for the driver's controls: it stands at `at` while its joints go from one set of values to another, and may
   * meet something near it, or itself if its drive says to keep `clearOfItself`. This looks at poses along the way, so near that no corner goes further than `LOOK_MM`
   * between two. A stop is proven in the pose that found it. Unlike `step`, `share` is only the last pose found free, and
   * something thinner than a look can be missed, which null never denies.
   */
  work(at: DrivePose, from: PartInstance["values"], to: PartInstance["values"], upMm: number, nearIds: Iterable<string>): DriveStop | null;
  /** Whether something exact is proven to stand in it where it is: it was put there. False says nothing. */
  inside(at: DrivePose, values: PartInstance["values"], upMm: number, nearIds: Iterable<string>): boolean;
  /** Whether it reads this exactly, so that it can name what meets it. */
  reads(id: string): boolean;
}

/** While its joints move, no corner goes further than this from one look to the next. */
const LOOK_MM = 20;
const MAX_LOOKS = 64;
/** A stop at a control is narrowed to this share of the last look. */
const NARROW = 1 / 64;
const UP = p3(0, 0, 1);
const ORIGIN = p3(0, 0, 0);

interface Piece { readonly name: string; readonly solid: Convex; readonly body?: string; readonly loadId?: string }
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

  const poser = definition.model ? heldPoser(model, part, definition) : null;
  let held: { readonly key: string; readonly pieces: readonly Piece[] } | null = null;
  /** The exact solids it is made of with its joints at these values. Rounded ones only bound it, so they never stop it. */
  const piecesAt = (values: PartInstance["values"]): readonly Piece[] => {
    const key = JSON.stringify(values);
    if (held?.key === key) return held.pieces;
    const saved = poser?.(values) ?? null;
    const whole = saved ? null : read({ ...part, values: { ...part.values, ...values } }, false);
    const pieces = saved ? saved.filter((p) => !p.round)
      : whole?.grade === "exact" ? whole.pieces.map((solid) => ({ name: drive.name, solid })) : [];
    held = { key, pieces };
    return pieces;
  };

  const loadIn = loadReader(model, read);
  /** What it is made of and what it has on its forks. */
  const allAt = (values: PartInstance["values"], loads: ReadonlyMap<string, LoadPlace> | undefined): readonly Piece[] => {
    const pieces = piecesAt(values);
    if (!loads?.size) return pieces;
    return [...pieces, ...[...loads].flatMap(([loadId, { on, at }]) => {
      const place = on === partId ? forks?.onForks(values, at) : null, own = place && loadIn(loadId);
      return place && own?.exact ? own.solids.map(({ solid }): Piece => ({ name: loadId, solid: moved(solid, place), loadId })) : [];
    })];
  };
  /** Loads that were set down, where they stand. The same solids until one is set down again. */
  const setDown = new WeakMap<LoadPlace, readonly { readonly solid: Convex; readonly box: Aabb }[]>();
  const standingLoad = (id: string, place: LoadPlace) => {
    let known = setDown.get(place);
    if (!known) {
      const own = loadIn(id);
      setDown.set(place, (known = own?.exact ? own.solids.map(({ solid }) => boxed(moved(solid, place.at))) : []));
    }
    return known;
  };

  const solids = new Map<string, readonly { readonly solid: Convex; readonly box: Aabb }[]>();
  const solidsOf = (id: string) => {
    let known = solids.get(id);
    if (!known) {
      const e = model.elements[id], load = loadIn(id);
      if (e && load?.exact) known = load.solids.map(({ solid }) => boxed(moved(solid, placeOf(model, e as PartInstance))));
      else {
        const body = e && !nonphysical.has(e.kind) ? read(e, true) : null;
        known = body?.grade === "exact" ? body.pieces.map(boxed) : [];
      }
      solids.set(id, known);
    }
    return known;
  };

  const forks = openForks({
    model, part, definition, drive, solidsOf, loadIn,
    poseMat: ({ xMm, yMm, headingDeg }, upMm) => {
      const t = headingDeg * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t), { x, y } = inWorld(xMm, yMm);
      return [cos, sin, 0, 0, -sin, cos, 0, 0, 0, 0, 1, 0, about.x + x - cos * about.x + sin * about.y, about.y + y - sin * about.x - cos * about.y, upMm, 1];
    },
  });

  let stood: { readonly key: string; readonly pieces: WeakMap<Piece["solid"], Placed> } | null = null;
  /** The pieces with the part standing at `at`. One that hasn't moved is the same one, by reference. */
  const standing = (at: DrivePose, values: PartInstance["values"], upMm: number, loads?: ReadonlyMap<string, LoadPlace>): readonly Placed[] => {
    const start = inWorld(at.xMm, at.yMm), key = [at.xMm, at.yMm, at.headingDeg, upMm].join();
    const { pieces } = stood?.key === key ? stood : stood = { key, pieces: new WeakMap() };
    return allAt(values, loads).map(({ solid, ...piece }) => {
      let placed = pieces.get(solid);
      if (!placed) {
        const now = carried(solid, about, at.headingDeg, p3(start.x, start.y, upMm));
        placed = { ...piece, solid: now, box: aabbOfPoints(now.points) };
        pieces.set(solid, placed);
      }
      return placed;
    });
  };

  return {
    forks,
    work(at, from, to, upMm, nearIds) {
      const start = standing(at, from, upMm), end = standing(at, to, upMm);
      if (start.length !== end.length) return null;
      const valuesAt = (share: number): PartInstance["values"] => Object.fromEntries(Object.entries(to).map(([name, then]) => {
        const now = from[name];
        return [name, typeof then === "number" && typeof now === "number" ? now + (then - now) * share : then];
      }));
      const goes = start.map((piece, i) => (piece === end[i] ? 0 : Math.max(0, ...piece.solid.points.map((p, k) => { const q = end[i]?.solid.points[k] ?? p; return Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z); }))));
      const furthest = Math.max(0, ...goes);
      if (furthest === 0) return null;
      /** Its bodies as ranges of its pieces. */
      const bodies: { readonly from: number; to: number; readonly box: (now: readonly Placed[]) => Aabb }[] = [];
      for (const [i, { body }] of start.entries()) {
        const last = bodies.at(-1);
        if (last && start[last.from]?.body === body) last.to = i + 1;
        else { const one = { from: i, to: i + 1, box: (now: readonly Placed[]) => aabbOfPoints(now.slice(one.from, one.to).flatMap(({ box }) => [box.min, box.max])) }; bodies.push(one); }
      }
      // Where each body may be on the way. Most of the time nothing is there, and looking closer costs several poses.
      const boxesOf = (now: readonly Placed[]) => new Map(bodies.map((body) => [body, body.box(now)]));
      const [first, last] = [boxesOf(start), boxesOf(end)];
      const ways = bodies.map((body) => {
        const boxes = [first.get(body), last.get(body)].flatMap((box) => box ? [box.min, box.max] : []);
        const most = Math.max(...goes.slice(body.from, body.to));
        return { moves: most > 0, box: growAabb(aabbOfPoints(boxes), most * 2) };
      });
      const around = [...new Set(nearIds)].filter((id) => id !== partId).flatMap((id) => solidsOf(id).map((other) => ({ id, ...other })))
        .filter(({ box }) => ways.some((way) => way.moves && aabbOverlap(box, way.box)));
      // What moves against what. All that a slewing house carries goes round together.
      const marks = !drive.clearOfItself ? [] : bodies.map(({ from: i }) => [start, end].map((pieces) => { const p = pieces[i]?.solid.points ?? []; return [p[0], p[1], p.at(-1)].flatMap((q) => q ?? []); }));
      const pairs = !drive.clearOfItself ? [] : bodies.flatMap((a, i) => bodies.slice(i + 1).flatMap((b, j) => {
        const [wasA = [], isA = []] = marks[i] ?? [], [wasB = [], isB = []] = marks[i + 1 + j] ?? [];
        const [wayA, wayB] = [ways[i], ways[i + 1 + j]];
        if (!wayA || !wayB || !wayA.moves && !wayB.moves || !aabbOverlap(wayA.box, wayB.box) || start[a.from]?.name === start[b.from]?.name) return [];
        const together = wasA.every((p, k) => wasB.every((q, n) => { const u = isA[k], v = isB[n]; return u && v && Math.abs(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) - Math.hypot(u.x - v.x, u.y - v.y, u.z - v.z)) < 1e-6; }));
        return together ? [] : [[a, b] as const];
      }));
      if (around.length === 0 && pairs.length === 0) return null;
      /** The first pair that is in by more than a touch here, and was apart or only touching at the start. */
      const meetsAt = (share: number): Omit<DriveStop, "share"> | null => {
        const now = share === 1 ? end : standing(at, valuesAt(share), upMm);
        const fresh = (a: Placed, b: Placed, was: () => number) => {
          if (!aabbOverlap(a.box, b.box)) return false;
          const depth = depthOf(a.solid, b.solid).overlapMm;
          if (depth <= TOUCH_MM) return false;
          const parked = was();
          return parked <= INSIDE_MM && depth > parked;
        };
        for (const [i, piece] of now.entries()) {
          const before = start[i];
          if (!before || !goes[i]) continue;
          for (const { id, solid, box } of around) if (fresh(piece, { name: id, solid, box }, () => depthOf(before.solid, solid).overlapMm)) return { obstacleId: id, piece: piece.name };
        }
        const boxes = pairs.length > 0 ? boxesOf(now) : new Map<(typeof bodies)[number], Aabb>();
        for (const [one, other] of pairs) {
          const [boxA, boxB] = [boxes.get(one), boxes.get(other)];
          if (!boxA || !boxB || !aabbOverlap(boxA, boxB)) continue;
          for (let i = one.from; i < one.to; i++) for (let k = other.from; k < other.to; k++) {
            const a = now[i], b = now[k], wasA = start[i], wasB = start[k];
            if (!a || !b || !wasA || !wasB) continue;
            if (fresh(a, b, () => depthOf(wasA.solid, wasB.solid).overlapMm)) return (goes[i] ?? 0) >= (goes[k] ?? 0) ? { obstacleId: partId, piece: a.name, own: b.name } : { obstacleId: partId, piece: b.name, own: a.name };
          }
        }
        return null;
      };
      const looks = Math.min(MAX_LOOKS, Math.ceil(furthest / LOOK_MM));
      for (let i = 1; i <= looks; i++) {
        let met = meetsAt(i / looks);
        if (!met) continue;
        let [free, hit] = [(i - 1) / looks, i / looks];
        while (hit - free > NARROW / looks) {
          const middle = (free + hit) / 2, found = meetsAt(middle);
          if (found) [hit, met] = [middle, found];
          else free = middle;
        }
        return { ...met, share: free };
      }
      return null;
    },
    reads: (id) => solidsOf(id).length > 0,
    inside(at, values, upMm, nearIds) {
      const pieces = standing(at, values, upMm);
      return [...new Set(nearIds)].some((id) => id !== partId && solidsOf(id).some(({ solid, box }) =>
        pieces.some((piece) => aabbOverlap(box, piece.box) && depthOf(piece.solid, solid).overlapMm > INSIDE_MM)));
    },
    step(from, to, values, upMm, nearIds, loads) {
      const turnDeg = to.headingDeg - from.headingDeg, turn = turnDeg * Math.PI / 180;
      const start = inWorld(from.xMm, from.yMm), by = inWorld(to.xMm - from.xMm, to.yMm - from.yMm);
      const distance = Math.hypot(by.x, by.y);
      if (distance === 0 && turnDeg === 0) return null;
      const pieces = standing(from, values, upMm, loads);
      // Any level move with a turn in it is one turn, about a centre square to the middle of the way.
      const here = p3(about.x + start.x, about.y + start.y, 0), k = turn === 0 ? 0 : 0.5 / Math.tan(turn / 2);
      const centre = p3(here.x + by.x / 2 - k * by.y, here.y + by.y / 2 + k * by.x, 0);
      const direction = distance > 0 ? p3(by.x / distance, by.y / distance, 0) : ORIGIN;

      let first: DriveStop | null = null;
      const near = [
        ...[...new Set(nearIds)].filter((id) => id !== partId && !loads?.has(id)).map((id) => [id, solidsOf(id)] as const),
        ...[...loads ?? []].filter(([, { on }]) => on === null).map(([id, place]) => [id, standingLoad(id, place)] as const),
      ];
      for (const piece of pieces) {
        const reach = Math.max(...piece.solid.points.map((p) => Math.hypot(p.x - here.x, p.y - here.y)));
        const lengthMm = distance + reach * Math.abs(turn);
        const moved = (share: number) => (turnDeg === 0 ? carried(piece.solid, ORIGIN, 0, p3(by.x * share, by.y * share, 0)) : carried(piece.solid, centre, turnDeg * share, ORIGIN));
        // An arc bows from its chord by no more than an eighth of its radius times its angle squared, and never up or down.
        const bow = turnDeg === 0 ? 0 : Math.max(...piece.solid.points.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y))) * turn ** 2 / 8;
        const way = { poseAt: moved, goesMm: lengthMm, bowMm: (n: P3) => bow * Math.hypot(n.x, n.y) };
        const swept = growAabb(aabbOfPoints([...piece.solid.points, ...moved(1).points]), 1 + lengthMm * Math.abs(turn));
        for (const [obstacleId, bodies] of near) for (const { solid, box } of bodies) {
          if (!aabbOverlap(box, swept)) continue;
          const share = goesIn(depthOf(piece.solid, solid), lengthMm, (thanMm, from) => goesDeeper(way, solid, thanMm, from) !== null, () => {
            if (turnDeg === 0) {
              const span = slideContactInterval(piece.solid, solid, direction, distance);
              return span && span[0] / distance;
            }
            const met = sweepTurn(piece.solid, solid, centre, UP, 0, turnDeg, 0);
            if (met.state === "clear") return null;
            return met.state === "blocked" ? Math.min(met.loDeg / turnDeg, met.hiDeg / turnDeg) : met.travelDeg / Math.abs(turnDeg);
          });
          if (share !== null && share < (first?.share ?? Infinity)) first = { obstacleId, piece: piece.name, share, ...(piece.loadId === undefined ? {} : { loadId: piece.loadId }) };
        }
      }
      return first;
    },
  };
}
