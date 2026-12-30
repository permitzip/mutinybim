// SPDX-License-Identifier: Apache-2.0

export interface RankThermostatsSpec {
  readonly maxBiasK: number;
  readonly cases: readonly { readonly id: string; readonly runId: string; readonly occupiedC: number; readonly weight: number }[];
  readonly sites: readonly {
    readonly id: string; readonly xyzMm: readonly [number,number,number];
    /** Surveyed access, sunlight, supply jet and host constraints. */
    readonly blockers: readonly string[];
    readonly readingsC: Readonly<Record<string, number>>;
  }[];
}
export interface RankThermostatsResult {
  readonly proposedSite: string | null;
  readonly ranked: readonly {
    readonly id: string; readonly xyzMm: readonly [number,number,number]; readonly worstK: number; readonly rmsK: number;
    readonly biases: readonly { readonly runId: string; readonly caseId: string; readonly biasK: number }[];
  }[];
  readonly excluded: readonly { readonly id: string; readonly reasons: readonly string[] }[];
}

/** Input positions are model-space millimetres. Temperatures are paired observations from the same case. */
export function rankThermostats(spec: RankThermostatsSpec): RankThermostatsResult {
  const { sites, cases, maxBiasK } = spec;
  const unique = (rows: readonly { readonly id: string }[]) => rows.every(r => r.id.trim()) && new Set(rows.map(r => r.id)).size === rows.length;
  if (!sites.length || sites.length > 128 || !cases.length || cases.length > 32 || !unique(sites) || !unique(cases) ||
      !Number.isFinite(maxBiasK) || maxBiasK < 0) throw Error("Give 1–32 distinct cases, 1–128 distinct sites and a non-negative bias limit.");
  const temperature = (v: number) => Number.isFinite(v) && v >= -273.15 && v < 1000;
  if (cases.some(c => !temperature(c.occupiedC) || !c.runId.trim() || !Number.isFinite(c.weight) || c.weight <= 0 || c.weight > 1e9)) {
    throw Error("Each case needs a source run, occupied temperature and positive weight.");
  }
  const total = cases.reduce((sum, c) => sum + c.weight, 0);
  const ranked: RankThermostatsResult["ranked"][number][] = [];
  const excluded: RankThermostatsResult["excluded"][number][] = [];
  for (const site of sites) {
    const reasons = [...site.blockers];
    if (site.xyzMm.length !== 3 || !site.xyzMm.every(Number.isFinite)) reasons.push("Check the mounting coordinates.");
    let worstK = 0, squared = 0;
    const biases = cases.flatMap(c => {
      const reading = site.readingsC[c.id] ?? NaN;
      if (!Object.hasOwn(site.readingsC, c.id) || !temperature(reading)) {
        reasons.push("Missing or invalid temperature for " + c.id);
        return [];
      }
      const biasK = reading - c.occupiedC;
      if (Math.abs(biasK) > maxBiasK) reasons.push(c.id + " bias exceeds the limit at " + biasK.toFixed(2) + " K.");
      squared += c.weight * biasK ** 2;
      worstK = Math.max(worstK, Math.abs(biasK));
      return [{ runId: c.runId, caseId: c.id, biasK }];
    });
    if (reasons.length) excluded.push({ id: site.id, reasons });
    else ranked.push({ id: site.id, xyzMm: site.xyzMm, worstK, rmsK: Math.sqrt(squared / total), biases });
  }
  ranked.sort((a,b) => a.worstK - b.worstK || a.rmsK - b.rmsK || a.id.localeCompare(b.id));
  return { proposedSite: ranked[0]?.id ?? null, ranked, excluded };
}
