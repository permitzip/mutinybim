// SPDX-License-Identifier: Apache-2.0
/**
 * Join outlets to a main when no elbow makes the direct turn.
 *
 * `routes.connectInto` first tries the direct way. When this pipe's elbows
 * don't make that turn, it goes round it: with two or three elbows in plan
 * that add up to it, or by stepping up and over into the main's top (or down
 * and under), where two 90° elbows head any way in plan. It uses only elbows
 * the pipe has, and never changes an angle to make one fit.
 *
 * Stepping over leaves a high point, so read the elbows back and look at the
 * preview. Give `points` to choose the path yourself.
 *
 * Run it: `npm run example -- connect-into-odd-angles`.
 */
import { building, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

const { ft, mm } = units;
// Clear of the building in the Showcase demo, on its own synthetic system.
const at = (x: number, y: number) => ({ x: ft(2040 + x), y: ft(1440 + y) });
const TYPE = "example.side-outlet";

export default defineScript({
  kind: "route",
  notes: { publicNote: "Join three outlets to a main, two of them at angles no elbow turns." },
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const box = parts.part("Sample unit", { category: "mechanical_equipment", type: "2 in. side outlet" });
    box.box({ length: mm(400), width: mm(400), height: mm(600) });
    box.connectorAt({ id: "out", label: "Outlet", domain: "pipe", systemKind: "fire_protection_wet", shape: "round", diameter: units.in(2), at: [mm(200), mm(0), mm(300)], facing: [1, 0, 0], flowDirection: "out" });
    ctx.edit({ type: "save_part_types", label: "Sample unit", types: [{ typeId: TYPE, definition: box.build() }] });

    const outlets = [
      { id: "oa-square", x: 3, y: 2, facing: 90, what: "faces the main" },
      { id: "oa-30", x: 12, y: 2, facing: 60, what: "30° from square" },
      { id: "oa-away", x: 23, y: 5, facing: -45, what: "faces away at 45°" },
    ];
    for (const o of outlets) equipment.place(ctx, { level, type: TYPE, at: at(o.x, o.y), rotationDeg: o.facing, id: o.id });
    const main = routes.along(ctx, { level, domain: "pipe", size: routes.pipe(units.in(2), "steel"), system: { id: "odd-angles-fire", kind: "fire_protection_wet", name: "Fire protection (angle demo)" }, id: "oa-main", height: mm(300), points: [at(0, 10), at(30, 10)] });
    routes.connectInto(ctx, { id: "oa-join", from: outlets.map((o) => ({ elementId: o.id, port: "out" })), into: main.segment(1) });

    ctx.report("how each outlet turns", outlets.map((o, i) => ({
      outlet: o.what,
      elbows: ctx.model.ofKind("run_fitting").filter((f) => f.id.startsWith(`oa-join-${i + 1}`) && f.fittingType === "elbow").map((f) => `${Math.round(f.angleDeg ?? 90)}°`),
    })));
  },
});
