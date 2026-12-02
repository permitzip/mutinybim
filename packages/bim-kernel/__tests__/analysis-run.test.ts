// SPDX-License-Identifier: Apache-2.0

import {
  asElementId,
  asRevision,
  computeAnalysisInputFingerprint,
  DEFAULT_SETTINGS,
  isAnalysisRunStale,
  markAnalysisRunStaleIfTouched,
  type AnalysisRunRecord,
  type ModelState,
} from "../src";

function modelWithWall(id: string, thickness: number): ModelState {
  return {
    modelId: "m-analysis",
    revision: asRevision(1),
    connections: [],
    settings: DEFAULT_SETTINGS,
    elements: {
      [asElementId(id)]: {
        kind: "wall",
        id: asElementId(id),
        wallType: "exterior",
        start: { x: 0, y: 0 },
        end: { x: 5000, y: 0 },
        thickness,
        height: 3000,
        version: 0,
        authoredRev: {},
      },
    },
  };
}

describe("kernel AnalysisRun contract (#306)", () => {
  it("produces deterministic SHA-256 fingerprints that change only when watched elements or options change", () => {
    const m1 = modelWithWall("w-1", 200);
    const m2 = modelWithWall("w-1", 250);
    const f1a = computeAnalysisInputFingerprint(m1, [asElementId("w-1")], { engine: "ep", version: "26.1" });
    const f1b = computeAnalysisInputFingerprint(m1, [asElementId("w-1")], { version: "26.1", engine: "ep" });
    const f2 = computeAnalysisInputFingerprint(m2, [asElementId("w-1")], { engine: "ep", version: "26.1" });
    const f3 = computeAnalysisInputFingerprint(m1, [asElementId("w-1")], { engine: "ep", version: "26.2" });

    expect(f1a).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(f1a).toBe(f1b);
    expect(f2).not.toBe(f1a);
    expect(f3).not.toBe(f1a);
  });

  it("marks runs stale in O(|changedIds|) only when watched elements are touched", () => {
    const m1 = modelWithWall("w-1", 200);
    const run: AnalysisRunRecord<{ readonly ok: true }> = {
      id: "run-1",
      engine: "energyplus",
      engineVersion: "26.1.0",
      status: "succeeded",
      modelRevision: Number(m1.revision),
      inputFingerprint: computeAnalysisInputFingerprint(m1, [asElementId("w-1")]),
      watchedElementIds: [asElementId("w-1")],
      createdAt: "2026-12-02T00:00:00.000Z",
      completedAt: "2026-12-02T00:00:01.000Z",
      metrics: { ok: true },
      warnings: [],
      diagnostics: [],
    };

    expect(isAnalysisRunStale(run, [asElementId("w-unrelated")])).toBe(false);
    expect(isAnalysisRunStale(run, [asElementId("w-1")])).toBe(true);

    const untouched = markAnalysisRunStaleIfTouched(run, [asElementId("w-unrelated")]);
    expect(untouched).toBe(run);

    const staled = markAnalysisRunStaleIfTouched(run, [asElementId("w-1")]);
    expect(staled.status).toBe("stale");
  });
});
