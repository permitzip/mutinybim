// SPDX-License-Identifier: Apache-2.0
/**
 * 45° offsets in height on a 4 in. sanitary drain.
 *
 * A height change is straight down (two quarter bends) unless the route says
 * `riseStyle: "45"`. Then it is a diagonal with two eighth bends, and the
 * drain either side keeps its slope. To place the offset yourself, give the
 * lower height at the point where the drop starts, and a point after it for
 * the drop to slope towards. Between two drains already in place, with no
 * point given, the route finds the drop itself, at the slope asked for.
 *
 * A 45° turn in plan is a different thing: draw it with the points' x and y.
 *
 * The bends and the shortest piece of pipe are still checked. An offset with
 * no room for them, or one that would run uphill, is refused.
 *
 * Run it: `npm run example -- sanitary-45-offset`.
 */
import { building, defineScript, routes, units, type ScriptContext } from "@permitzip/bim-script";

const ft = units.ft;
// Clear of the building in the Showcase demo, on its own synthetic system.
const at = (x: number, y: number) => ({ x: ft(1960 + x), y: ft(1400 + y) });

/** A piece's angle from level, in degrees. */
function angleOf(ctx: ScriptContext, id: string): number {
  const s = ctx.model.find(id);
  if (s?.kind !== "run_segment") throw new Error("A piece of the drain was not made.");
  const plan = Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y);
  return Math.round((Math.atan2(s.start.z - s.end.z, plan) * 1800) / Math.PI) / 10;
}

export default defineScript({
  kind: "route",
  notes: { publicNote: "Route sanitary drains with a true 45° offset in height, between free ends and between fixed ones." },
  reads: { levels: true, kinds: ["run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const drain = {
      level,
      domain: "pipe",
      size: routes.pipe(units.in(4), "pvc"),
      system: { id: "offset-45-san", kind: "sanitary", name: "Sanitary (45° offset)" },
      slope: { rise: units.in(0.25), per: ft(1) },
    } as const;

    // Free ends: down 2 ft from the second point, towards the third.
    const drawn = routes.along(ctx, { ...drain, id: "offset-45-free", riseStyle: "45", height: ft(-1), points: [at(0, 0), { ...at(4, 0), height: ft(-3) }, at(12, 0)] });

    // Fixed ends: two drains in place, 25 in. apart in height. The second pair leaves riseStyle out.
    const joined = [{ id: "offset-45-fixed", y: 6, rise: { riseStyle: "45" as const } }, { id: "offset-45-default", y: 12, rise: {} }].map(({ id, y, rise }) => {
      const upper = routes.along(ctx, { ...drain, id: `${id}-up`, height: ft(-1), points: [at(0, y), at(3, y)] });
      const lower = routes.along(ctx, { ...drain, id: `${id}-low`, height: ft(-1 - 25 / 12), points: [at(17, y), at(20, y)] });
      return routes.along(ctx, { ...drain, ...rise, id, from: routes.atRunEnd(upper.segment(1), "end"), to: routes.atRunEnd(lower.segment(1), "start"), points: [] });
    });

    ctx.report("drop angles in degrees", [drawn, ...joined].map((r) => ({ piece: r.segment(2), degrees: angleOf(ctx, r.segment(2)) })));
  },
});
