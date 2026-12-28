// SPDX-License-Identifier: Apache-2.0
/**
 * Lay out the structural drawing set in its reading order: general notes, a
 * structure-only 3D view, a plan of each level with structure, elevations,
 * foundation details, masonry and cold-formed steel, then steel from the base
 * plates up. A sheet whose number is taken keeps its saved number and title.
 *
 * The building here is synthetic. Elevation and detail sheets start empty.
 *
 * Run it: `npm run example -- structural-sheet-set`.
 */
import { building, defineScript, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const ground = building.level(ctx, { name: "Sheet set foundation", elevation: units.ft(0) });
    const roof = building.level(ctx, { name: "Sheet set roof", elevation: units.ft(14) });
    building.footing(ctx, { level: ground, at: { x: units.ft(0), y: units.ft(0) }, width: units.ft(5), depth: units.ft(5), thickness: units.in(18), mark: "F1" });
    building.column(ctx, { level: ground, at: { x: units.ft(0), y: units.ft(0) }, section: "W10X33", height: units.ft(14) });
    building.beam(ctx, { level: roof, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) }, section: "W12X26", mark: "B1" });

    const set = structural.sheetSet(ctx, { levels: [ground, roof], materials: ["cmu", "cfs", "steel"] });
    ctx.report("Structural sheet set", set.sheets.map((s) => `${s.number} ${s.name}${s.created ? "" : " (already there)"}`));
    ctx.label("Lay out the structural sheet set");
  },
});
