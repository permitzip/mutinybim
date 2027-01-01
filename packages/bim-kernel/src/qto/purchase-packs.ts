// SPDX-License-Identifier: Apache-2.0
import type { BillOfMaterials, BillOfMaterialsRow } from "./bill-of-materials";

/** One pack size per counted part type. Spares and usable stock are in pieces. */
export interface PurchasePack {
  readonly typeId: string;
  readonly perPack: number;
  readonly source: string;
  readonly spares?: number;
  readonly onHand?: number;
}

export interface PurchasePacksSpec {
  readonly products: readonly PurchasePack[];
}

export interface PurchasePackRow extends Required<PurchasePack> {
  readonly label: string;
  readonly product: string;
  readonly selectionState: BillOfMaterialsRow["selectionState"];
  readonly partIds: readonly string[];
  readonly placed: number;
  /** Pieces still needed, after adding requested spares and using stock. */
  readonly shortfall: number;
  readonly packs: number;
  readonly ordered: number;
  /** Pieces bought beyond the shortfall. Excludes requested spares and any unused stock. */
  readonly overage: number;
}

export interface PurchasePackTakeoff {
  readonly rows: readonly PurchasePackRow[];
  /** Bill types without a pack size. */
  readonly unordered: readonly string[];
  /** Pack sizes with no matching bill row. No spare-only orders. */
  readonly unused: readonly string[];
}

function pieces(n: number, field: string, typeId: string, minimum = 0): number {
  if (!Number.isSafeInteger(n) || n < minimum) throw new Error(`${typeId}: ${field} must be a safe whole number of ${minimum} or more.`);
  return n;
}

/** Apply the caller's stock and pack sizes to the same new-work counts the bill prints. */
export function purchasePacks(bill: BillOfMaterials, spec: PurchasePacksSpec): PurchasePackTakeoff {
  if (!Array.isArray(spec?.products as unknown) || !spec.products.length) throw new Error("Give at least one product with typeId, perPack and source.");
  const products = new Map<string, Required<PurchasePack>>();
  for (const item of spec.products) {
    if (typeof item?.typeId !== "string" || !item.typeId.trim()) throw new Error("Give each product its part typeId.");
    const { typeId, source, perPack, spares = 0, onHand = 0 } = item;
    if (products.has(typeId)) throw new Error(`${typeId}: give only one pack size and stock count per type.`);
    if (typeof source !== "string" || !source.trim()) throw new Error(`${typeId}: give the source for this pack size.`);
    pieces(perPack, "perPack", typeId, 1);
    pieces(spares, "spares", typeId);
    pieces(onHand, "onHand", typeId);
    products.set(typeId, { typeId, source: source.trim(), perPack, spares, onHand });
  }
  const rows: PurchasePackRow[] = [];
  const unordered: string[] = [];
  for (const { typeId, measure, quantity, label, product, selectionState, partIds } of bill.rows) {
    const pack = products.get(typeId);
    if (!pack) {
      unordered.push(typeId);
      continue;
    }
    if (measure.key !== "qto.count" || measure.unit !== "ea") throw new Error(`${label}: purchase packs need pieces, but this type measures ${measure.label} (${measure.unit}).`);
    const placed = pieces(quantity, "placed count", typeId);
    const demand = pieces(placed + pack.spares, "count with spares", typeId);
    const shortfall = Math.max(0, demand - pack.onHand);
    const packs = Math.ceil(shortfall / pack.perPack);
    const ordered = pieces(packs * pack.perPack, "ordered count", typeId);
    rows.push({ ...pack, label, product, selectionState, partIds, placed, shortfall, packs, ordered, overage: ordered - shortfall });
    products.delete(typeId);
  }
  return { rows, unordered, unused: [...products.keys()] };
}
