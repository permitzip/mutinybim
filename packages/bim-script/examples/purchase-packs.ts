// SPDX-License-Identifier: Apache-2.0
/** A synthetic count exercise. The clip and pack size are examples only. */
import { building, cost, defineScript, documents, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "Q-401", maxLength: 20 } },
  run(ctx, params) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const typeId = ctx.id("clip");
    const clip = parts.part("Fixing clip", { category: "generic", type: "Example clip" });
    clip.box({ length: units.mm(40), width: units.mm(20), height: units.mm(4) });
    clip.param("manufacturer", { label: "Manufacturer", value: "Example Hardware" });
    clip.param("model_number", { label: "Model", value: "C-01" });
    ctx.edit({ type: "save_part_types", types: [{ typeId, definition: clip.build() }] });
    for (let i = 0; i < 9; i++) {
      equipment.place(ctx, { level, type: typeId, at: { x: units.mm(i * 100), y: units.mm(0) }, mark: "C-" + (i + 1) });
    }

    // Nine clips plus two spares less one in stock leaves ten to buy. Three boxes of four leave two extra.
    const options = { perPack: 4, source: "Example carton C-01", spares: 2, onHand: 1 };
    const order = cost.purchasePacks(ctx, { products: [{ typeId, ...options }] });
    ctx.report("Clips", order.rows);
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "CLIP QUANTITIES" });
    documents.placeCalcBlock(ctx, sheet, "architecture.purchase_packs", { x: units.mm(20), y: units.mm(20) }, {
      subjectId: typeId, title: "CLIPS FOR NEW WORK", options,
    });
    ctx.label("Whole packs for new work");
  },
});
