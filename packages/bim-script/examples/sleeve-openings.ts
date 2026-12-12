import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "slab"] },
  parameters: {},
  run(ctx) {
    const p = (x: number, y: number) => ({ x: units.ft(300 + x), y: units.ft(y) });
    const level = building.level(ctx, { name: "Sleeve demo", elevation: units.ft(0) });
    const wall = building.wall(ctx, { level, from: p(0,0), to: p(10,0), thickness: units.in(8), height: units.ft(10) });
    const floor = building.floor(ctx, { level, points: [p(0,0), p(10,0), p(10,10), p(0,10)], thickness: units.in(8) });
    building.wallOpening(ctx, { wall, along: units.ft(4), sill: units.ft(3), width: units.in(6), height: units.in(6), mark: "SL-01" });
    building.floorOpening(ctx, { floor, center: p(3,4), diameter: units.in(4) });
    building.floorOpening(ctx, { floor, center: p(7,4), width: units.in(8), depth: units.in(6) });
    ctx.report("Sleeve hosts", { wall, floor });
    ctx.note({ publicNote: "Coordinate the service openings in the demonstration wall and slab." });
    ctx.label("Cut a wall opening and two floor openings");
  },
});
