// SPDX-License-Identifier: Apache-2.0
/**
 * Whether the site dumper on Showcase sheet G-481 can pull a trailer up a 10% slope, hold it there and bring it down.
 *
 * The wheels' places are read from the modeled dumper. The weights, centers of mass, drag and grip are samples typed
 * here, no maker's: replace them with your own. Grip is a share of the load on the wheel. Needs and slopes are rounded to
 * the safe side. Only the driving axle changes from row to row. It changes nothing.
 *
 * Run it: `npm run example -- check-hill-tow`.
 */
import { checks, defineScript, units, type HillTowSpec } from "@permitzip/bim-script";

const meters = (low: number, high: number) => [units.m(low), units.m(high)] as const;
const kg = (low: number, high: number) => [units.of("mass", low, "kg"), units.of("mass", high, "kg")] as const;
const percent = (value: number) => units.of("slope", value, "%");
const tires = { holding: [0.45, 0.55], spinning: [0.25, 0.3] } as const;
const drag = [0.02, 0.03] as const;

const dumper: Omit<HillTowSpec, "part" | "drives"> = {
  axles: [
    { id: "front", wheels: ["front_wheel_left", "front_wheel_right"] },
    { id: "rear", wheels: ["rear_wheel_left", "rear_wheel_right"] },
  ],
  weight: kg(4200, 4600),
  // From the part's own middle: x to the right, y ahead, z up from the ground.
  center: { x: meters(0, 0), y: meters(0.2, 0.35), z: meters(0.85, 1) },
  ground: { grade: percent(10), crossSlope: percent(0) },
  drag,
  brakes: { axles: ["front", "rear"], between: "locked" },
  // The tire's whole push, before any drag is taken off.
  grip: { counts: "before_drag", axles: { front: tires, rear: tires } },
};
const trailer: NonNullable<HillTowSpec["tow"]> = {
  weight: kg(1800, 2000),
  center: { fromHitch: meters(2, 2.2), up: meters(0.7, 0.9) },
  axles: [units.m(2.3)],
  drag,
  hitch: { x: meters(0, 0), y: meters(-1.6, -1.5), z: meters(0.45, 0.55) },
};
const cases: readonly { readonly label: string; readonly more: Pick<HillTowSpec, "drives" | "tow"> }[] = [
  { label: "Front axle drives, no trailer", more: { drives: { axles: ["front"] } } },
  { label: "Front axle drives, trailer", more: { drives: { axles: ["front"] }, tow: trailer } },
  { label: "Rear axle drives, trailer", more: { drives: { axles: ["rear"] }, tow: trailer } },
  { label: "Both drive, locked, trailer", more: { drives: { axles: ["front", "rear"], between: "locked" }, tow: trailer } },
];

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Worked out whether a dumper can pull a trailer up a slope." },
  reads: { kinds: ["part"] },
  parameters: {},
  async run(ctx) {
    const part = ctx.model.ofKind("part").find((p) => p.mark === "HILL-2");
    if (!part) {
      ctx.report("Open Showcase", "Use the dumper on G-481 for this check.");
      return;
    }
    for (const { label, more } of cases) {
      const { up, hold, down, slopes, spinning } = await checks.hillTow(ctx, { ...dumper, ...more, part });
      const { sureUpTo, sureNotAt } = slopes.up;
      ctx.report(label, {
        up: up.verdict, hold: hold.verdict, down: down.verdict, spinning: spinning.outcome,
        grip: up.gripNeeded && [Math.floor(up.gripNeeded[0] * 100) / 100, Math.ceil(up.gripNeeded[1] * 100) / 100],
        sureUpToPct: sureUpTo && Math.floor(units.in_(sureUpTo, "%") * 10) / 10, sureNotAtPct: sureNotAt && Math.ceil(units.in_(sureNotAt, "%") * 10) / 10,
        reasons: [...up.reasons, ...hold.reasons, ...down.reasons],
      });
    }
  },
});
