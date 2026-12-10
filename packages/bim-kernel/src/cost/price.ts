import { addMoney, convert, money, multiplyMoney, unitCandidates, zeroMoney, type MoneyAmount, type UnitCode } from "@permitzip/bim-units";
import { activePackSet, modelPackSet, withPackSet } from "../packs/scope";
import type { ModelState } from "../types";
import { takeoffTotals, type TakeoffTotal } from "../qto/takeoff";
import type { CostBasis, CostBasisLevel, CostParty, CostProvenance, CostRate, CostRateBreakdown, Money } from "../qto/types";
import { costSourceFor, type ReaderCostSources, type ReaderParty } from "./sources";
import { checkRateBreakdown, type RateBreakdownGap } from "./rate-breakdown";

/** Extended cost-component breakdown computed for a line or entire takeoff when rates supply breakdowns. */
export interface PricedBreakdownTotals {
  readonly material: Money;
  readonly labor: Money;
  readonly laborHours: number;
  readonly crews?: readonly string[];
  readonly equipment: Money;
  readonly subcontract: Money;
  readonly indirects: Money;
  readonly markup: Money;
}

export interface PricedLine {
  /** The takeoff line it priced (`TakeoffTotal.key`). */
  readonly takeoffKey: string;
  readonly system: string;
  readonly code: string;
  readonly stageId: string | null;
  readonly typeId: string | null;
  readonly measure: string;
  /** In the rate's `per` unit. */
  readonly quantity: number;
  readonly per: string;
  /** What the quantity is measured from, in words, and how many elements it adds. */
  readonly quantityFrom: { readonly from: string; readonly elementCount: number };
  readonly unitRate: Money;
  readonly amount: Money;
  /** Present when the matched rate carries Material/Labor/Equipment/Subcontract/OH&P breakdown. */
  readonly breakdown?: PricedBreakdownTotals;
  readonly description?: string;
  readonly provenance: CostProvenance;
}

/** Completeness of a pricing run so callers never mistake `$0.00` for "nothing priced" or miss omitted scope. */
export type PricingCoverageStatus = "complete" | "partial" | "unpriced";

export interface PricingCoverage {
  readonly status: PricingCoverageStatus;
  readonly pricedCount: number;
  readonly unpricedCount: number;
}

export function pricingCoverage(pricedCount: number, unpricedCount: number): PricingCoverage {
  const status: PricingCoverageStatus = unpricedCount === 0 ? "complete" : pricedCount === 0 ? "unpriced" : "partial";
  return { status, pricedCount, unpricedCount };
}

/** A takeoff line no rate in the source priced, named so a person sees what is missing. */
export interface UnpricedLine {
  readonly takeoffKey: string;
  readonly groupLabel: string;
  readonly measure: string;
  readonly reason: string;
  readonly system?: string;
  readonly code?: string;
  readonly stageId?: string | null;
  readonly typeId?: string | null;
  readonly elementCount?: number;
}

export interface DerivedTotalProvenance extends CostProvenance {
  /** The priced lines it adds (`PricedLine.takeoffKey`). */
  readonly lines: readonly string[];
}

/**
 * A code (and stage) in one of the source's code systems that the source has
 * no rate for at all. Shown as "no price", never as zero, and never added to
 * the total.
 */
export interface NoRateLine {
  readonly system: string;
  readonly code: string;
  readonly stageId: string | null;
  readonly groupLabel: string;
  readonly elementCount: number;
}

export interface PricedTakeoff {
  readonly source: { readonly id: string; readonly party: CostParty; readonly basis: CostBasis; readonly basisLevel?: CostBasisLevel; readonly currency: string; readonly effectiveDate: string };
  readonly lines: readonly PricedLine[];
  readonly unpriced: readonly UnpricedLine[];
  /** Codes the model measures that the source has no rate for (one per code and stage). */
  readonly noRate: readonly NoRateLine[];
  readonly total: Money;
  /** Whether every classified takeoff group was priced, only some were priced, or none matched. */
  readonly coverage: PricingCoverage;
  /** Present when at least one priced line carries a structured Material/Labor/Equipment/OH&P breakdown. */
  readonly breakdownTotals?: PricedBreakdownTotals;
  /**
   * Rates that priced a line here whose breakdown doesn't add up to their unit rate (beyond rounding).
   * Present only when there is one. The amounts still use the unit rate; this says the breakdown shown beside them is off.
   */
  readonly breakdownGaps?: readonly RateBreakdownGap[];
  readonly totalProvenance: DerivedTotalProvenance;
}

export interface PriceTakeoffOptions {
  /** Sources held only in the reader's process (see `ReaderCostSources`). */
  readonly sources?: ReaderCostSources;
}

function specificity(rate: CostRate): number {
  return (rate.stageId !== undefined ? 2 : 0) + (rate.typeId !== undefined ? 1 : 0);
}

function rateMatches(rate: CostRate, line: TakeoffTotal): boolean {
  const c = line.group.classification;
  if (!c || c.system !== rate.classification.system || c.code !== rate.classification.code) return false;
  if (rate.measure !== line.measure.key) return false;
  if (rate.stageId !== undefined && rate.stageId !== line.stageId) return false;
  if (rate.typeId !== undefined && rate.typeId !== line.typeId) return false;
  return true;
}

function asUnit(code: string): UnitCode | null {
  return unitCandidates(code).find((c) => c === code) ?? null;
}

function moneyOf(m: Money): MoneyAmount {
  return money(m.minor, m.currency);
}

function rateKey(rate: CostRate): string {
  return `${rate.classification.system}\u0000${rate.classification.code}\u0000${rate.measure}`;
}

function priceBreakdown(breakdown: CostRateBreakdown, quantity: number, currency: string): PricedBreakdownTotals {
  const mat = breakdown.material ? multiplyMoney(moneyOf(breakdown.material), quantity) : zeroMoney(currency);
  const laborHours = breakdown.labor ? breakdown.labor.hoursPerUnit * quantity : 0;
  const lab = breakdown.labor ? multiplyMoney(moneyOf(breakdown.labor.ratePerHour), laborHours) : zeroMoney(currency);
  const eq = breakdown.equipment ? multiplyMoney(moneyOf(breakdown.equipment), quantity) : zeroMoney(currency);
  const sub = breakdown.subcontract ? multiplyMoney(moneyOf(breakdown.subcontract), quantity) : zeroMoney(currency);
  const direct = addMoney(addMoney(mat, lab), addMoney(eq, sub));
  const indirects = breakdown.indirectPct ? multiplyMoney(direct, breakdown.indirectPct / 100) : zeroMoney(currency);
  const subtotal = addMoney(direct, indirects);
  const markup = breakdown.markupPct ? multiplyMoney(subtotal, breakdown.markupPct / 100) : zeroMoney(currency);
  return {
    material: { minor: mat.minor, currency: mat.currency },
    labor: { minor: lab.minor, currency: lab.currency },
    laborHours: Math.round(laborHours * 100) / 100,
    ...(breakdown.labor?.crew ? { crews: [breakdown.labor.crew] } : {}),
    equipment: { minor: eq.minor, currency: eq.currency },
    subcontract: { minor: sub.minor, currency: sub.currency },
    indirects: { minor: indirects.minor, currency: indirects.currency },
    markup: { minor: markup.minor, currency: markup.currency },
  };
}

function sumBreakdowns(lines: readonly PricedLine[], currency: string): PricedBreakdownTotals | undefined {
  const withBd = lines.filter((l) => l.breakdown !== undefined);
  if (withBd.length === 0) return undefined;
  let mat = zeroMoney(currency);
  let lab = zeroMoney(currency);
  let eq = zeroMoney(currency);
  let sub = zeroMoney(currency);
  let ind = zeroMoney(currency);
  let mk = zeroMoney(currency);
  let laborHours = 0;
  const crews = new Set<string>();
  for (const l of withBd) {
    const b = l.breakdown!;
    mat = addMoney(mat, moneyOf(b.material));
    lab = addMoney(lab, moneyOf(b.labor));
    eq = addMoney(eq, moneyOf(b.equipment));
    sub = addMoney(sub, moneyOf(b.subcontract));
    ind = addMoney(ind, moneyOf(b.indirects));
    mk = addMoney(mk, moneyOf(b.markup));
    laborHours += b.laborHours;
    for (const c of b.crews ?? []) crews.add(c);
  }
  return {
    material: { minor: mat.minor, currency: mat.currency },
    labor: { minor: lab.minor, currency: lab.currency },
    laborHours: Math.round(laborHours * 100) / 100,
    ...(crews.size > 0 ? { crews: [...crews].sort() } : {}),
    equipment: { minor: eq.minor, currency: eq.currency },
    subcontract: { minor: sub.minor, currency: sub.currency },
    indirects: { minor: ind.minor, currency: ind.currency },
    markup: { minor: mk.minor, currency: mk.currency },
  };
}

function readableMeasure(key: string): string {
  return key.replace(/^qto\./, "").replace(/_/g, " ");
}

function unpricedReasonForGroup(
  code: string,
  group: readonly TakeoffTotal[],
  codeRates: readonly CostRate[],
  elementCount: number,
): string {
  const elemPhrase = elementCount === 1 ? "this element" : `these ${elementCount} elements`;
  const haveVerb = elementCount === 1 ? "has" : "have";
  const areVerb = elementCount === 1 ? "is" : "are";
  const availableMeasures = new Set(group.map((l) => l.measure.key));
  const rep = group[0]!;
  const measureMatches = codeRates.filter((r) => availableMeasures.has(r.measure));
  if (measureMatches.length === 0) {
    const expected = [...new Set(codeRates.map((r) => readableMeasure(r.measure)))].sort();
    const joined = expected.join(" or ");
    return `The book's ${code} rate is by ${joined}; ${elemPhrase} ${haveVerb} no ${joined}`;
  }
  const stageMatches = measureMatches.filter((r) => r.stageId === undefined || r.stageId === rep.stageId);
  if (stageMatches.length === 0) {
    const expectedStages = [...new Set(measureMatches.map((r) => r.stageId).filter((s): s is string => s !== undefined))].sort();
    const actualStage = rep.stageId ? `${areVerb} in stage ${rep.stageId}` : `${haveVerb} no stage`;
    return `The book only rates ${code} for stage ${expectedStages.join(", ")}; ${elemPhrase} ${actualStage}`;
  }
  const typeMatches = stageMatches.filter((r) => r.typeId === undefined || r.typeId === rep.typeId);
  if (typeMatches.length === 0) {
    const expectedTypes = [...new Set(stageMatches.map((r) => r.typeId).filter((t): t is string => t !== undefined))].sort();
    const actualType = rep.typeId ? `${areVerb} type ${rep.typeId}` : `${haveVerb} no type`;
    return `The book only rates ${code} for type ${expectedTypes.join(", ")}; ${elemPhrase} ${actualType}`;
  }
  return `No rate for ${code} in this book fits ${elemPhrase}`;
}

/** Price the model's takeoff with source `sourceId`, as `reader` (who must be allowed to read it). */
export function priceTakeoff(model: ModelState, sourceId: string, reader: ReaderParty, options: PriceTakeoffOptions = {}): PricedTakeoff {
  return evaluatePriceTakeoff(model, sourceId, reader, options).priced;
}

/** Bid comparison reuses the classified takeoff totals across books priced against the same model. */
export function evaluatePriceTakeoff(
  model: ModelState,
  sourceId: string,
  reader: ReaderParty,
  options: PriceTakeoffOptions,
  takeoffBySystem?: Map<string, readonly TakeoffTotal[]>,
): { readonly priced: PricedTakeoff; readonly systems: ReadonlySet<string> } {
  return withPackSet(modelPackSet(model.modelId), () => {
    const set = activePackSet();
    const source = costSourceFor(set, sourceId, reader, options.sources ?? []);
    // The snapshot: one read of the party's rates; the rest of the call multiplies it.
    const rates: readonly CostRate[] = Object.freeze([...source.rates()]);
    const byKey = new Map<string, CostRate[]>();
    const ratesByCode = new Map<string, CostRate[]>();
    const systems = new Set<string>();
    const ratedCodes = new Set<string>();
    for (const r of rates) {
      if (r.unitRate.currency !== source.currency) throw new Error(`Price list ${source.id} is in ${source.currency} but a rate for ${r.classification.code} is in ${r.unitRate.currency}. Fix the rate in the list.`);
      systems.add(r.classification.system);
      const codeKey = `${r.classification.system}\u0000${r.classification.code}`;
      ratedCodes.add(codeKey);
      const byCode = ratesByCode.get(codeKey);
      if (byCode) byCode.push(r);
      else ratesByCode.set(codeKey, [r]);
      const k = rateKey(r);
      const list = byKey.get(k);
      if (list) list.push(r);
      else byKey.set(k, [r]);
    }
    const lines: PricedLine[] = [];
    const unpriced: UnpricedLine[] = [];
    /** Rates that priced a line, in the order they first did (checked once each for a breakdown gap). */
    const usedRates = new Set<CostRate>();
    const noRate = new Map<string, { system: string; code: string; stageId: string | null; groupLabel: string; elementCount: number }>();
    let total = zeroMoney(source.currency);
    for (const system of systems) {
      let totals = takeoffBySystem?.get(system);
      if (!totals) {
        totals = takeoffTotals(model.elements, { system });
        takeoffBySystem?.set(system, totals);
      }
      const ratedGroups = new Map<string, TakeoffTotal[]>();
      for (const line of totals) {
        const c = line.group.classification;
        if (!c) continue;
        const codeKey = `${c.system}\u0000${c.code}`;
        if (!ratedCodes.has(codeKey)) {
          const k = `${c.system}\u0000${c.code}\u0000${line.stageId ?? ""}`;
          const seen = noRate.get(k);
          // A code's lines repeat once per measure; its element count is the largest of them.
          if (!seen) noRate.set(k, { system: c.system, code: c.code, stageId: line.stageId, groupLabel: line.group.label, elementCount: line.elementCount });
          else if (line.elementCount > seen.elementCount) seen.elementCount = line.elementCount;
          continue;
        }
        const groupKey = `${codeKey}\u0000${line.stageId ?? ""}\u0000${line.typeId ?? ""}\u0000${line.sizeGroup ?? ""}`;
        const bucket = ratedGroups.get(groupKey);
        if (bucket) bucket.push(line);
        else ratedGroups.set(groupKey, [line]);
      }

      for (const group of ratedGroups.values()) {
        let pricedInGroup = 0;
        let reportedUnitError = false;
        for (const line of group) {
          const c = line.group.classification!;
          const candidates = (byKey.get(`${c.system}\u0000${c.code}\u0000${line.measure.key}`) ?? []).filter((r) => rateMatches(r, line));
          if (candidates.length === 0) continue;
          const rate = candidates.reduce((best, r) => (specificity(r) > specificity(best) ? r : best));
          const from = asUnit(line.measure.unit);
          const per = asUnit(rate.per);
          if (!from || !per) {
            reportedUnitError = true;
            unpriced.push({
              takeoffKey: line.key,
              groupLabel: line.group.label,
              measure: line.measure.key,
              reason: `The rate is per "${rate.per}", which can't be compared with the quantity's ${line.measure.unit}`,
              system: c.system,
              code: c.code,
              stageId: line.stageId,
              typeId: line.typeId,
              elementCount: line.elementCount,
            });
            continue;
          }
          let quantity: number;
          try {
            quantity = convert(line.value, from, per);
          } catch (err) {
            console.error("[cost] a rate's unit doesn't convert from the quantity's", { sourceId, measure: line.measure.key, per: rate.per, err });
            reportedUnitError = true;
            unpriced.push({
              takeoffKey: line.key,
              groupLabel: line.group.label,
              measure: line.measure.key,
              reason: `The rate is per ${rate.per}, which isn't a ${line.measure.kind}`,
              system: c.system,
              code: c.code,
              stageId: line.stageId,
              typeId: line.typeId,
              elementCount: line.elementCount,
            });
            continue;
          }
          const breakdown = rate.breakdown ? priceBreakdown(rate.breakdown, quantity, source.currency) : undefined;
          usedRates.add(rate);
          const amount = multiplyMoney(moneyOf(rate.unitRate), quantity);
          total = addMoney(total, amount);
          pricedInGroup += 1;
          lines.push({
            takeoffKey: line.key,
            system: c.system,
            code: c.code,
            stageId: line.stageId,
            typeId: line.typeId,
            measure: line.measure.key,
            quantity,
            per: rate.per,
            quantityFrom: { from: line.measure.from, elementCount: line.elementCount },
            unitRate: { minor: rate.unitRate.minor, currency: rate.unitRate.currency },
            amount: { minor: amount.minor, currency: amount.currency },
            ...(breakdown ? { breakdown } : {}),
            ...(rate.description ? { description: rate.description } : {}),
            provenance: rate.provenance,
          });
        }
        if (pricedInGroup === 0 && !reportedUnitError) {
          const rep = group.find((l) => l.measure.key === "qto.count") ?? group[0]!;
          const c = rep.group.classification!;
          const elementCount = group.reduce((max, l) => (l.elementCount > max ? l.elementCount : max), 0);
          const codeRates = ratesByCode.get(`${c.system}\u0000${c.code}`) ?? [];
          unpriced.push({
            takeoffKey: rep.key,
            groupLabel: rep.group.label,
            measure: rep.measure.key,
            reason: unpricedReasonForGroup(c.code, group, codeRates, elementCount),
            system: c.system,
            code: c.code,
            stageId: rep.stageId,
            typeId: rep.typeId,
            elementCount,
          });
        }
      }
    }
    lines.sort((a, b) => a.code.localeCompare(b.code) || (a.stageId ?? "").localeCompare(b.stageId ?? "") || a.measure.localeCompare(b.measure));
    unpriced.sort((a, b) => (a.code ?? a.groupLabel).localeCompare(b.code ?? b.groupLabel) || (a.stageId ?? "").localeCompare(b.stageId ?? "") || a.takeoffKey.localeCompare(b.takeoffKey));
    const breakdownTotals = sumBreakdowns(lines, source.currency);
    const breakdownGaps = [...usedRates].map((r) => checkRateBreakdown(r)).filter((g): g is RateBreakdownGap => g !== null);
    const noRateSorted = [...noRate.values()]
      .map((l) => ({ system: l.system, code: l.code, stageId: l.stageId, groupLabel: l.groupLabel, elementCount: l.elementCount }))
      .sort((a, b) => a.code.localeCompare(b.code) || (a.stageId ?? "").localeCompare(b.stageId ?? ""));
    const priced: PricedTakeoff = {
      source: {
        id: source.id,
        party: source.party,
        basis: source.basis,
        ...(source.basisLevel ? { basisLevel: source.basisLevel } : {}),
        currency: source.currency,
        effectiveDate: source.effectiveDate,
      },
      lines,
      unpriced,
      noRate: noRateSorted,
      total: { minor: total.minor, currency: total.currency },
      coverage: pricingCoverage(lines.length, unpriced.length + noRateSorted.length),
      ...(breakdownTotals ? { breakdownTotals } : {}),
      ...(breakdownGaps.length > 0 ? { breakdownGaps } : {}),
      totalProvenance: { ownedBy: { party: source.party.id }, source: source.id, date: source.effectiveDate, lines: lines.map((l) => l.takeoffKey) },
    };
    return { priced, systems };
  });
}
