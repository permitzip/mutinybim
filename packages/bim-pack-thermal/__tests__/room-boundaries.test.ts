// SPDX-License-Identifier: Apache-2.0
import { mapRoomBoundaries, type MapRoomBoundariesSpec } from "../src/airflow/room-boundaries";
const spec: MapRoomBoundariesSpec = {
  runId: "r", environment: "SUMMER", at: "07/21 14:15",
  supplies: [{ patch: "inlet", node: "S1", densityKgM3: 1.2 }], surfaces: [{ patch: "west", surface: "W1" }],
  eso: ["7,1,S1,System Node Temperature [C] !TimeStep",
      "8,1,S1,System Node Mass Flow Rate [kg/s] !TimeStep",
      "9,1,W1,Surface Inside Face Temperature [C] !TimeStep",
      "End of Data Dictionary", "1,SUMMER,0,0,0,0", "2,1,7,21,0,15,0,15", "7,14", "8,0.3", "9,26", "End of Data"].join("\n"),
};
it("uses a common timestep and preserves source names", () => {
  const r = mapRoomBoundaries(spec);
  expect(r.supplies[0]).toMatchObject({ node: "S1", flowM3s: 0.25, temperatureK: 287.15 });
  expect(r.surfaces[0]?.temperatureK).toBeCloseTo(299.15);
  expect(() => mapRoomBoundaries({ ...spec, at: "07/21 15:00" })).toThrow();
  expect(() => mapRoomBoundaries({ ...spec, eso: spec.eso.replace("kg/s","g/s") })).toThrow();
  expect(() => mapRoomBoundaries({ ...spec, eso: spec.eso.replace("9,26","") })).toThrow();
});
