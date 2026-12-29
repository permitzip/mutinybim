// SPDX-License-Identifier: Apache-2.0
import { encodeTracerRuns, matchesTracerVolume, tracerBand, tracerVolumeBands } from "../src/tracer-volume";

const volume = {
  runId: "flow", nx: 2, ny: 2, nz: 2, x0Mm: 0, y0Mm: 0, z0Mm: 500, dxMm: 300, dyMm: 300, dzMm: 200,
  sourceCell: 0, outletCells: [7], mask: "ICAAID", frames: ["AG", "wAYAgAoAgAYAQA"],
};
const data = {
  runId: "flow", sourceColumn: 0, sourceRow: 0, x0Mm: 0, y0Mm: 0, zMm: 500, dxMm: 300, dyMm: 300,
  playback: { outlets: [{ label: "Exit" }], volume, frames: [
    { rows: [[0, 0], [0, null]] }, { rows: [[1.2, 0.03], [0.1, null]] },
  ] },
};

it("decodes X-fastest, skips solids and checks the recorded plane at both times", () => {
  expect(matchesTracerVolume(data)).toBe(true);
  expect([...tracerVolumeBands(volume, 1)]).toEqual([6, 3, 4, 0, 5, 4, 3, 2]);
  expect([0, .0001, .001, .01, .05, .2, 1, 5].map(tracerBand)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(matchesTracerVolume({ ...data, zMm: 600 })).toBe(false);
  expect(matchesTracerVolume({ ...data, zMm: 700 })).toBe(false);
  expect(() => tracerVolumeBands(volume, 2)).toThrow();
  expect(encodeTracerRuns(Array.from({ length: 513 }, () => 1))).toBe("P/IA");
});

it.each([
  { runId: "elsewhere" }, { nx: 256, ny: 256, nz: 256 }, { sourceCell: 3 }, { outletCells: [3] },
  { mask: "IH" }, { mask: "IC!!ID" }, { frames: ["AG"] }, { frames: ["AG", "AG"] },
  { frames: ["AH", volume.frames[1]!] }, { frames: ["A", volume.frames[1]!] },
])("refuses damaged or mismatched volume %j", change => {
  expect(matchesTracerVolume({ ...data, playback: { ...data.playback, volume: { ...volume, ...change } } })).toBe(false);
});

it("refuses non-numeric or out-of-range bands before packing a run", () => {
  for (const band of ["1", null, undefined, NaN, Infinity, 0.25, -1, 8]) {
    expect(() => Reflect.apply(encodeTracerRuns, null, [[1, 1, band]])).toThrow("integer bands");
  }
});
