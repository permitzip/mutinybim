// SPDX-License-Identifier: Apache-2.0
import { building, civil, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["zone"] },
  parameters: {},
  run(ctx) {
    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const east = ctx.model.ofKind("zone").find(z => z.id === "parking-bay-east" && z.name === "East Staff Parking Bay" && z.purpose === "civil.parking_bay");
    if (east) {
      ctx.note({ publicNote: "Deepen the staff bay on C-100 by one foot while keeping its six stalls." });
      const kept = civil.redrawSiteZone(ctx, east.id, [p(70, -14), p(89, -14), p(89, 40), p(70, 40)]);
      ctx.report("East staff bay", { kept, depthFt: 19 });
      ctx.label("Deepen the east staff parking bay");
      return;
    }
    ctx.note({ publicNote: "Correct the north row to 18 ft while retaining the parking count." });
    const level = building.level(ctx, { name: "Parking", elevation: units.ft(0) });
    const bay = civil.siteZone(ctx, {
      level, name: "North row", purpose: "civil.parking_bay", values: { "civil.stall_count": 10 },
      outline: [p(0, 0), p(90, 0), p(90, 17), p(0, 17)],
    });
    const kept = civil.redrawSiteZone(ctx, bay, [p(0, 0), p(90, 0), p(90, 18), p(0, 18)]);
    ctx.report("North row", { kept, depthFt: 18 });
    ctx.label("Correct the depth of the north parking row");
  },
});
