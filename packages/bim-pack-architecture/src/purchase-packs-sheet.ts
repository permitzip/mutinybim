// SPDX-License-Identifier: Apache-2.0
import { asElementId, billOfMaterials, purchasePacks, type ModelState } from "@permitzip/bim-kernel";
import type { CalcSheetBuildRequest, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";

export const PURCHASE_PACKS_SHEET_ID = "architecture.purchase_packs";

/** One part type, project-wide. Rebuild from the bill when the block draws. */
export function purchasePacksSheetSpec(model: ModelState, request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const type = request.subjectId && model.elements[request.subjectId];
  if (!type || type.kind !== "part_type") return { refused: "Choose a counted part type for the pack calculation." };
  const options = request.options ?? {};
  const unknown = Object.keys(options).filter((key) => !["perPack", "source", "spares", "onHand"].includes(key));
  if (unknown.length) return { refused: `Unknown purchase pack option ${unknown.join(", ")}. Use perPack, source, spares and onHand.` };
  const { perPack, source, spares = 0, onHand = 0 } = options;
  if (typeof perPack !== "number" || typeof source !== "string" || typeof spares !== "number" || typeof onHand !== "number") {
    return { refused: "Give perPack, spares and onHand as piece counts and source as text." };
  }
  const bill = billOfMaterials(model.elements, { families: [type.definition.familyName] });
  let row;
  try {
    row = purchasePacks(bill, { products: [{ typeId: type.id, perPack, source, spares, onHand }] }).rows[0];
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
  const label = row?.label ?? `${type.definition.familyName}: ${type.definition.typeName}`;
  return {
    template: PURCHASE_PACKS_SHEET_ID,
    title: "Whole packs for new work",
    inputs: [
      { key: "placed", label: "Placed", unit: "1", bind: { from: "typed", value: row?.placed ?? 0 }, basis: label },
      { key: "packs", label: "Whole packs", unit: "1", bind: { from: "typed", value: row?.packs ?? 0 }, basis: row?.product ?? "No new work" },
    ],
    lookups: [], steps: [], checks: [],
    sections: [{
      title: "Project total in pieces",
      headers: ["Spares", "On hand", "Shortfall", "Per pack", "To buy", "Extra"],
      rows: [[spares, onHand, row?.shortfall ?? 0, perPack, row?.ordered ?? 0, row?.overage ?? 0].map(String)],
    }],
    citations: [
      { section: "Pack size", note: source.trim() },
      { section: "Method", note: "Add spares to new work, deduct stock and round up once. No new work means no order." },
    ],
    result: { key: "packs", label: "Packs to buy" },
    reads: [asElementId(type.id), ...(row?.partIds ?? []).map(asElementId), ...bill.existing.partIds.map(asElementId)],
  };
}

export const PURCHASE_PACKS_SHEET: CalcSheetTemplateRow = {
  id: PURCHASE_PACKS_SHEET_ID,
  label: "Whole packs for new work",
  discipline: "architecture",
  build: purchasePacksSheetSpec,
};
