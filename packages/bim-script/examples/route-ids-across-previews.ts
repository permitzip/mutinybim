/**
 * Give a route its own id to refer to it again. Its pieces are then `supply-s1`, `supply-s2`, …
 * in every preview, however the script is edited. An id already in the model is refused, so
 * nothing is overwritten. Without an `id` the ids come from the script, its values and the
 * model's revision, and change with any of them.
 */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const system = { id: "sys-two-pipes", kind: "domestic_cold_water", name: "Two pipes" } as const;
    const along = (id: string, y: number) =>
      routes.along(ctx, { id, level, domain: "pipe", size: routes.pipe(units.in(1), "copper"), system, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(y) }, { x: units.ft(20), y: units.ft(y) }] });
    const supply = along("supply", 0);
    along("spare", 4);
    // The same id works in a later script once this one is saved: "supply-s1".
    routes.resize(ctx, { segments: [supply.segment(1)], size: routes.pipe(units.in(2), "copper") });
    ctx.report("first route", supply.segment(1));
  },
});
