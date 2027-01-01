// SPDX-License-Identifier: Apache-2.0
/**
 * Run with npm run example -- hangers-under-bare-deck
 * Hangs a pipe under bare metal roof deck. Nothing is hung from the deck itself: each rod goes to a beam under it. A
 * point asked for a little off a beam is moved along the pipe onto the beam's centerline, and says how far.
 * What the beam, or a clamp on it, can carry isn't checked, nor is hanger spacing or where along a joist it may load.
 */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

const { ft } = units;
const inch = units.in;

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Hang a pipe from the beams under a bare metal roof deck, each rod on a beam's centerline." });
    // Away from anything else, so it also runs on a model that already has a building.
    const p = (x: number, y: number) => ({ x: ft(2700 + x), y: ft(-900 + y) });
    const level = building.level(ctx, { name: "Roof hanger study", elevation: ft(480), buildingStory: false });
    const roof = building.level(ctx, { name: "Roof hanger study, roof", elevation: ft(492), buildingStory: false });
    for (const x of [4, 10]) building.beam(ctx, { level: roof, from: p(x, 0), to: p(x, 12), width: inch(4), depth: inch(8), baseOffset: inch(-1.5) });
    building.metalDeck(ctx, { level: roof, points: [p(0, 0), p(16, 0), p(16, 12), p(0, 12)], spanDirectionDeg: 0 });

    const segment = routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(inch(2), "copper"), system: { id: "roof-study-cold", kind: "domestic_cold_water", name: "Cold water (roof study)" },
      height: ft(9), points: [p(1, 6), p(15, 6)],
    }).segment(1);

    // The pipe starts at x 1 ft, so the beams are 3 ft and 9 ft along it. Each point asked for is 1 in. past one.
    const hangers = [3, 9].map((x) => routes.placeHanger(ctx, { segment, at: ft(x + 1 / 12), rods: "to_structure" }));
    ctx.report("Hangers", hangers.map(({ id, centered }) => ({ id, movedMm: centered?.movedMm })));
    ctx.label("Hangers under bare deck");
  },
});
