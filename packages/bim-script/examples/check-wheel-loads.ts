// SPDX-License-Identifier: Apache-2.0
/**
 * How hard each wheel of the two site dumpers on Showcase sheet G-480 presses on the ground.
 *
 * The wheels' places and sizes are read from the modeled dumper. The weights, centers of mass, pull and limits are
 * samples typed here, no maker's: weigh the real machine and replace them. Loads are in kN, each the lowest and the
 * highest it can be, rounded outward. Zero means that wheel may carry nothing. It changes nothing.
 *
 * Run it: `npm run example -- check-wheel-loads`.
 */
import { checks, defineScript, units, type WheelLoadSpec } from "@permitzip/bim-script";

const meters = (low: number, high: number) => [units.m(low), units.m(high)] as const;
const kN = (value: number) => units.of("force", value, "kN");
const percent = (value: number) => units.of("slope", value, "%");

const loaded: Omit<WheelLoadSpec, "part"> = {
  axles: [
    { id: "front", wheels: ["front_wheel_left", "front_wheel_right"] },
    { id: "rear", wheels: ["rear_wheel_left", "rear_wheel_right"] },
  ],
  weight: [units.of("mass", 4200, "kg"), units.of("mass", 4600, "kg")],
  // From the part's own middle: x to the right, y ahead, z up from the ground.
  center: { x: meters(-0.05, 0.05), y: meters(0.2, 0.35), z: meters(0.85, 1) },
  ground: "level",
  // The most the front axle should carry, and the least the rear one should, since it steadies the machine.
  limits: [{ axle: "front", max: kN(34) }, { axle: "rear", min: kN(9) }],
};
const cases: readonly { readonly label: string; readonly mark: string; readonly more: Partial<WheelLoadSpec> }[] = [
  { label: "Level, loaded", mark: "WHEELS-1", more: {} },
  { label: "Level, rear axle pivots at its middle", mark: "WHEELS-1", more: { balanced: [["rear_wheel_left", "rear_wheel_right"]] } },
  { label: "Up 15%, left side high by 5%", mark: "WHEELS-1", more: { ground: { grade: percent(15), crossSlope: percent(5) } } },
  { label: "Down 15%", mark: "WHEELS-1", more: { ground: { grade: percent(-15), crossSlope: percent(0) } } },
  { label: "Level, towing 6 to 8 kN", mark: "WHEELS-1", more: { drawbar: { pull: [kN(6), kN(8)], down: [kN(0), kN(0.5)], at: { x: meters(0, 0), y: meters(-1.6, -1.5), z: meters(0.45, 0.55) } } } },
  { label: "Skip raised, load still in it", mark: "WHEELS-2", more: { center: { x: meters(-0.05, 0.05), y: meters(0.95, 1.1), z: meters(1.2, 1.5) } } },
];

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Worked out how hard each wheel of two dumpers presses." },
  reads: { kinds: ["part"] },
  parameters: {},
  async run(ctx) {
    const parts = ctx.model.ofKind("part");
    for (const { label, mark, more } of cases) {
      const part = parts.find((p) => p.mark === mark);
      if (!part) {
        ctx.report("Open Showcase", "Use the dumpers on G-480 for this check.");
        return;
      }
      const { verdict, tips, sharing, wheels, axles, reasons } = await checks.wheelLoads(ctx, { ...loaded, ...more, part });
      const loads = [...axles, ...wheels].map(({ id, load }) => [id, load && [Math.floor(units.in_(load[0], "kN") * 10) / 10, Math.ceil(units.in_(load[1], "kN") * 10) / 10]] as const);
      ctx.report(label, { verdict, tips, sharing, kN: Object.fromEntries(loads), reasons });
    }
  },
});
