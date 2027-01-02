// SPDX-License-Identifier: Apache-2.0
import { GROUND_BODY, type ModelState } from "@permitzip/bim-kernel";
import { hillTow, type HillTow, type HillTowAnswer, type HillTowInput, type StatedGrip } from "./geometry/hill-tow";
import { aheadOf, listed, type WheelLoadInput } from "./geometry/wheel-load";
import { add, exactly, mul, reciprocal, sub, type Interval } from "./interval";
import { aboveGround, readWheels, SAME_MM, type PartWheelLoadAsk } from "./wheels-of-part";

type Place = WheelLoadInput["center"];
/** What the part itself can't say. Its places are in its own frame, with heights above its own origin. The tow's own are from the hitch and the ground. */
export interface PartHillTowAsk extends Pick<PartWheelLoadAsk, "partId" | "axles">, Omit<HillTowInput, "axles" | "center" | "tow"> {
  readonly center: Place;
  readonly grip: Readonly<Record<string, StatedGrip>>;
  readonly tow?: Omit<HillTow, "hitch"> & { readonly hitch: Place };
}
export type PartHillTow = HillTowAnswer & { readonly partId: string; readonly forwardDeg: number };

/** `hillTow` for a placed part, from its own modeled wheels. The one place where the part's own frame becomes ahead, left and above the ground. */
export function checkHillTow(model: ModelState, ask: PartHillTowAsk): PartHillTow | { readonly refused: string } {
  const { partId, axles, center, grip, tow, ...rest } = ask;
  if (axles.length !== 2) return { refused: "Only a vehicle on two axles is worked out. Balance alone can't say how three share." };
  const odd = Object.keys(grip).find(id => !axles.some(a => a.id === id));
  if (odd !== undefined) return { refused: `Grip is stated for "${odd}", which isn't an axle of this vehicle.` };
  const read = readWheels(model, partId, axles);
  if ("refused" in read) return read;
  // What else may carry some of it isn't known, and every answer here rests on what the wheels carry.
  if (read.alsoDown.length) return { refused: `${listed(read.alsoDown.map(id => (id === GROUND_BODY ? "The fixed part of this model" : `"${id}"`)))} may reach the ground too and carry some of this, so what the wheels carry isn't known.` };
  const { wheels, forwardDeg } = read, ahead = aheadOf(forwardDeg), above = aboveGround(read.groundMm), mm = reciprocal(exactly(1000));
  const along = (x: Interval, y: Interval) => add(mul(x, ahead.x), mul(y, ahead.y)), across = (x: Interval, y: Interval) => sub(mul(y, ahead.x), mul(x, ahead.y));

  const found = axles.map(({ id }) => {
    const places = wheels.filter(w => w.axle === id).map(w => [along(exactly(w.xMm), exactly(w.yMm)), across(exactly(w.xMm), exactly(w.yMm))] as const);
    const span = (k: 0 | 1): Interval => [Math.min(...places.map(p => p[k][0])), Math.max(...places.map(p => p[k][1]))];
    return { id, ahead: span(0), left: span(1) };
  }).sort((a, b) => b.ahead[0] - a.ahead[0]);
  const [front, rear] = found;
  if (!front || !rear) return { refused: "Name two axles." };
  const skewed = found.find(a => a.ahead[1] - a.ahead[0] > SAME_MM);
  if (skewed) return { refused: `The wheels of "${skewed.id}" aren't side by side, square to the way ahead.` };
  const middleOf = (a: typeof front) => (a.left[0] + a.left[1]) / 2, middle = middleOf(front);
  if (Math.abs(middle - middleOf(rear)) > SAME_MM) return { refused: "The two axles don't have the same middle, so one doesn't follow the other." };
  const fromMiddle = ({ x, y }: Place) => sub(across(x, y), mul(exactly(middle), mm));
  const hitchOff = tow && fromMiddle(tow.hitch);
  if (hitchOff && Math.max(...hitchOff.map(Math.abs)) > SAME_MM / 1000) return { refused: "The hitch must be on the vehicle's center line: one to the side also turns it." };

  // Turning a part's frame rounds, and a last digit isn't a center of mass to one side.
  const left = fromMiddle(center), leftM: Interval = Math.max(...left.map(Math.abs)) <= SAME_MM / 1000 ? [0, 0] : left;
  const axle = ({ id, ahead: at, left }: typeof front) => ({ id, aheadM: mul(at, mm), trackM: (left[1] - left[0]) / 1000, grip: grip[id] ?? {} });
  const answer = hillTow({
    ...rest, axles: [axle(front), axle(rear)], center: { aheadM: along(center.x, center.y), leftM, upM: above(center.z) },
    ...(tow ? { tow: { ...tow, hitch: { aheadM: along(tow.hitch.x, tow.hitch.y), upM: above(tow.hitch.z) } } } : {}),
  });
  return "refused" in answer ? answer : { ...answer, partId, forwardDeg };
}
