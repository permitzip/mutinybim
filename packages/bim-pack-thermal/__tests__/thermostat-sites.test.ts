// SPDX-License-Identifier: Apache-2.0
import { rankThermostats, type RankThermostatsSpec } from "../src/airflow/thermostat-sites";
const data: RankThermostatsSpec = {
  maxBiasK: 1, cases: [{ id: "a", occupiedC: 22, weight: 3, runId: "hot" }, { id: "b", occupiedC: 22, weight: 1, runId: "cold" }],
  sites: [
    { id: "bad", xyzMm: [1,0,0], blockers: [], readingsC: { a: 22 } },
    { id: "sun", xyzMm: [2,0,0], blockers: ["sun"], readingsC: { a: 22, b: 22 } },
    { id: "west", xyzMm: [3,0,0], blockers: [], readingsC: { a: 21, b: 23 } },
    { id: "east", xyzMm: [4,0,0], blockers: [], readingsC: { a: 22, b: 21 } },
  ],
};
it("does not cancel opposing biases or silently drop missing measurements", () => {
  const result = rankThermostats(data);
  expect(result.proposedSite).toBe("east");
  expect(result.excluded).toHaveLength(2);
  expect(result.ranked[0]?.rmsK).toBe(0.5);
  expect(rankThermostats({ ...data, maxBiasK: 0.4 }).proposedSite).toBeNull();
});
