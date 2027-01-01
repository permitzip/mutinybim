// SPDX-License-Identifier: Apache-2.0
/**
 * Run with npm run example -- conduit-hangers
 * Hangs a small and a large conduit on the library strut picked for each, then a third on a strut of
 * this script's own. Strut and rod capacity, spacing and anchors aren't checked: they are the engineer's.
 */
import { building, defineScript, parts, routes, units } from "@permitzip/bim-script";

const { ft } = units;
const inch = units.in;

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Hang conduit from the slab above on the library strut that fits it, and on a strut drawn in the script." });
    // Away from anything else, so it also runs on a model that already has a building.
    const p = (x: number, y: number) => ({ x: ft(2400 + x), y: ft(-900 + y) });
    const level = building.level(ctx, { name: "Conduit hanger study", elevation: ft(480), buildingStory: false });
    const above = building.level(ctx, { name: "Conduit hanger study, slab above", elevation: ft(492), buildingStory: false });
    building.floor(ctx, { level: above, points: [p(-4, -4), p(34, -4), p(34, 14), p(-4, 14)], thickness: inch(8) });
    const conduit = (y: number, size: number, conduitType: "emt" | "rmc") =>
      routes.along(ctx, { level, domain: "conduit", size: routes.conduit(inch(size), conduitType), system: { id: "study-feeders", kind: "power", name: "Feeders (study)" }, height: ft(9), points: [p(0, y), p(30, y)] }).segment(1);

    // No type named: the one-rod strut, or a trapeze once the conduit would reach that rod.
    const picked = [conduit(0, 2, "emt"), conduit(4, 5, "rmc")].map((segment) => routes.placeHanger(ctx, { segment, at: ft(5), rods: "to_structure" }));

    // A strut of your own lies along x, its top at z 0 under the run. Its rods are upright, as long as rod_length.
    const strut = parts.part("Conduit rack strut", { type: "30 in.", category: "pipe_accessory", description: "Study strut. Not a product." });
    strut.instanceParam("rod_length", { label: "Rod length", kind: "length", default: ft(2) });
    strut.box({ length: inch(30), width: inch(1.625), height: inch(1.625) }, { base: inch(-1.625) });
    for (const x of [-13, 13]) strut.cylinder({ diameter: inch(0.5), height: { param: "rod_length" } }, { x: inch(x), base: inch(-2.5) });
    ctx.edit({ type: "save_part_types", types: [{ typeId: "study.conduit-rack-30", definition: strut.build() }] });
    const rack = routes.placeHanger(ctx, { segment: conduit(8, 3, "emt"), at: ft(5), type: "study.conduit-rack-30", rods: "to_structure" });

    ctx.report("Hangers", { picked: picked.map((h) => h.typeId), own: rack.typeId, rodsMm: [...picked, rack].map((h) => Math.round(h.rodLengthMm)) });
    ctx.label("Conduit on struts");
  },
});
