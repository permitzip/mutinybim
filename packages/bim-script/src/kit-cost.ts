// SPDX-License-Identifier: Apache-2.0
import {
  auditPricingIntegrity,
  capturePricingBaseline,
  compareCostSources,
  convertPinnedAmount,
  costReportDigest,
  pricedTakeoffToCostReport,
  priceQuantityDeltas,
  priceTakeoff,
  reconcileCostReports,
  takeoffTotals,
} from "@permitzip/bim-kernel";

export type {
  AuditPricingIntegrityOptions,
  BidLevelingComparison,
  BidLevelingLine,
  BidLevelingSourceColumn,
  CompareCostSourcesOptions,
  CostBasisLevel,
  CostComparisonStatus,
  CostLineComparison,
  CostRate,
  CostRateBreakdown,
  CostReconciliation,
  CostReport,
  CostReportLine,
  CostReportScope,
  CostRollup,
  CostSourceDef,
  LaborRateComponent,
  PinnedCostReport,
  PinnedCurrencyRate,
  PinnedCurrencyView,
  PricedBreakdownTotals,
  PricedDelta,
  PricedDeltaLine,
  PricedTakeoff,
  PricedTakeoffLineMapping,
  PricedTakeoffReportInput,
  PricingBaseline,
  PricingChangeKind,
  PricingIntegrityAudit,
  PricingIntegrityFinding,
  TakeoffTotal,
} from "@permitzip/bim-kernel";
export type { MoneyAmount } from "@permitzip/bim-units";

/**
 * Unified 5D cost & bid-integrity kit for scripts and agents:
 * - `takeoff`: native QTO rollups (quantities only; never writes money into the model)
 * - `price`: live in-memory pricing with a party's private `CostSourceDef` (supports Material/Labor/Equipment/OH&P breakdowns)
 * - `priceDelta`: private pricing of revision-to-revision quantity changes (change orders)
 * - `compareBids`: hot-swap & level multiple contractor bids / engineer estimates, flagging scope exclusions
 * - `captureBaseline` & `auditIntegrity`: estimator-owned pricing integrity lint + 3D/2D visual diff IDs
 * - `convertCurrency`: pinned FX view preserving the approved native amount
 * - `fromPricedTakeoff`, `reportDigest`, `reconcile`: bridge live priced QTO into budget vs. estimate reconciliation
 */
export const cost = {
  takeoff: takeoffTotals,
  price: priceTakeoff,
  priceDelta: priceQuantityDeltas,
  compareBids: compareCostSources,
  captureBaseline: capturePricingBaseline,
  auditIntegrity: auditPricingIntegrity,
  convertCurrency: convertPinnedAmount,
  fromPricedTakeoff: pricedTakeoffToCostReport,
  reportDigest: costReportDigest,
  reconcile: reconcileCostReports,
};
