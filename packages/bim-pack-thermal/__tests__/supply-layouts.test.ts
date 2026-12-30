// SPDX-License-Identifier: Apache-2.0
import { rankSupplyLayouts, type RankSupplyLayoutsSpec } from "../src/airflow/supply-layouts";
const option = (id: string, speedMps: number, operativeC: number): RankSupplyLayoutsSpec["layouts"][number] => ({
  id, blockers: [], diffusers: [{ id: "s", xyzMm: [0,100,2600] }], observations: { p: { runId: id, speedMps, operativeC } },
});
const data: RankSupplyLayoutsSpec = {
  maxSpeedMps: 0.2, toleranceK: 2, probes: [{ id: "p", caseId: "summer", targetC: 22 }],
  layouts: [option("a",0.19,22), option("b",0.1,23), option("jet",0.21,22), { ...option("gap",0,22), observations: {} }],
};
it("minimizes worst normalized discomfort and retains failed layouts", () => {
  const r = rankSupplyLayouts(data);
  expect(r.proposal).toBe("b");
  expect(r.ranked[0]?.worst).toBe(0.5);
  expect(r.excluded).toHaveLength(2);
  expect(rankSupplyLayouts({ ...data, maxSpeedMps: 0.05 }).proposal).toBeNull();
  expect(() => rankSupplyLayouts({ ...data, toleranceK: 0 })).toThrow();
});
