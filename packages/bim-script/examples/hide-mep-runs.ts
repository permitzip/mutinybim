// SPDX-License-Identifier: Apache-2.0
/**
 * Hide ducts, pipes, conduit and equipment in one plan.
 *
 * This makes two plans of the same level. The second hides four categories:
 * "duct", "duct_fitting", "pipe" and "equipment". Duct fittings are a category
 * of their own, so hiding "duct" alone leaves the elbows. Conduit draws under
 * "pipe". Panels, devices, lights and diffusers have switches of their own.
 * The same switches cover the MEP work of a linked IFC file. Nothing is
 * deleted, and the first plan is unchanged.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- hide-mep-runs`.
 */
import { building, defineScript, documents, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["run_segment", "run_fitting", "mep_system"], linked: true },
  parameters: {},
  run(ctx) {
    // The level with the most runs.
    const onLevel = new Map<string, number>();
    for (const run of ctx.model.ofKind("run_segment")) onLevel.set(run.levelId, (onLevel.get(run.levelId) ?? 0) + 1);
    let level = [...onLevel].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    if (!level) {
      // Nothing to hide here yet: draw one duct, one pipe and one conduit, each with an elbow.
      const drawnOn = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const bend = (y: number) => [{ x: units.ft(0), y: units.ft(y) }, { x: units.ft(12), y: units.ft(y) }, { x: units.ft(12), y: units.ft(y + 6) }];
      routes.along(ctx, { level: drawnOn, domain: "duct", size: routes.rect(units.in(12), units.in(8)), system: { id: ctx.id("supply"), kind: "supply_air", name: "Supply air" }, height: units.ft(9), points: bend(0) });
      routes.along(ctx, { level: drawnOn, domain: "pipe", size: routes.pipe(units.in(1), "copper"), system: { id: ctx.id("cold"), kind: "domestic_cold_water", name: "Cold water" }, height: units.ft(7), points: bend(10) });
      routes.along(ctx, { level: drawnOn, domain: "conduit", size: routes.conduit(units.in(1), "emt"), system: { id: ctx.id("power"), kind: "power", name: "Power" }, height: units.ft(6), points: bend(20) });
      level = drawnOn;
    }
    const shown = documents.planView(ctx, { level, name: "MEP runs shown", discipline: "mechanical" });
    const hidden = documents.planView(ctx, { level, name: "MEP runs hidden", discipline: "mechanical" });
    const hide = ["duct", "duct_fitting", "pipe", "equipment"] as const;
    documents.setView(ctx, hidden, { hide: [...hide] });
    documents.renderView(ctx, hidden, { label: "MEP runs hidden", maxPx: 1400 });

    const linked = ctx.model.linkedElements().filter((el) => /^IFC(DUCT|PIPE|CABLE|FLOW)/i.test(el.ifcClass));
    ctx.report("MEP runs hidden", { level, shown, hidden, hide, linkedRuns: linked.length });
    ctx.note({ publicNote: "Two plans of one level, the second without its ducts, pipes, conduit and equipment." });
    ctx.label("Hide ducts, pipes, conduit and equipment in a plan");
  },
});
