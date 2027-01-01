// SPDX-License-Identifier: Apache-2.0
/**
 * Connect a box from the side, above its top.
 *
 * A pipe runs higher than the equipment under it. A port up there needs
 * something to stand on: draw the nozzle or extension, then put the port on
 * its side with `connectorAt`, facing out. A port with nothing drawn to hold
 * it is refused when you route from it.
 *
 * The box and nozzle below are made up. Take a real product's from its
 * maker's drawing.
 *
 * Run it: `npm run example -- elevated-side-connector`.
 */
import { building, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

const { ft, mm } = units;
const TYPE = "example.nozzle-tank";

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Draw a nozzle on a box and pipe out of its side." });
    const level = building.level(ctx, { name: "Nozzle study", elevation: ft(480), buildingStory: false });
    const body = parts.part("Sample tank", { category: "mechanical_equipment", type: "Top nozzle" });
    body.box({ length: mm(600), width: mm(400), height: mm(500) });
    body.cylinder({ diameter: mm(100), height: mm(500) }, { x: mm(-200), base: mm(500) });
    body.connectorAt({ id: "out", label: "Out", domain: "pipe", systemKind: "chilled_water_supply", shape: "round", diameter: mm(80), at: [mm(-150), mm(0), mm(900)], facing: [1, 0, 0] });
    const checked = body.check();
    if (checked.warnings.length > 0) throw new Error(checked.warnings.join(" "));
    ctx.edit({ type: "save_part_types", label: "Sample tank with a nozzle", types: [{ typeId: TYPE, definition: checked.definition }] });
    const tank = equipment.place(ctx, { level, type: TYPE, at: { x: ft(6), y: ft(5) }, rotationDeg: 30, mark: "TK-1" });

    const port = parts.connectorAt(ctx, tank.id, "out");
    routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(mm(80), "steel"),
      system: { id: "study-nozzle", kind: "chilled_water_supply", name: "Chilled water (study)" },
      from: tank.connector("out"), points: [port.ahead(ft(8))],
    });
    ctx.report("Port height above the level", port.z);
    ctx.label("Piped out of a nozzle above a box");
  },
});
