import { addMoney, convert, money, multiplyMoney, unitCandidates, zeroMoney, type UnitCode } from "@permitzip/bim-units";
import { pricingCoverage, type PricingCoverage } from "../cost/price";
import { costSourceFor, type ReaderCostSources, type ReaderParty } from "../cost/sources";
import type { QuantityDelta } from "../graph/types";
import type { PackSet } from "../packs/set";
import { SIZE_GROUP_SEPARATOR } from "./size-group";
import type { CostBasis, CostParty, CostRate, Money } from "./types";

/**
 * A quantity change priced with one party's own price list, in the reader's
 * process (round 8b, lane O): "+42 ft of TEST-0100 at that company's rate".
 * Two companies price the same change privately; neither sees the other's
 * rates, and nothing is stored. Only rows grouped by a classification code
 * (`code:<system>:<code>`) can meet a rate. A sized run's row
 * (`code:<system>:<code>|<size>`) meets its code's rate, as `priceTakeoff`
 * prices it: lists have no size-scoped rates. A rate scoped to one stage or
 * type doesn't apply to a change summed across them, so only a list's
 * general rate for the code and measure is used. A code with no rate says
 * so, never $0.
 */

export interface PricedDeltaLine {
  readonly group: string;
  readonly measure: string;
  readonly label: string;
  /** The change in the rate's unit (negative: less). */
  readonly quantity: number;
  readonly per: string;
  readonly unitRate: Money;
  readonly amount: Money;
}

export interface PricedDelta {
  readonly source: { readonly id: string; readonly party: CostParty; readonly basis: CostBasis; readonly currency: string; readonly effectiveDate: string };
  readonly lines: readonly PricedDeltaLine[];
  /** Rows with no general rate in this list (or not grouped by a code), by label. */
  readonly noRate: readonly { readonly group: string; readonly label: string }[];
  readonly total: Money;
  /** Whether every delta was priced, only some were priced, or none had a rate. */
  readonly coverage: PricingCoverage;
}

function parseCodeGroup(group: string): { readonly system: string; readonly code: string } | null {
  if (!group.startsWith("code:")) return null;
  const rest = group.slice("code:".length);
  const at = rest.lastIndexOf(":");
  if (at <= 0 || at === rest.length - 1) return null;
  return { system: rest.slice(0, at), code: rest.slice(at + 1) };
}

/**
 * The general rate for a row's code and measure. A row that carries its
 * classification is priced by that code alone: its size is not part of the
 * code, so code `A|B` never borrows `A`'s rate, and code `A` sized `B` uses
 * `A`'s. A row stored without the classification (before the field existed)
 * is parsed from its group key: the whole group is tried first, then each
 * prefix before a size separator, longest first, because the key can't tell
 * code `A|B` from code `A` sized `B`.
 */
function rateForRow(general: ReadonlyMap<string, CostRate>, row: QuantityDelta): CostRate | undefined {
  const lookup = (system: string, code: string) => general.get(`${system}\u0000${code}\u0000${row.measure}`);
  if (row.classification) return lookup(row.classification.system, row.classification.code);
  for (let end = row.group.length; end > 0; end = row.group.lastIndexOf(SIZE_GROUP_SEPARATOR, end - 1)) {
    const code = parseCodeGroup(row.group.slice(0, end));
    const rate = code ? lookup(code.system, code.code) : undefined;
    if (rate) return rate;
  }
  return undefined;
}

function asUnit(code: string): UnitCode | null {
  return unitCandidates(code).find((c) => c === code) ?? null;
}

/** Price `deltas` with source `sourceId`, as `reader` (who must be allowed to read it). */
export function priceQuantityDeltas(deltas: readonly QuantityDelta[], set: PackSet, sourceId: string, reader: ReaderParty, extra: ReaderCostSources = []): PricedDelta {
  const source = costSourceFor(set, sourceId, reader, extra);
  const general = new Map<string, CostRate>();
  for (const r of source.rates()) {
    if (r.stageId !== undefined || r.typeId !== undefined) continue;
    if (r.unitRate.currency !== source.currency) throw new Error(`Price list ${source.id} is in ${source.currency} but a rate for ${r.classification.code} is in ${r.unitRate.currency}. Fix the rate in the list.`);
    general.set(`${r.classification.system}\u0000${r.classification.code}\u0000${r.measure}`, r);
  }
  const lines: PricedDeltaLine[] = [];
  const noRate: { group: string; label: string }[] = [];
  let total = zeroMoney(source.currency);
  for (const d of deltas) {
    const rate = rateForRow(general, d);
    const from = asUnit(d.unit);
    const per = rate ? asUnit(rate.per) : null;
    if (!rate || !from || !per) {
      noRate.push({ group: d.group, label: d.label });
      continue;
    }
    let quantity: number;
    try {
      quantity = convert(d.delta, from, per);
    } catch (err) {
      console.error("[cost] a rate's unit doesn't convert from the change's quantity; shown as no price", { sourceId, measure: d.measure, per: rate.per, err });
      noRate.push({ group: d.group, label: d.label });
      continue;
    }
    const amount = multiplyMoney(money(rate.unitRate.minor, rate.unitRate.currency), quantity);
    total = addMoney(total, amount);
    lines.push({ group: d.group, measure: d.measure, label: d.label, quantity, per: rate.per, unitRate: { minor: rate.unitRate.minor, currency: rate.unitRate.currency }, amount: { minor: amount.minor, currency: amount.currency } });
  }
  return {
    source: { id: source.id, party: source.party, basis: source.basis, currency: source.currency, effectiveDate: source.effectiveDate },
    lines,
    noRate,
    total: { minor: total.minor, currency: total.currency },
    coverage: pricingCoverage(lines.length, noRate.length),
  };
}
