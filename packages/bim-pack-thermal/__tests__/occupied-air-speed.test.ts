// SPDX-License-Identifier: Apache-2.0
import { occupiedAirSpeed, type OccupiedAirSpeedSpec } from "../src/airflow/occupied-air-speed";
import { screenOccupiedCells } from "../src/airflow/occupied-air-speed";
import type { VelocityPlayback } from "../src/velocity-playback";
import { DEFAULT_SETTINGS, asRevision } from "@permitzip/bim-kernel";

const spec: OccupiedAirSpeedSpec = { viewId: "v", runId: "one", limitMps: 0.4, cells: [[0,0,0]] };
const data: VelocityPlayback = {
  runId: "one", spaceId: "room", unit: "m/s", solver: "sample", ranAt: "2026-01-01T00:00:00Z", watchedIds: [], inputDigest: "demo",
  printFrame: 0, printLayer: 0, grid: { nx: 1, ny: 1, x0Mm: 100, y0Mm: 0, dxMm: 200, dyMm: 200, zMm: [900] },
  frames: [{ seconds: 0, vectors: [null] }, { seconds: 10, vectors: [[0.3,0.4,0]] }],
};
it("preserves missing samples and locates the peak", () => {
  expect(screenOccupiedCells(data, spec)).toMatchObject({ missing: 1, aboveLimit: 1, peak: { seconds: 10, speedMps: 0.5, xMm: 100 } });
  expect(screenOccupiedCells(data, { ...spec, limitMps: 1 }).status).toBe("incomplete");
  expect(() => screenOccupiedCells(data, { ...spec, runId: "changed" })).toThrow(/changed/);
  expect(() => occupiedAirSpeed({ modelId: "a", revision: asRevision(1), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, spec)).toThrow(/view/);
});
