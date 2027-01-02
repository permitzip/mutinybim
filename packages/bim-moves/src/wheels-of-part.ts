// SPDX-License-Identifier: Apache-2.0
import { applyMat4, DEFAULT_DRIVE_FORWARD_DEG, driveOf, isPartModel3, liesInRound, partBodyPoses, resolveDim, simpleProfileBoundary, type ModelState, type PartModel3 } from "@permitzip/bim-kernel";
import { listed, wheelLoads, type WheelContact, type WheelLoadAnswer, type WheelLoadInput } from "./geometry/wheel-load";
import { exactly, mul, reciprocal, sub, type Interval } from "./interval";

/** A wheel as it is modeled and posed: where it touches, in the part's own frame, and its drawn radius. */
export interface ModeledWheel extends WheelContact { readonly radiusMm: number }
export interface PartWheelLoads extends Omit<WheelLoadAnswer, "wheels"> {
  readonly wheels: readonly (WheelLoadAnswer["wheels"][number] & Pick<ModeledWheel, "xMm" | "yMm" | "radiusMm">)[];
  readonly partId: string;
  /** Which way is ahead in the part's own frame, as its drive says it. */
  readonly forwardDeg: number;
}
/** What the part itself can't say. Heights are above the part's own origin. */
export interface PartWheelLoadAsk extends Omit<WheelLoadInput, "wheels" | "forwardDeg"> {
  readonly partId: string;
  readonly axles: readonly { readonly id: string; readonly wheels: readonly string[] }[];
}

/** Drawn sizes are exact, so this is only for what turning a wheel rounds off. */
export const SAME_MM = 0.01;
type Refused = { readonly refused: string };
interface Box { readonly min: readonly number[]; readonly max: readonly number[] }
interface Wheels { readonly wheels: readonly ModeledWheel[]; readonly groundMm: readonly [number, number]; readonly forwardDeg: number; readonly alsoDown: readonly string[] }
type Turning = Extract<PartModel3["joints"][number], { kind: "revolute" }>;

/**
 * The wheels of a placed part, from its own model: each one's middle and radius are its drawn solid's, carried to where
 * the joints now put it. Reads that one part and its type, whatever else the model holds.
 */
export function readWheels(model: ModelState, partId: string, axles: PartWheelLoadAsk["axles"]): Wheels | Refused {
  const part = model.elements[partId], type = part?.kind === "part" ? model.elements[part.typeId] : undefined;
  if (part?.kind !== "part" || type?.kind !== "part_type") return { refused: `"${partId}" isn't a placed part this run can read.` };
  const def = type.definition, mechanism = def.model;
  if (!mechanism || !isPartModel3(mechanism) || !mechanism.bodies.length) return { refused: `${def.typeName} has no moving pieces, so it has no wheels to read.` };
  let bodies: ReturnType<typeof partBodyPoses>;
  try { bodies = partBodyPoses(def, part.values); } catch (e) { return { refused: `${def.typeName} can't be posed: ${e instanceof Error ? e.message : String(e)}` }; }

  const turning = new Map(mechanism.joints.flatMap(j => (j.kind === "revolute" ? [[j.child, j] as const] : [])));
  const boxOf = (body: (typeof bodies)[number]): Box | null => (body.drawnBounds.length ? {
    min: [0, 1, 2].map(k => Math.min(...body.drawnBounds.map(b => b.min[k] ?? NaN))), max: [0, 1, 2].map(k => Math.max(...body.drawnBounds.map(b => b.max[k] ?? NaN))),
  } : null);
  /** A body round about a level axle through its middle. */
  const wheelOf = (body: (typeof bodies)[number], joint: Turning): { x: number; y: number; z: number; r: number } | string => {
    const box = boxOf(body);
    if (!box) return "nothing is drawn for it";
    const axis = ["x", "y", "z"].indexOf(joint.axis.along), m = body.transform;
    if (axis < 0 || Math.abs(m[4 * axis + 2] ?? NaN) > 1e-6) return "its axle isn't level";
    const size = (k: number) => (box.max[k] ?? NaN) - (box.min[k] ?? NaN), center = (k: number) => ((box.max[k] ?? NaN) + (box.min[k] ?? NaN)) / 2;
    const [p = 0, q = 0] = [0, 1, 2].filter(k => k !== axis);
    if (!(Math.abs(size(p) - size(q)) <= SAME_MM)) return "it isn't drawn round about its axle";
    const pin = (["x", "y", "z"] as const).map(k => resolveDim(def, part.values, joint.axis.at[k]));
    if (![p, q].every(k => Math.abs((pin[k] ?? NaN) - center(k)) <= SAME_MM)) return "its axle doesn't run through its middle";
    // A box and a tire can have identical bounds. Require the rolling surface itself to be
    // a circular extrusion about this axle. Smaller hubs may be square and stick out sideways.
    const r = size(p) / 2;
    let tread: number | undefined;
    for (const { id, operation, op, transform } of body.program.steps) {
      const bounds = body.drawnBounds.find(b => b.id === id);
      if (!bounds || operation !== "join" || transform) return "its rolling surface can't be verified";
      const low = (k: number) => bounds.min[k] ?? NaN, high = (k: number) => bounds.max[k] ?? NaN;
      const reach = (k: number) => Math.max(Math.abs(low(k) - center(k)), Math.abs(high(k) - center(k)));
      if (Math.hypot(reach(p), reach(q)) < r - SAME_MM) continue;
      const feature = mechanism.features.find(f => f.id === id);
      if (feature?.kind !== "extrude" || simpleProfileBoundary(mechanism, feature.profile) !== "circle"
        || op.kind !== "extrude" || Math.abs(op.frame.normal[axis] ?? 0) !== 1)
        return "it isn't drawn round about its axle";
      const [rim, ...holes] = op.loops;
      if (!rim || !holes.every(hole => liesInRound(hole, rim))) return "an opening may interrupt its rolling surface";
      const offset = (k: number) => (low(k) + high(k)) / 2 - center(k);
      const radius = (high(p) - low(p)) / 2;
      const eccentricity = Math.hypot(offset(p), offset(q));
      if (eccentricity + radius < r - SAME_MM) continue;
      if (eccentricity > SAME_MM || Math.abs(radius - r) > SAME_MM) return "it isn't drawn round about its axle";
      const middle = (low(axis) + high(axis)) / 2;
      if (tread !== undefined && Math.abs(middle - tread) > SAME_MM) return "it has more than one contact across the axle";
      tread = middle;
    }
    if (tread === undefined) return "it has no round rolling surface";
    const [x, y, z] = applyMat4(m, [axis === 0 ? tread : center(0), axis === 1 ? tread : center(1), axis === 2 ? tread : center(2)]);
    return [x, y, z, r].every(Number.isFinite) && r > 0 ? { x, y, z, r } : "its size can't be read";
  };

  const wheels: ModeledWheel[] = [], bottoms: number[] = [];
  for (const axle of axles) for (const id of axle.wheels) {
    const body = bodies.find(b => b.id === id), joint = turning.get(id);
    if (!body) return { refused: `${def.typeName} has no piece "${id}". It has ${mechanism.bodies.map(b => b.id).join(", ")}.` };
    const wheel = joint ? wheelOf(body, joint) : "it doesn't turn on an axle";
    if (typeof wheel === "string") return { refused: `"${id}" can't be read as a wheel: ${wheel}.` };
    wheels.push({ id, axle: axle.id, xMm: wheel.x, yMm: wheel.y, radiusMm: wheel.r });
    bottoms.push(wheel.z - wheel.r);
  }
  const low = Math.min(...bottoms), high = Math.max(...bottoms);
  if (high - low > SAME_MM) return { refused: `The named wheels don't stand on one level: ${wheels[bottoms.indexOf(high)]?.id ?? ""} is ${(high - low).toFixed(1)} mm higher than ${wheels[bottoms.indexOf(low)]?.id ?? ""}.` };

  const named = new Set(wheels.map(w => w.id)), alsoDown: string[] = [];
  for (const body of bodies) {
    const box = named.has(body.id) ? null : boxOf(body), joint = turning.get(body.id);
    if (!box) continue;
    const wheel = joint && wheelOf(body, joint);
    if (wheel && typeof wheel !== "string") {
      if (wheel.z - wheel.r <= high + SAME_MM) return { refused: `"${body.id}" stands on the ground too. Put it on an axle.` };
      continue;
    }
    const corners = [box.min[0], box.max[0]].flatMap(x => [box.min[1], box.max[1]].flatMap(y => [box.min[2], box.max[2]].map(z => applyMat4(body.transform, [x ?? NaN, y ?? NaN, z ?? NaN])[2])));
    if (!(Math.min(...corners) > high + SAME_MM)) alsoDown.push(body.id);
  }
  return { wheels, groundMm: [low, high], forwardDeg: driveOf(def)?.forwardDeg ?? DEFAULT_DRIVE_FORWARD_DEG, alsoDown };
}

/** Heights above the ground instead of the part's origin. What is on the ground can round to a hair under it. */
export function aboveGround([low, high]: readonly [number, number]): (z: Interval) => Interval {
  const ground = mul([low, high], reciprocal(exactly(1000)));
  return z => { const [from, to] = sub(z, ground); return [from > -SAME_MM / 1000 ? Math.max(0, from) : from, to]; };
}

/** `wheelLoads` for a placed part, from its own modeled wheels. Nothing is assumed for what the part doesn't hold: its weight and center of mass are asked for. */
export function checkWheelLoads(model: ModelState, ask: PartWheelLoadAsk): PartWheelLoads | Refused {
  const { partId, axles, ...rest } = ask, read = readWheels(model, partId, axles);
  if ("refused" in read) return read;
  const { wheels, groundMm, forwardDeg, alsoDown } = read, above = aboveGround(groundMm);
  const answer = wheelLoads({
    ...rest, wheels, forwardDeg, center: { ...rest.center, z: above(rest.center.z) },
    ...(rest.drawbar ? { drawbar: { ...rest.drawbar, at: { ...rest.drawbar.at, z: above(rest.drawbar.at.z) } } } : {}),
  });
  if ("refused" in answer) return answer;
  const places = new Map(wheels.map(w => [w.id, w]));
  return {
    ...answer, partId, forwardDeg,
    wheels: answer.wheels.map(w => { const { xMm, yMm, radiusMm } = places.get(w.id) ?? { xMm: NaN, yMm: NaN, radiusMm: NaN }; return { ...w, xMm, yMm, radiusMm }; }),
    ...(alsoDown.length ? {
      verdict: "not_proven" as const,
      tips: "maybe" as const,
      tipping: answer.tipping.map(edge => ({ ...edge, sure: false })),
      limits: answer.limits.map(limit => ({ ...limit, verdict: "not_proven" as const })),
      reasons: [`${listed(alsoDown)} may reach the ground too and carry some of this. Loads and tipping edges assume only the named wheels touch. Verify all ground contacts.`],
    } : {}),
  };
}
