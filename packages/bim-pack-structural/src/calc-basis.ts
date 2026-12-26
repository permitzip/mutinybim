// SPDX-License-Identifier: Apache-2.0
import type { CalcValue } from "./aci-concrete";

/** The basis of a load, moment or reaction worked out from what the engineer stated, where no code clause gives it. */
export const FROM_STATED_LOADS: CalcValue["cite"] = [{
  source: "method", code: "Elastic structural analysis", edition: null, clause: "equilibrium of the stated loads", detail: "from the loads, lengths and supports the engineer states",
  text: "Elastic structural analysis of the stated loads, lengths and supports",
}];

/** What a result that rests on several checks cites: each clause once, in the order checked. */
export const citeChecks = (checks: readonly { readonly clause: string }[], cite: (clause: string) => CalcValue["cite"]): CalcValue["cite"] =>
  [...new Set(checks.map((c) => c.clause))].flatMap(cite);

/** What a check's demand cites: a movement or a combined ratio is the clause's own, a load or moment comes from the stated loads. */
export const citeDemand = (unit: string, cited: CalcValue["cite"]): CalcValue["cite"] => ((unit === "in" || unit === "1") && cited.length ? cited : FROM_STATED_LOADS);
