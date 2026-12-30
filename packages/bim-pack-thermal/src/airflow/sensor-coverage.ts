// SPDX-License-Identifier: Apache-2.0

export interface PlanSensorCoverageSpec {
  readonly maxPpmError: number;
  readonly maxRhPointError: number;
  readonly runIds: readonly string[];
  /** One [CO2 ppm, relative humidity percent] pair per run, in run order. */
  readonly targets: readonly { readonly id: string; readonly samples: readonly (readonly [number,number])[] }[];
  readonly sites: readonly { readonly id: string; readonly xyzMm: readonly [number,number,number]; readonly blockers: readonly string[];
    readonly samples: readonly (readonly [number,number])[] }[];
}
export interface PlanSensorCoverageResult {
  readonly proposal: readonly string[] | null;
  readonly uncovered: readonly string[];
  readonly coverage: readonly { readonly id: string; readonly targets: readonly string[] }[];
  readonly excluded: readonly { readonly id: string; readonly reasons: readonly string[] }[];
}

/** Exact set cover. Each target must have a fixed representative over the entire time series.
 * Enumerate at most 4095 nonempty subsets. The sorted site ID order breaks ties. */
export function planSensorCoverage(spec: PlanSensorCoverageSpec): PlanSensorCoverageResult {
  const { maxPpmError, maxRhPointError, sites, targets, runIds } = spec;
  const distinct = (ids: readonly string[], n: number) => ids.length && ids.length <= n && ids.every(id => id.trim()) && new Set(ids).size === ids.length;
  const valid = (samples: readonly (readonly [number,number])[]) => samples.length === runIds.length && samples.every(([ppm,rh]) =>
    Number.isFinite(ppm) && ppm >= 0 && ppm <= 1e6 && Number.isFinite(rh) && rh >= 0 && rh <= 100);
  if (!distinct(runIds, 48) || !distinct(sites.map(s => s.id),12) || !distinct(targets.map(t => t.id),128) ||
      targets.some(t => !valid(t.samples)) || ![maxPpmError,maxRhPointError].every(v => Number.isFinite(v) && v >= 0)) {
    throw Error("Check tolerances, 1–12 sites, 1–128 occupied targets and one valid sample per run (1–48).");
  }
  const excluded: PlanSensorCoverageResult["excluded"][number][] = [];
  const coverage = [...sites].sort((a,b) => a.id.localeCompare(b.id)).flatMap(site => {
    const reasons = [...site.blockers];
    if (!valid(site.samples)) reasons.push("Check sensor samples.");
    if (site.xyzMm.length !== 3 || !site.xyzMm.every(Number.isFinite)) reasons.push("Check mounting coordinates.");
    if (reasons.length) { excluded.push({ id: site.id, reasons }); return []; }
    const matches = targets.filter(t => t.samples.every(([ppm,rh],i) => {
      const sample = site.samples[i];
      if (!sample) return false;
      return Math.abs(sample[0] - ppm) <= maxPpmError && Math.abs(sample[1] - rh) <= maxRhPointError;
    }));
    return [{ id: site.id, targets: matches.map(t => t.id) }];
  });
  const uncovered = targets.map(t => t.id).filter(id => !coverage.some(s => s.targets.includes(id)));
  let proposal: string[] | null = null;
  if (!uncovered.length) {
    for (let mask = 1; mask < 2 ** coverage.length; mask++) {
      const subset = coverage.filter((_,i) => mask & (1 << i));
      if (proposal && subset.length >= proposal.length) continue;
      if (new Set(subset.flatMap(s => s.targets)).size === targets.length) proposal = subset.map(s => s.id);
    }
  }
  return { proposal, uncovered, excluded, coverage };
}
