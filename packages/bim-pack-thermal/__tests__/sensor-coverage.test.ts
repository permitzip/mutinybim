// SPDX-License-Identifier: Apache-2.0
import { planSensorCoverage, type PlanSensorCoverageSpec } from "../src/airflow/sensor-coverage";
const spec: PlanSensorCoverageSpec = {
  maxPpmError: 50, maxRhPointError: 3, runIds: ["am","pm"],
  targets: [{ id: "a", samples: [[700,45],[900,50]] }, { id: "b", samples: [[800,45],[900,55]] }],
  sites: [
    { id: "one", xyzMm: [0,0,1200], blockers: [], samples: [[700,45],[900,50]] },
    { id: "two", xyzMm: [1,0,1200], blockers: [], samples: [[800,45],[900,55]] },
    { id: "both", xyzMm: [2,0,1200], blockers: [], samples: [[750,45],[900,52]] },
  ],
};
it("covers all times and both quantities with the fewest sensors", () => {
  expect(planSensorCoverage(spec).proposal).toEqual(["both"]);
  expect(planSensorCoverage({ ...spec, maxPpmError: 20 }).proposal).toEqual(["one","two"]);
  const gap = planSensorCoverage({ ...spec, sites: spec.sites.slice(0,1) });
  expect(gap.uncovered).toEqual(["b"]);
  expect(gap.proposal).toBeNull();
});
