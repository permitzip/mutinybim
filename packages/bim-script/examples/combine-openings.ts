// SPDX-License-Identifier: Apache-2.0
/**
 * Raise a wall, then run a new opening into one that is already there (#492).
 *
 * The wall is 20 ft long and 8 ft high, with a 24 x 12 in. louver opening L-1 near its head
 * and a door. Raised to 12 ft, it has room above for a 12 x 36 in. duct opening that starts
 * inside L-1. Raising the wall leaves both openings as they were, so the new one is refused
 * until the script says which opening it may run into: `combineWith`.
 *
 * Each opening keeps its own id, size and mark, and the wall is cut once: 2 + 3 sq ft, less
 * the 0.5 sq ft they share. Then L-1 is widened over a third opening the same way.
 * Overlapping holes near a wall's head still need a look at what carries the wall above.
 *
 * Run it: `npm run example -- combine-openings`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const at = (xFt: number, yFt: number) => ({ x: ft(3300 + xFt), y: ft(1700 + yFt) });

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "After a wall is raised, run a new opening into one already there, or widen one into another." },
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const wall = building.wall(ctx, { level, from: at(0, 0), to: at(20, 0), thickness: inch(8), height: ft(8), values: { mark: "W-1" } });
    building.door(ctx, { wall, along: ft(4), width: inch(36), height: inch(84), mark: "D-1" });
    const louver = building.wallOpening(ctx, { wall, along: ft(12), width: inch(24), height: inch(12), sill: ft(6.5), mark: "L-1" });

    building.setWallTop(ctx, wall, { level, offset: ft(12) });

    const attempt = (cut: () => void): string => {
      try {
        cut();
        return "";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };
    const net = () => Math.round((240 - 21 - units.in_(building.wallRecesses(ctx, wall).volume, "ft3") * 1.5) * 100) / 100;
    const before = net();
    // Starts 6 in. below the top of L-1.
    const duct = { wall, along: ft(12), width: inch(12), height: inch(36), sill: ft(7), mark: "D-2" } as const;
    const refused = attempt(() => building.wallOpening(ctx, duct));
    const second = building.wallOpening(ctx, { ...duct, combineWith: louver });
    const combined = net();

    const third = building.wallOpening(ctx, { wall, along: ft(14), width: inch(12), height: inch(12), sill: ft(6.5), mark: "SL-3" });
    building.resizeOpening(ctx, louver, { width: inch(40), combineWith: third });

    ctx.report("Openings run together after the wall was raised", { refused, cutSqFt: [before, combined, net()], openings: [louver, second, third] });
    ctx.label("Raise a wall and combine openings in it");
  },
});
