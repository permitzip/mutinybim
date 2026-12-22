// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, mechanical, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  notes: { publicNote: "Insert equal-size volume dampers on outdoor and supply air ducts." },
  reads: { levels: true, kinds: ["part", "part_type", "mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const size = routes.rect(units.in(12), units.in(8));
    for (const [kind, name, mark, offset] of [
      ["outside_air", "Outdoor air", "VD-OA", 0],
      ["supply_air", "Supply air", "VD-SA", 4],
    ] as const) {
      const y = units.ft(offset);
      const duct = routes.along(ctx, {
        id: "demo-" + mark, level, domain: "duct", size, height: units.ft(10),
        system: { id: "demo-" + kind, kind, name },
        points: [{ x: units.ft(0), y }, { x: units.ft(8), y }],
      });
      const damper = mechanical.placeDamper(ctx, { segment: duct.segment(1), mark });
      ctx.report(mark, { system: kind, type: damper.typeId });
    }
  },
});
