/**
 * Route pipe through your own points. Each turn takes an elbow of that angle: cast iron
 * drainage makes 22½°, 45°, 60° and 90° turns. A turn no elbow makes is refused with the
 * point and angle, and the points are never moved.
 */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const run = routes.along(ctx, {
      id: "waste-branch",
      level,
      domain: "pipe",
      size: routes.pipe(units.in(4), "cast_iron"),
      system: { id: "sys-waste-branch", kind: "sanitary", name: "Waste branch" },
      height: units.ft(1),
      // Headings 0°, 45° and 105°: a 45° elbow, then a 60° elbow.
      points: [
        { x: units.ft(0), y: units.ft(0) },
        { x: units.ft(8), y: units.ft(0) },
        { x: units.ft(14), y: units.ft(6) },
        { x: units.ft(11.857), y: units.ft(14) },
      ],
    });
    ctx.report("first segment", run.segment(1));
  },
});
