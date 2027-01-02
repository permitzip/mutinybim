// SPDX-License-Identifier: Apache-2.0
import { STANDARD_GRAVITY, to, type InUnit, type Quantity, type UnitCode } from "@permitzip/bim-units";

/** Lowest and highest value. Equal where only one was given. */
export type DutyRange<T extends number = number> = readonly [low: T, high: T];

export interface LiftLoad {
  /** Everything that goes up, with the hook, sling or platform if it rises too. */
  readonly mass: DutyRange<Quantity<"mass">>;
  readonly rise: Quantity<"length">;
  /** How far it travels to rise that much. The same as the rise for a lift straight up. */
  readonly travel: Quantity<"length">;
  /** Null: not known, and then no power is. */
  readonly time: Quantity<"time"> | null;
  /** What all the gears, ropes and sheaves together pass on of the shaft's work, above 0 through 1. */
  readonly driveEfficiency?: DutyRange;
}

/** The work of raising a load at one steady speed, as far as the motor's shaft. What the motor draws and loses is the motor heat balance's sum. */
export interface LiftDuty {
  readonly riseMm: InUnit<"mm">;
  /** Along the way it travels, against its weight alone. */
  readonly forceN: DutyRange<InUnit<"N">>;
  /** Held by the raised load. It is not heat. */
  readonly storedJ: DutyRange<InUnit<"J">>;
  /** Going into the raised load, before any loss. Not heat. */
  readonly loadW: DutyRange<InUnit<"W">> | null;
  /** What the motor's shaft has to give: `loadW` and `driveLossW` together. */
  readonly shaftW: DutyRange<InUnit<"W">> | null;
  /** Turned to heat in the gears, ropes and sheaves, between the shaft and the load. */
  readonly driveLossW: DutyRange<InUnit<"W">> | null;
  /** What these numbers don't count. */
  readonly leftOut: readonly string[];
  /** What is null here, and why. */
  readonly notes: readonly string[];
}

/** Below this a double has fewer digits. */
const SMALLEST = 2 ** -1022;
const LEFT_OUT = [
  "resistance from guides, rollers and air", "acceleration", "the brake coil", "the drive electronics and controls",
  "power at standstill", "a counterweight", "how often it lifts",
] as const;

const times = ([low, high]: DutyRange, by: number): DutyRange => [low * by, high * by];
const tag = <U extends UnitCode>(range: DutyRange): DutyRange<InUnit<U>> => range as DutyRange<InUnit<U>>;
const ordered = ([low, high]: DutyRange) => low > 0 && low <= high && Number.isFinite(high);

export function liftDuty({ mass, rise, travel, time, driveEfficiency: drive }: LiftLoad): LiftDuty {
  if (!ordered(mass)) throw new RangeError("Give the mass above zero, the lower value first.");
  // Rounding in a turned part's axis can leave the rise a hair more than the travel.
  if (!(rise > 0) || !Number.isFinite(travel) || rise > travel * (1 + 1e-9)) throw new RangeError("The load has to rise, and by no more than it travels.");
  if (time !== null && !(time > 0 && Number.isFinite(time))) throw new RangeError("Give a time above zero.");
  if (drive && !(ordered(drive) && drive[1] <= 1)) throw new RangeError("Give the drive's efficiency above 0 through 1, the lower value first.");
  // Quantities are held in kg, m and s, so these come out in N, J and W.
  const weightN = times(mass, STANDARD_GRAVITY);
  const storedJ = times(weightN, rise);
  const loadW: DutyRange | null = time === null ? null : [storedJ[0] / time, storedJ[1] / time];
  // The most is needed, and lost, where the least gets through.
  const shaftW: DutyRange | null = loadW && drive ? [loadW[0] / drive[1], loadW[1] / drive[0]] : null;
  const driveLossW: DutyRange | null = loadW && drive ? [loadW[0] * ((1 - drive[1]) / drive[1]), loadW[1] * ((1 - drive[0]) / drive[0])] : null;
  if (![storedJ, loadW, shaftW, driveLossW].every((range) => !range || Number.isFinite(range[1]))) throw new RangeError("These values give more power or energy than can be worked out.");
  const forceN = times(weightN, Math.min(1, rise / travel));
  // Only a drive that loses nothing has a loss of zero. Anything else this small has run out of digits, or come out as zero.
  const losses = driveLossW && drive ? [drive[1] < 1 ? driveLossW[0] : 1, drive[0] < 1 ? driveLossW[1] : 1] : [];
  if (![forceN, storedJ, loadW, shaftW, losses].every((values) => !values || values.every((value) => value >= SMALLEST))) throw new RangeError("These values give less power or energy than can be worked out.");
  return {
    riseMm: to(rise, "mm") as InUnit<"mm">, forceN: tag<"N">(forceN), storedJ: tag<"J">(storedJ),
    loadW: loadW && tag<"W">(loadW), shaftW: shaftW && tag<"W">(shaftW), driveLossW: driveLossW && tag<"W">(driveLossW),
    leftOut: LEFT_OUT,
    notes: [
      ...(time === null ? ["No time was given, so no power is known."] : []),
      ...(drive ? [] : ["No drive efficiency was given, so what the gears, ropes and sheaves lose isn't known, and neither is the shaft power. Give 1 only if nothing is lost."]),
    ],
  };
}
