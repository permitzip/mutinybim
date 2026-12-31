// SPDX-License-Identifier: Apache-2.0
/**
 * Raise the top run of a branch that leaves its main through a 45° wye. Only that run is named, and the main stays where it is. The wye
 * slides along the main and the leg out of it gets shorter, so every piece still runs the way it did.
 *
 * Run it: `npm run example -- change-height-wye`.
 */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

const { ft } = units;
const inch = units.in;
// Away from anything else, so it also runs on a model that already has a building.
const at = (x: number, y: number) => ({ x: ft(1700 + x), y: ft(1500 + y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Raise the top run of a vent branch 8 in. off a 45° wye." });
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const vent = { level, domain: "pipe", size: routes.pipe(inch(4), "pvc"), system: { id: "vent-wye", kind: "vent", name: "Vent" }, height: ft(8) } as const;
    const main = routes.along(ctx, { ...vent, id: "wye-main", points: [at(0, 0), at(30, 0)] });
    // Out at 45° toward the upstream end, then square to the main and up at 45°, then level.
    const branch = routes.branch(ctx, { ...vent, id: "wye-branch", trunk: main.segment(1), riseStyle: "45", points: [at(20, 0), { ...at(16, 4), height: ft(10) }, at(16, 18)] });

    const read = () => {
      const leg = ctx.model.get(branch.segment(1));
      const top = ctx.model.get(branch.segment(3));
      if (leg.kind !== "run_segment" || top.kind !== "run_segment") throw new Error("the branch isn't there");
      const wye = ctx.model.get(leg.links.start?.elementId ?? "");
      const station = wye.kind === "run_fitting" ? wye.host?.s ?? 0 : 0;
      return { wyeAlongMainMm: Math.round(station), legMm: Math.round(Math.hypot(leg.end.x - leg.start.x, leg.end.y - leg.start.y)), topRunMm: Math.round(top.start.z) };
    };
    const before = read();
    routes.changeHeight(ctx, { ids: [branch.segment(3)], by: inch(8) });
    ctx.report("Raised", { before, after: read() });
    ctx.label("Raise a run off a 45° wye");
  },
});
