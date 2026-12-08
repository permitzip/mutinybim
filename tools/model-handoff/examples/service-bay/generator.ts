// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, units } from "@permitzip/bim-script";

const xy = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {
    spanMm: { type: "number", label: "Authored span in mm", default: 6000 },
    depthMm: { type: "number", label: "Authored depth in mm", default: 3500 },
    surfaceMm: { type: "number", label: "Authored platform elevation in mm", default: 250 },
  },
  run(ctx, { spanMm, depthMm, surfaceMm }) {
    if (spanMm < 2400 || depthMm < 1800) throw new Error("The authored bay is too small for this layout.");
    const level = building.level(ctx, { id: "platform", name: "Service platform", elevation: units.mm(surfaceMm) });
    building.floor(ctx, { level, id: "pad", points: [xy(0, 0), xy(spanMm, 0), xy(spanMm, depthMm), xy(0, depthMm)], thickness: units.mm(150) });
    const wall = building.wall(ctx, { level, id: "service-wall", from: xy(0, 0), to: xy(spanMm, 0), thickness: units.mm(180), height: units.mm(2750) });
    building.door(ctx, { wall, id: "access-door", mark: "D-1", along: units.mm(spanMm / 2), width: units.mm(900), height: units.mm(2100) });
    ctx.label("Build the authored synthetic service bay");
  },
});
