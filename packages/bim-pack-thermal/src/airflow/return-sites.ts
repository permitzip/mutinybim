// SPDX-License-Identifier: Apache-2.0

export interface RankReturnSitesSpec {
  readonly caseIds: readonly string[];
  readonly maxImbalanceFraction: number;
  readonly minimumEffectiveness: number;
  readonly sites: readonly {
    readonly id: string; readonly xyzMm: readonly [number,number,number]; readonly blockers: readonly string[];
    readonly cases: Readonly<Record<string, {
      readonly runId: string; readonly supplyM3s: number; readonly supplyPpm: number; readonly occupiedPpm: number;
      readonly outlets: readonly { readonly flowM3s: number; readonly ppm: number }[];
    }>>;
  }[];
}
export interface RankReturnSitesResult {
  readonly proposal: string | null;
  readonly ranked: readonly { readonly id: string; readonly xyzMm: readonly [number,number,number]; readonly worst: number;
    readonly cases: readonly { readonly caseId: string; readonly runId: string; readonly returnPpm: number; readonly effectiveness: number }[] }[];
  readonly excluded: readonly { readonly id: string; readonly reasons: readonly string[] }[];
}

/** Steady, constant-density tracer balance. Removal = (mixed outlet − supply)/(occupied − supply).
 * Include all outlets. The comparison assumes identical source and supply conditions per case. */
export function rankReturnSites(spec: RankReturnSitesSpec): RankReturnSitesResult {
  const { caseIds, sites, minimumEffectiveness, maxImbalanceFraction } = spec;
  function unique(ids: readonly string[], limit: number) {
    return ids.length && ids.length <= limit && ids.every(id => id.trim()) && new Set(ids).size === ids.length;
  }
  if (!unique(caseIds, 32) || !unique(sites.map(s => s.id), 128) || !Number.isFinite(minimumEffectiveness) || minimumEffectiveness < 0 ||
      !Number.isFinite(maxImbalanceFraction) || maxImbalanceFraction < 0 || maxImbalanceFraction >= 1) throw Error("Check limits, 1–32 distinct cases and 1–128 distinct sites.");
  const ranked: RankReturnSitesResult["ranked"][number][] = [];
  const excluded: RankReturnSitesResult["excluded"][number][] = [];
  const references = new Map<string, string>();
  const ppm = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1e6;
  const flow = (v: number) => Number.isFinite(v) && v > 0 && v <= 1e6;
  for (const site of sites) {
    const reasons = [...site.blockers];
    if (site.xyzMm.length !== 3 || !site.xyzMm.every(Number.isFinite)) reasons.push("Check grille coordinates.");
    const cases = caseIds.flatMap(caseId => {
      const c = site.cases[caseId];
      if (!Object.hasOwn(site.cases, caseId) || !c?.runId?.trim() || !flow(c.supplyM3s) || !ppm(c.supplyPpm) || !ppm(c.occupiedPpm) ||
          c.occupiedPpm <= c.supplyPpm || !c.outlets.length || c.outlets.length > 64 || c.outlets.some(o => !flow(o.flowM3s) || !ppm(o.ppm))) {
        reasons.push("Check tracer inputs for " + caseId);
        return [];
      }
      const total = c.outlets.reduce((sum,o) => sum + o.flowM3s, 0);
      if (Math.abs(total - c.supplyM3s) / c.supplyM3s > maxImbalanceFraction) reasons.push("Flow imbalance in " + caseId);
      const returnPpm = c.outlets.reduce((sum,o) => sum + o.ppm * (o.flowM3s / total), 0);
      const effectiveness = (returnPpm - c.supplyPpm) / (c.occupiedPpm - c.supplyPpm);
      if (!Number.isFinite(effectiveness) || effectiveness < minimumEffectiveness) reasons.push("Insufficient removal in " + caseId);
      return [{ caseId, runId: c.runId, returnPpm, effectiveness }];
    });
    if (reasons.length) { excluded.push({ id: site.id, reasons }); continue; }
    for (const { caseId } of cases) {
      const c = site.cases[caseId];
      if (!c) throw Error("Missing case " + caseId);
      const signature = JSON.stringify([c.supplyPpm, c.supplyM3s]);
      if (references.has(caseId) && references.get(caseId) !== signature) throw Error("Match supply conditions for " + caseId);
      references.set(caseId, signature);
    }
    ranked.push({ id: site.id, xyzMm: site.xyzMm, cases, worst: Math.min(...cases.map(c => c.effectiveness)) });
  }
  ranked.sort((a,b) => b.worst - a.worst || a.id.localeCompare(b.id));
  return { proposal: ranked[0]?.id ?? null, ranked, excluded };
}
