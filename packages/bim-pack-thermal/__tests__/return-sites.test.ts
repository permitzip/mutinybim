// SPDX-License-Identifier: Apache-2.0
import { rankReturnSites, type RankReturnSitesSpec } from "../src/airflow/return-sites";
const site = (id: string, flowM3s: number): RankReturnSitesSpec["sites"][number] => ({
  id, xyzMm: [0,0,2600], blockers: [], cases: { summer: { runId: id, supplyM3s: 1, supplyPpm: 400, occupiedPpm: 800,
    outlets: [{ flowM3s, ppm: 1000 }, { flowM3s: 0.75, ppm: 800 }] } },
});
const data: RankReturnSitesSpec = {
  caseIds: ["summer"], minimumEffectiveness: 1, maxImbalanceFraction: 0.01, sites: [site("a",0.25),site("b",0.5)],
};
it("mixes outlets by flow and rejects imbalance or missing cases", () => {
  const result = rankReturnSites(data);
  expect(result.proposal).toBe("a");
  expect(result.ranked[0]?.worst).toBeCloseTo(1.125);
  expect(result.excluded).toHaveLength(1);
  expect(rankReturnSites({ ...data, caseIds: ["winter"] }).proposal).toBeNull();
});
