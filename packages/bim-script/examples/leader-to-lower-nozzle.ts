// SPDX-License-Identifier: Apache-2.0
/**
 * Join an overflow leader to a nozzle that sits lower than the leader ends.
 *
 * Two leaders stop inside a parapet, one 18 in. and one 30 in. above their
 * nozzles. Each is joined with `routes.along` from the leader's open end to
 * the nozzle, with no height given. The route stays up, then drops on its last
 * leg, just before the nozzle: straight down by default, or at 45° when
 * `riseStyle` says so. To put the drop somewhere else, give a point its own
 * height. A drain is never routed uphill, and a leg with no room for the two
 * bends is refused with the reason. Flow, overflow height and flashing aren't
 * checked.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- leader-to-lower-nozzle`.
 */
import { building, defineScript, plumbing, routes, units } from "@permitzip/bim-script";

const { ft } = units;
const inch = units.in;

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Two overflow leaders joined to nozzles that sit lower." });
    const level = building.level(ctx, { name: "Lower nozzle study", elevation: ft(460), buildingStory: false });
    const wall = building.wall(ctx, { level, from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, thickness: inch(10), height: inch(42) });
    const pipe = { level, domain: "pipe", size: routes.pipe(inch(4), "cast_iron"), system: { id: "lower-nozzle-overflow", kind: "storm", name: "Overflow storm (study)" } } as const;
    const face = ft(5 / 12);
    const join = (along: number, mark: string, above: number, riseStyle?: "45") => {
      const x = ft(along);
      const nozzle = plumbing.placeRoofScupper(ctx, { level, wall, along: x, outside: { x, y: ft(-10) }, kind: "nozzle", height: inch(8), mark });
      const leader = routes.along(ctx, { ...pipe, height: inch(8 + above), slope: { rise: inch(0.125), per: ft(1) }, points: [{ x, y: ft(20) }, { x, y: ft(13) }] });
      const joined = routes.along(ctx, { ...pipe, from: routes.atRunEnd(leader.segment(1), "end"), to: nozzle.leader, ...(riseStyle ? { riseStyle } : {}), points: [{ x, y: ft(13) }, { x, y: face }] });
      return { nozzle: nozzle.id, leader: leader.segment(1), joined: joined.segment(1) };
    };
    ctx.report("Joined nozzles", { straightDown: join(5, "DN-1", 30), at45: join(14, "DN-2", 18, "45") });
    ctx.label("Overflow leaders joined to lower nozzles");
  },
});
