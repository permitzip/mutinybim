// SPDX-License-Identifier: Apache-2.0
/**
 * Run with npm run example -- hangers-beside-joists
 * Hangs a pipe from a wood floor whose joists cross it. Two of the points asked for are right under a joist, where a rod
 * to the deck would go through it: each of those hangers moves along the pipe to the nearest clear point, and says so.
 * No joist is drilled or changed. What the deck, or an anchor in it, can carry isn't checked, nor is hanger spacing.
 */
import { building, defineScript, routes, structural, units } from "@permitzip/bim-script";

const { ft } = units;
const inch = units.in;

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Hang a pipe from a joist floor with every rod beside the joists, and report how far each hanger moved." });
    // Away from anything else, so it also runs on a model that already has a building.
    const p = (x: number, y: number) => ({ x: ft(2600 + x), y: ft(-900 + y) });
    const level = building.level(ctx, { name: "Hanger study", elevation: ft(480), buildingStory: false });
    const above = building.level(ctx, { name: "Hanger study, floor above", elevation: ft(492), buildingStory: false });
    // 2x10 joists every 2 ft under a 3/4 in. deck, on a wall at each end.
    const supports = [0.25, 11.75].map((y) => building.wall(ctx, { level, from: p(0, y), to: p(16, y), thickness: inch(6), height: inch(144 - 10) }));
    const floor = building.floor(ctx, { level: above, points: [p(0, 0), p(16, 0), p(16, 12), p(0, 12)], thickness: inch(0.75) });
    structural.frameFloor(ctx, { floor, joistSize: "2x10", spacing: ft(2), direction: 90, supports });

    const segment = routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(inch(2), "copper"), system: { id: "study-cold", kind: "domestic_cold_water", name: "Cold water (study)" },
      height: ft(9), points: [p(1, 6), p(15, 6)],
    }).segment(1);

    // The pipe starts at x 1 ft, so 3 ft and 9 ft along it are under joists, and 6 ft is between two.
    const hangers = [3, 6, 9].map((x) => routes.placeHanger(ctx, { segment, at: ft(x), rods: "to_structure", clear: { within: inch(6) } }));
    ctx.report("Hangers", hangers.map(({ id, clearance }) => ({ id, movedMm: clearance?.movedMm, inTheWay: clearance?.met, notMeasured: clearance?.notMeasured })));
    ctx.label("Hangers beside joists");
  },
});
