// SPDX-License-Identifier: Apache-2.0
/**
 * A made-up block raised by a made-up hoist: the shaft power that takes, the
 * electricity the motor draws, the heat left in the room and the energy the
 * raised block holds. The efficiencies are samples. Use the hoist maker's, and
 * compare the watts with the maker's figures before choosing a motor.
 * Run it from the tool server on a model with no linked models:
 * npm run example can't see links, so there the way stays not-proven and no
 * power is given.
 */
import { building, checks, defineScript, equipment, parts, thermal, units, type LiftDutyAnswer } from "@permitzip/bim-script";

const SECONDS = 20;

/** The shaft watts go to the motor's own balance. The drive's loss stands beside it, so every watt drawn is in one place. */
function wattsOf({ state, move, reason, duty }: LiftDutyAnswer, motor: readonly [low: number, high: number]) {
  if (!duty?.loadW || !duty.shaftW || !duty.driveLossW) return { way: state, reason: reason ?? duty?.notes, unread: move.unresolved };
  const { loadW, shaftW, driveLossW, storedJ, leftOut } = duty;
  // The least is drawn by the lightest duty and the best motor, the most by the heaviest duty and the worst motor.
  const balance = (shaft: number, efficiency: number) => thermal.motorHeatBalance({
    equipmentId: "HOIST-1", source: "checks.liftDuty, sample efficiencies", interval: "While it lifts",
    shaftW: shaft, efficiency, roomId: "hoist room", casingTo: "hoist room", shaftTo: "drive and raised block",
  });
  const least = balance(shaftW[0], motor[1]), most = balance(shaftW[1], motor[0]);
  const heatW = [least.casingLossW + driveLossW[0], most.casingLossW + driveLossW[1]] as const;
  return {
    way: state, loadW, driveLossW, shaftW, motorLossW: [least.casingLossW, most.casingLossW], electricalW: [least.electricalW, most.electricalW],
    heatW, heatJ: heatW.map((watts) => watts * SECONDS), storedJ, leftOut,
  };
}

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Work out the power and heat of raising a block, once the way up is proven clear." },
  reads: { all: true },
  parameters: {},
  async run(ctx) {
    const { mm } = units;
    const level = building.level(ctx, { name: "Lift study", elevation: mm(0) });
    const block = parts.part("Block to raise", { type: "1 m cube", category: "generic" });
    block.box({ length: mm(1000), width: mm(1000), height: mm(1000) });
    const beam = parts.part("Low beam", { type: "200 mm square", category: "generic" });
    beam.box({ length: mm(2000), width: mm(200), height: mm(200) });
    ctx.edit({ type: "save_part_types", types: [{ typeId: "example.lift-block", definition: block.build() }, { typeId: "example.lift-beam", definition: beam.build() }] });
    const free = equipment.place(ctx, { level, type: "example.lift-block", mark: "BLOCK-1", at: { x: mm(0), y: mm(0) }, height: mm(0) });
    const under = equipment.place(ctx, { level, type: "example.lift-block", mark: "BLOCK-2", at: { x: mm(5000), y: mm(0) }, height: mm(0) });
    equipment.place(ctx, { level, type: "example.lift-beam", mark: "BEAM-1", at: { x: mm(5000), y: mm(0) }, height: mm(1800) });

    const load = { mass: units.of("mass", 525, "kg"), time: units.of("time", SECONDS, "s") };
    const up = (partId: string) => ({ partId, kind: "slide", localAxis: [0, 0, 1], from: mm(0), to: mm(1200) }) as const;
    // Two falls of rope over 98% sheaves lift 1.98 times the pull on the rope, not 2. The gears pass on 90%.
    const ropes = 1.98 / 2;
    const single = await checks.liftDuty(ctx, { lift: up(free.id), ...load, driveEfficiency: ropes * 0.9 });
    ctx.report("Raise BLOCK-1", wattsOf(single, [0.75, 0.75]));

    // An efficiency is never known exactly. Give the lowest and highest, and every answer is a range.
    const range = await checks.liftDuty(ctx, { lift: up(free.id), ...load, driveEfficiency: [ropes * 0.85, ropes * 0.95] });
    ctx.report("Raise BLOCK-1, efficiencies as ranges", wattsOf(range, [0.7, 0.85]));

    const blocked = await checks.liftDuty(ctx, { lift: up(under.id), ...load });
    ctx.report("Raise BLOCK-2 under the beam", { way: blocked.state, reason: blocked.reason });
    const lowered = await checks.liftDuty(ctx, { lift: { ...up(free.id), from: mm(1200), to: mm(0) }, ...load });
    ctx.report("Lower BLOCK-1", { way: lowered.state, reason: lowered.reason });
  },
});
